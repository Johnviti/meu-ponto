import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import {
  diffDays,
  effectiveEntries,
  EVENT_LABELS,
  SIGNATURE_STATEMENT,
  syncOperationSchema,
  toLocal,
  uuidSchema,
  type AdjustmentRequest,
  type PushResponse,
  type PushResult,
  type ReportSignature,
  type SyncOperation,
  type TimeEntry,
} from '@meuponto/shared';
import type { AuthContext } from '../auth/auth.service.js';
import { audit } from '../common/audit.js';
import { APP_CONFIG, type AppConfig } from '../config.js';
import {
  DATABASE,
  isDataError,
  lockUser,
  type Database,
  type Queryable,
} from '../database/database.js';
import {
  insertAdjustment,
  insertEntry,
  insertSignature,
  loadDay,
  toAdjustment,
  toEntry,
  toSignature,
  type AdjustmentRow,
  type EntryRow,
  type Inserted,
  type SignatureRow,
} from './records.js';
import { differingDays, formatDate, loadReport, sha256 } from './report.js';

const FUTURE_TOLERANCE_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const LATE_HOURS = 24;

type Outcome = Omit<PushResult, 'id'>;

const synced = (recordedAtServer: string): Outcome => ({
  status: 'synced',
  reason: null,
  recordedAtServer,
});
const conflict = (reason: string, recordedAtServer: string | null): Outcome => ({
  status: 'conflict',
  reason,
  recordedAtServer,
});
const rejected = (reason: string): Outcome => ({
  status: 'rejected',
  reason,
  recordedAtServer: null,
});

