import {
  addDays,
  buildMonthlyReport,
  canonicalReportJson,
  periodForDate,
  periodOf,
  reportSignatureSchema,
  resolveWorkDate,
  scheduleFor,
  shiftReference,
  SIGNATURE_STATEMENT,
  toLocal,
  type MonthlyReport,
  type RemoteConfig,
  type TimeEntry,
} from '@meuponto/shared';
import { createHash, randomUUID } from 'node:crypto';
import type { PeriodView, ReportDetail, ReportListItem, ReportStatus } from '../../contract/ipc';
import type { Clock } from './clock';
import { AppFailure } from './errors';
import { formatDate } from './format';
import { checkPassword } from './password';
import type { SessionService } from './session';
import type { Store } from './store';

export interface UserContext {
  userId: string;
  config: RemoteConfig;
  timezone: string;
  now: Date;
  nowLocal: string;
  utcOffset: number;
  today: string;
  /** Dia da jornada em curso: ontem, enquanto uma jornada que passou da meia-noite está aberta. */
  workDate: string;
  /** Marcações recentes: hoje e a jornada que pode ter começado ontem. */
  recent: TimeEntry[];
}

interface BuiltReport {
  report: MonthlyReport;
  hash: string;
  json: string;
  /** Período encerrado e sem jornada em andamento: o conteúdo não depende mais do relógio. */
  closed: boolean;
}

export class ReportService {
  /** Só períodos encerrados; cada um percorre todo o histórico para achar o saldo inicial. */
  private readonly cache = new Map<string, BuiltReport>();

  constructor(
    private readonly store: Store,
    private readonly session: SessionService,
    private readonly clock: Clock,
  ) {}

  invalidate(userId: string, fromDate: string | null): void {
    for (const [key, built] of this.cache)
      if (key.startsWith(userId) && (fromDate === null || built.report.period.end >= fromDate))
        this.cache.delete(key);
  }

  context(): UserContext {
    const { userId } = this.session.require();
    const config = this.store.getConfig(userId);
    if (!config) throw new AppFailure('UNAUTHENTICATED', 'Entre para continuar.');
    const now = new Date(this.clock.now());
    const { schedules } = config;
    const utcDate = now.toISOString().slice(0, 10);
    const timezone =
      (scheduleFor(utcDate, schedules) ?? schedules[0])?.timezone ?? 'America/Sao_Paulo';
    const { localDatetime, utcOffset } = toLocal(now, timezone);
    const today = localDatetime.slice(0, 10);
    const recent = this.store.entriesSince(userId, addDays(today, -2));
    return {
      userId,
      config,
      timezone,
      now,
      nowLocal: localDatetime,
      utcOffset,
      today,
      recent,
      workDate: resolveWorkDate(localDatetime, recent),
    };
  }

  /** Para o que grava: quem só gerencia não marca, não pede ajuste nem assina. */
  ownContext(): UserContext {
    const ctx = this.context();
    if (!ctx.config.tracksTime)
      throw new AppFailure('INVALID_ACTION', 'Esta conta não bate ponto.');
    return ctx;
  }

  private builder(ctx: UserContext): (reference: string) => BuiltReport {
    // Lidas uma vez por chamada, e só se algum período não estiver em cache.
    let entries: ReturnType<Store['entries']> | undefined;
    let adjustments: ReturnType<Store['adjustments']> | undefined;
    return (reference) => {
      const key = `${ctx.userId}:${reference}`;
      const isClosed = (end: string) => end < ctx.today && end < ctx.workDate;
      const cached = this.cache.get(key);
      // O relógio pode ter voltado desde então: o período encerrado em cache talvez esteja aberto.
      if (cached && isClosed(cached.report.period.end)) return cached;
      const report = buildMonthlyReport({
        reference,
        config: ctx.config,
        entries: (entries ??= this.store.entries(ctx.userId)),
        adjustments: (adjustments ??= this.store.adjustments(ctx.userId)),
        today: ctx.today,
        nowLocal: ctx.nowLocal,
      });
      const json = canonicalReportJson(report);
      const hash = createHash('sha256').update(json).digest('hex');
      const closed = isClosed(report.period.end);
      const built = { report, json, hash, closed };
      if (closed) this.cache.set(key, built);
      return built;
    };
  }

  private statusOf(ctx: UserContext, built: BuiltReport) {
    const signature = this.store.latestSignature(ctx.userId, built.report.period.reference);
    let status: ReportStatus;
    if (!built.closed) status = 'open';
    else if (!signature) status = 'awaiting_signature';
    else status = signature.reportHash === built.hash ? 'signed' : 'outdated';
    return { signature, status };
  }

  private view(ctx: UserContext, report: MonthlyReport): PeriodView {
    const statuses = this.store.syncStatuses(ctx.userId);
    const ids = report.days.flatMap((d) => [...d.entries, ...d.adjustments].map((x) => x.id));
    return {
      report,
      syncStatus: Object.fromEntries(ids.map((id) => [id, statuses.get(id) ?? 'synced'])),
    };
  }

  period(reference: string, ctx = this.context()): PeriodView {
    return this.view(ctx, this.builder(ctx)(reference).report);
  }