@Injectable()
export class PushService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Uma transação por operação: um item ruim não desfaz os outros. Se o banco cair no meio, o lote
   * responde 500 e o cliente reenvia tudo; o que já entrou é reconhecido pelo id.
   */
  async push(auth: AuthContext, operations: readonly unknown[]): Promise<PushResponse> {
    const results: PushResult[] = [];
    for (const raw of operations)
      results.push({ id: rawId(raw), ...(await this.process(auth, raw)) });
    return { results };
  }

  private async process(auth: AuthContext, raw: unknown): Promise<Outcome> {
    let outcome: Outcome;
    const parsed = syncOperationSchema.safeParse(raw);
    if (!parsed.success) {
      const custom = parsed.error.issues.find((i) => i.code === 'custom');
      const fields = [...new Set(parsed.error.issues.map((i) => i.path.at(-1) ?? 'operação'))];
      outcome = rejected(custom?.message ?? `Dados inválidos: ${fields.join(', ')}.`);
    } else {
      const operation = normalize(parsed.data);
      const invalid = checkContent(auth, operation);
      outcome = invalid ? rejected(invalid) : await this.save(auth, operation);
    }
    if (outcome.status === 'rejected') {
      const id = rawId(raw);
      await audit(this.db, {
        actor: 'colaborador',
        action: 'sync.rejected',
        ...auth,
        entityId: uuidSchema.safeParse(id).success ? id : null,
        detail: { reason: outcome.reason },
      });
    }
    return outcome;
  }

  private async save(auth: AuthContext, operation: SyncOperation): Promise<Outcome> {
    try {
      return await this.db.transaction(async (tx) => {
        await lockUser(tx, auth.userId);
        const [user] = await tx.query<{ tracks_time: boolean }>(
          'select tracks_time from users where id = $1',
          [auth.userId],
        );
        if (!user!.tracks_time) return rejected('Esta conta não bate ponto.');
        switch (operation.kind) {
          case 'time_entry':
            return this.saveEntry(tx, auth, operation.payload);
          case 'adjustment_request':
            return this.saveAdjustment(tx, auth, operation.payload);
          case 'report_signature':
            return this.saveSignature(tx, auth, operation.payload);
        }
      });
    } catch (error) {
      if (isDataError(error)) return rejected('Dados inválidos.');
      throw error;
    }
  }

  private async saveEntry(tx: Queryable, auth: AuthContext, entry: TimeEntry): Promise<Outcome> {
    const [row] = await tx.query<EntryRow>('select * from time_entries where id = $1', [entry.id]);
    if (row) return replay(tx, auth, row, toEntry(row), entry);

    // Só o que ainda vale conta: depois de anulada a marcação errada, a nova não é repetida.
    const duplicate = effectiveEntries(await loadDay(tx, entry.userId, entry.workDate)).find(
      (e) => e.eventType === entry.eventType,
    );
    const reason = duplicate
      ? `Já existe "${EVENT_LABELS[entry.eventType]}" em ${formatDate(entry.workDate)}, às ${duplicate.localDatetime.slice(11, 16)}${duplicate.deviceId === entry.deviceId ? '' : ', feita em outro computador'}.`
      : null;
    const outcome = finish(await insertEntry(tx, entry, reason), reason);

    const [schedule] = await tx.query<{ timezone: string }>(
      `select timezone from work_schedules where user_id = $1 and effective_from <= $2
       order by effective_from desc, version desc limit 1`,
      [entry.userId, entry.workDate],
    );
    const warnings = clockWarnings(entry, this.config.now(), schedule?.timezone);
    if (warnings.length && outcome.status !== 'rejected')
      await audit(tx, {
        actor: 'sistema',
        action: 'time_entry.clock_warning',
        ...auth,
        entityId: entry.id,
        detail: { warnings },
      });
    return outcome;
  }

  private async saveAdjustment(
    tx: Queryable,
    auth: AuthContext,
    request: AdjustmentRequest,
  ): Promise<Outcome> {
    const [row] = await tx.query<AdjustmentRow>('select * from adjustment_requests where id = $1', [
      request.id,
    ]);
    // O que o cliente manda em status/revisão não conta, nem na comparação.
    if (row) return replay(tx, auth, row, asPending(toAdjustment(row)), request);
    if (request.timeEntryId) {
      const [target] = await tx.query('select 1 from time_entries where id = $1 and user_id = $2', [
        request.timeEntryId,
        auth.userId,
      ]);
      if (!target) return rejected('A marcação a corrigir não foi encontrada no servidor.');
    }
    return finish(await insertAdjustment(tx, request), null);
  }

  private async saveSignature(
    tx: Queryable,
    auth: AuthContext,
    signature: ReportSignature,
  ): Promise<Outcome> {
    const [row] = await tx.query<SignatureRow>('select * from report_signatures where id = $1', [
      signature.id,
    ]);
    if (row) return replay(tx, auth, row, toSignature(row), signature);

    const server = await loadReport(tx, auth.userId, signature.reference, this.config.now());
    if (signature.periodEnd >= server.today)
      return rejected('O período ainda não encerrou e não pode ser assinado.');
    const { start, end } = server.report.period;
    let reason: string | null = null;
    if (signature.periodStart !== start || signature.periodEnd !== end) {
      reason = `O período assinado difere do fechamento atual (${formatDate(start)} a ${formatDate(end)}).`;
    } else if (signature.reportHash !== server.hash) {
      const days = differingDays(signature.reportSnapshot, server.canonical).map(formatDate);
      reason = `O cartão assinado difere dos dados do servidor (${days.length ? `dias ${days.slice(0, 5).join(', ')}${days.length > 5 ? '…' : ''}` : 'cadastro, jornada ou saldo'}).`;
    }
    const outcome = finish(await insertSignature(tx, signature, reason), reason);
    await audit(tx, {
      actor: 'colaborador',
      action: 'report.signed',
      ...auth,
      entityId: signature.id,
      detail: {
        reference: signature.reference,
        status: outcome.status,
        signedHash: signature.reportHash,
        serverHash: server.hash,
      },
    });
    return outcome;
  }
}

const rawId = (raw: unknown): string => {
  const id = (raw as { payload?: { id?: unknown } } | null)?.payload?.id;
  return typeof id === 'string' ? id.slice(0, 100) : '';
};

const UUID_FIELDS = new Set(['id', 'userId', 'deviceId', 'timeEntryId', 'adjustsEntryId']);
const UTC_FIELDS = new Set(['occurredAtUtc', 'createdAt', 'signedAtUtc']);

/** Mesma forma que o banco devolve, para comparar um reenvio com o que está gravado. */
function normalize(operation: SyncOperation): SyncOperation {
  const payload = Object.fromEntries(
    Object.entries(operation.payload).map(([key, value]) => {
      if (typeof value !== 'string') return [key, value];
      if (UUID_FIELDS.has(key)) return [key, value.toLowerCase()];
      return [key, UTC_FIELDS.has(key) ? new Date(value).toISOString() : value];
    }),
  );
  const normalized = { ...operation, payload } as SyncOperation;
  if (normalized.kind === 'adjustment_request') normalized.payload = asPending(normalized.payload);
  return normalized;
}

const asPending = (request: AdjustmentRequest): AdjustmentRequest => ({
  ...request,
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  excused: null,
});

/** O schema confere só o formato: 2026-02-31T08:00:00 passaria. */
const isRealDatetime = (local: string): boolean => {
  const ms = Date.parse(`${local}Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(local);
};

function checkContent(auth: AuthContext, operation: SyncOperation): string | null {
  const { payload } = operation;
  if (payload.userId !== auth.userId) return 'O registro pertence a outro usuário.';
  if (payload.deviceId !== auth.deviceId) return 'O registro pertence a outro computador.';
  if (
    Object.values(payload).some(
      (v) => typeof v === 'string' && (v.includes('\0') || !v.isWellFormed()),
    )
  )
    return 'Dados inválidos: texto com caracteres não permitidos.';
  const local =
    operation.kind === 'adjustment_request'
      ? operation.payload.requestedLocalDatetime
      : operation.payload.localDatetime;
  if (local && !isRealDatetime(local)) return 'Dados inválidos: data ou horário inexistente.';
  if (operation.kind === 'time_entry') {
    // Aceitar adjustsEntryId aqui ou isVoid deixaria o colaborador substituir ou anular uma marcação sem aprovação.
    if (
      operation.payload.source !== 'manual' ||
      operation.payload.adjustsEntryId ||
      operation.payload.isVoid
    )
      return 'Ajustes só podem ser criados pela aprovação de uma solicitação.';
  }
  if (operation.kind === 'report_signature' && operation.payload.statement !== SIGNATURE_STATEMENT)
    return 'A declaração assinada é diferente da oficial. Atualize o aplicativo e assine de novo.';
  if (
    operation.kind === 'report_signature' &&
    sha256(operation.payload.reportSnapshot) !== operation.payload.reportHash
  )
    return 'O hash não corresponde ao texto assinado.';
  return null;
}

/** Motivos para desconfiar do relógio. Vão só para a auditoria: o horário marcado não muda. */
export function clockWarnings(
  entry: TimeEntry,
  now: Date,
  scheduleTimezone: string | undefined,
): string[] {
  const warnings: string[] = [];
  const instant = Date.parse(entry.occurredAtUtc);
  const wall = Date.parse(`${entry.localDatetime}Z`);
  if (Math.abs(wall - entry.utcOffset * 60_000 - instant) >= 1000)
    warnings.push('Horário local, instante UTC e offset não conferem entre si.');
  try {
    const offsetIn = (timezone: string) => toLocal(new Date(instant), timezone).utcOffset;
    if (offsetIn(entry.timezone) !== entry.utcOffset)
      warnings.push('O offset não corresponde ao fuso informado.');
    // Trocar o fuso muda o horário local, que é o que vale no cálculo, sem nenhuma outra incoerência.
    if (scheduleTimezone && offsetIn(scheduleTimezone) !== entry.utcOffset)
      warnings.push('O fuso da marcação é diferente do fuso da jornada.');
  } catch {
    warnings.push('Fuso horário desconhecido.');
  }
  if (instant > now.getTime() + FUTURE_TOLERANCE_MS)
    warnings.push('Marcação no futuro em relação ao servidor.');
  const lateHours = Math.floor((now.getTime() - instant) / HOUR_MS);
  if (lateHours >= LATE_HOURS)
    warnings.push(
      `Recebida ${lateHours < 48 ? `${lateHours} horas` : `${Math.floor(lateHours / 24)} dias`} depois do horário marcado.`,
    );
  if (![0, 1].includes(diffDays(entry.workDate, entry.localDatetime.slice(0, 10))))
    warnings.push('O dia da jornada não corresponde ao horário marcado.');
  return warnings;
}

const idInUse = () => rejected('Identificador já utilizado.');

const finish = (recordedAt: Inserted, reason: string | null): Outcome => {
  // Só outro usuário poderia ter gravado este id entre a consulta e a gravação (o próprio está travado).
  if (!recordedAt) return idInUse();
  return reason ? conflict(reason, recordedAt) : synced(recordedAt);
};

/** Id já gravado: o mesmo conteúdo repete a resposta original; outro conteúdo é conflito. */
async function replay<T extends { userId: string }>(
  tx: Queryable,
  auth: AuthContext,
  row: { id: string; recorded_at_server: string; conflict_reason: string | null },
  stored: T,
  received: T,
): Promise<Outcome> {
  if (stored.userId !== auth.userId) return idInUse();
  if (isDeepStrictEqual(stored, received))
    return finish(row.recorded_at_server, row.conflict_reason);
  const { reportSnapshot: _omitted, ...attempt } = received as T & { reportSnapshot?: string };
  await audit(tx, {
    actor: 'colaborador',
    action: 'sync.content_mismatch',
    ...auth,
    entityId: row.id,
    detail: { attempt },
  });
  return conflict(
    'Já existe um registro com este identificador e outro conteúdo; o original foi mantido.',
    null,
  );
}