  list(): ReportListItem[] {
    const ctx = this.context();
    const build = this.builder(ctx);
    const statuses = this.store.syncStatuses(ctx.userId);
    const { closingDay } = ctx.config.company;
    const first = periodForDate(ctx.config.user.trackingStartDate, closingDay).reference;
    const items: ReportListItem[] = [];
    let reference = periodForDate(ctx.today, closingDay).reference;
    do {
      const built = build(reference);
      const { signature, status } = this.statusOf(ctx, built);
      items.push({
        period: built.report.period,
        status,
        signedAt: signature?.signedAtUtc ?? null,
        signatureSyncStatus: signature ? (statuses.get(signature.id) ?? 'synced') : null,
        bankFinalMinutes: built.report.bank.finalMinutes,
      });
      reference = shiftReference(reference, -1);
    } while (reference >= first);
    return items;
  }

  /** Cartões encerrados sem assinatura vigente, do mais antigo ao mais novo. */
  toSign(): ReportListItem[] {
    if (!this.context().config.tracksTime) return [];
    return this.list()
      .filter((i) => i.status === 'awaiting_signature' || i.status === 'outdated')
      .reverse();
  }

  /** Dias anteriores com marcação esquecida e nada pedido ainda, no período atual e nos não assinados. */
  daysToFix(toSign: readonly ReportListItem[], current: MonthlyReport): string[] {
    const ctx = this.context();
    const build = this.builder(ctx);
    const reports = [...toSign.map((i) => build(i.period.reference).report), current];
    const days = reports
      .flatMap((r) => r.days)
      .filter(
        (d) =>
          d.date < ctx.workDate &&
          d.status === 'inconsistent' &&
          !d.adjustments.some(
            (a) =>
              a.status === 'pending' || (a.kind === 'justification' && a.status === 'approved'),
          ),
      )
      .map((d) => d.date);
    return [...new Set(days)].sort();
  }

  detail(reference: string): ReportDetail {
    const ctx = this.context();
    const { closingDay } = ctx.config.company;
    if (
      reference < periodForDate(ctx.config.user.trackingStartDate, closingDay).reference ||
      periodOf(reference, closingDay).start > ctx.today
    )
      throw new AppFailure('VALIDATION', 'Não há cartão de ponto para este período.');
    const built = this.builder(ctx)(reference);
    const { signature, status } = this.statusOf(ctx, built);
    const view = this.view(ctx, built.report);
    return {
      ...view,
      status,
      hash: built.hash,
      signature,
      signatureSyncStatus: signature
        ? (this.store.syncStatuses(ctx.userId).get(signature.id) ?? 'synced')
        : null,
      warnings: warningsFor(view),
    };
  }

  async sign(input: { reference: string; hash: string; password: string }): Promise<ReportDetail> {
    const { userId } = this.ownContext();
    this.assertSignable(input);
    await checkPassword(this.store, this.clock, userId, input.password);

    // Durante a conferência da senha pode ter havido pull, logout ou outro clique: tudo de novo.
    const { ctx, built } = this.assertSignable(input);
    if (ctx.userId !== userId) throw new AppFailure('UNAUTHENTICATED', 'Entre para continuar.');
    const payload = reportSignatureSchema.parse({
      id: randomUUID(),
      userId,
      deviceId: this.session.deviceId,
      reference: input.reference,
      periodStart: built.report.period.start,
      periodEnd: built.report.period.end,
      reportHash: built.hash,
      reportSnapshot: built.json,
      statement: SIGNATURE_STATEMENT,
      signedAtUtc: ctx.now.toISOString(),
      localDatetime: ctx.nowLocal,
      timezone: ctx.timezone,
      utcOffset: ctx.utcOffset,
    });
    this.store.record({ kind: 'report_signature', payload }, ctx.now.toISOString());
    return this.detail(input.reference);
  }

  private assertSignable({ reference, hash }: { reference: string; hash: string }) {
    const detail = this.detail(reference);
    if (detail.status === 'open')
      throw new AppFailure('PERIOD_OPEN', 'Este período ainda não encerrou.');
    if (detail.status === 'signed')
      throw new AppFailure('ALREADY_SIGNED', 'Este cartão já está assinado.');
    if (detail.hash !== hash)
      throw new AppFailure(
        'REPORT_CHANGED',
        'O cartão mudou desde que você o abriu. Confira de novo antes de assinar.',
      );
    const ctx = this.ownContext();
    return { ctx, built: this.builder(ctx)(reference) };
  }
}

function warningsFor({ report, syncStatus }: PeriodView): string[] {
  const warnings: string[] = [];
  const inconsistent = report.days
    .filter((d) => d.status === 'inconsistent')
    .map((d) => formatDate(d.date).slice(0, 5));
  if (inconsistent.length)
    warnings.push(`Dias com marcação inconsistente: ${inconsistent.join(', ')}.`);
  const pending = report.days
    .flatMap((d) => d.adjustments)
    .filter((a) => a.status === 'pending').length;
  if (pending)
    warnings.push(
      `Solicitações aguardando análise: ${pending}. Se forem aprovadas, será preciso assinar de novo.`,
    );
  const statuses = Object.values(syncStatus);
  const waiting = statuses.filter(
    (s) => s === 'pending' || s === 'syncing' || s === 'retry',
  ).length;
  if (waiting)
    warnings.push(
      `Itens ainda não sincronizados: ${waiting}. A assinatura será enviada depois deles.`,
    );
  const problems = statuses.filter((s) => s === 'conflict' || s === 'rejected').length;
  if (problems) warnings.push(`Itens com problema na sincronização: ${problems}.`);
  return warnings;
}
