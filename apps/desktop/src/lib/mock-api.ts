import {
  addDays,
  availableActions,
  buildMonthlyReport,
  canonicalReportJson,
  dateRange,
  effectiveEntries,
  EVENT_LABELS,
  EVENT_TYPES,
  localToUtc,
  minutesFromWorkDate,
  periodForDate,
  resolveWorkDate,
  shiftReference,
  SIGNATURE_STATEMENT,
  timeToMinutes,
  toLocal,
  weekday,
  type AdjustmentRequest,
  type EventType,
  type RemoteConfig,
  type ReportSignature,
  type Role,
  type SyncStatus,
  type TimeEntry,
} from '@meuponto/shared';
import type {
  Dashboard,
  ErrorCode,
  MeuPontoApi,
  ReportDetail,
  ReportListItem,
  Result,
  Session,
  Settings,
  SyncItem,
  SyncState,
} from './api';
import { formatDate, formatReference, timeOf } from './dates';
import { createMockManagement } from './mock-management';

/**
 * Processo principal de mentira, em memória e com pessoas fictícias, para ver as telas no navegador.
 * Só entra em desenvolvimento. Cenários por endereço, separados por vírgula:
 *   ?cenario=login,offline,reauth,secundario,semservidor,desatualizado,conflito,mudou,encerrado,novo,duplicada
 *   e, para as outras visões: gestor,rh (juntos ou separados) e semequipe; com semponto, só gerencia
 *   configurar (com rh): primeira pessoa do RH, com tudo por cadastrar
 * A senha "errada" é recusada, "inicial" pede uma nova e qualquer outra é aceita.
 */

const TIMEZONE = 'America/Sao_Paulo';
const USER_ID = '7d1f2a54-3c1b-4c55-9a52-0c8b8f1c1a01';
const DEVICE_ID = '2b9f0b6e-6d0a-4f27-8f0e-6a3f5f4f2b02';
const OTHER_DEVICE_ID = '9c4e1d70-52b8-4a3e-b1f6-71d0c2a8e503';
const LATENCY_MS = 250;
const SEND_DELAY_MS = 5000;

const ok = <T>(data: T): Result<T> => ({ ok: true, data });
const fail = (code: ErrorCode, message: string): Result<never> => ({
  ok: false,
  error: { code, message },
});
const wait = (ms = LATENCY_MS) => new Promise((resolve) => setTimeout(resolve, ms));
const nowLocal = () => toLocal(new Date(), TIMEZONE).localDatetime;
const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function entryAt(
  workDate: string,
  eventType: EventType,
  time: string,
  extra: Partial<TimeEntry> = {},
): TimeEntry {
  const localDatetime = time.length > 5 ? time : `${workDate}T${time}:00`;
  const { occurredAtUtc, utcOffset } = localToUtc(localDatetime, TIMEZONE);
  return {
    id: crypto.randomUUID(),
    userId: USER_ID,
    deviceId: DEVICE_ID,
    eventType,
    workDate,
    occurredAtUtc,
    localDatetime,
    timezone: TIMEZONE,
    utcOffset,
    source: 'manual',
    adjustsEntryId: null,
    isVoid: false,
    clockSuspect: false,
    clockNote: null,
    createdAt: occurredAtUtc,
    ...extra,
  };
}

function requestFor(
  workDate: string,
  extra: Partial<AdjustmentRequest> & Pick<AdjustmentRequest, 'kind' | 'reason'>,
): AdjustmentRequest {
  return {
    id: crypto.randomUUID(),
    userId: USER_ID,
    deviceId: DEVICE_ID,
    workDate,
    timeEntryId: null,
    eventType: null,
    requestedLocalDatetime: null,
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    excused: null,
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

function buildConfig(today: string, roles: Role[]): RemoteConfig {
  const current = periodForDate(today, 15);
  const first = periodForDate(addDays(current.start, -75), 15);
  const year = current.end.slice(0, 4);
  return {
    roles,
    tracksTime: true,
    allowances: [],
    company: {
      name: 'Aurora Serviços Digitais Ltda (fictícia)',
      document: '00.000.000/0001-00',
      address: 'Rua das Acácias, 100, Centro, Cidade Exemplo - SP',
      closingDay: 15,
    },
    user: {
      id: USER_ID,
      name: 'Marina Azevedo Prado',
      username: 'marina.prado',
      registration: '000123',
      jobTitle: 'Analista de Sistemas',
      department: 'Tecnologia',
      admissionDate: '2022-03-07',
      trackingStartDate: first.start,
      openingBankMinutes: 315,
    },
    schedules: [
      {
        id: crypto.randomUUID(),
        code: '01',
        workDays: [1, 2, 3, 4, 5],
        expectedStart: '08:00',
        expectedBreakStart: '12:00',
        expectedBreakEnd: '13:00',
        expectedEnd: '17:00',
        timezone: TIMEZONE,
        version: 1,
        effectiveFrom: '2020-01-01',
        tolerancePerPunchMinutes: 5,
        toleranceDailyMinutes: 10,
      },
    ],
    exceptions: (
      [
        [`${Number(year) - 1}-11-20`, 'holiday', 'Consciência Negra'],
        [`${Number(year) - 1}-12-24`, 'leave', 'Férias'],
        [`${Number(year) - 1}-12-25`, 'holiday', 'Natal'],
        [`${year}-01-01`, 'holiday', 'Confraternização Universal'],
      ] as const
    ).map(([date, kind, label]) => ({ id: crypto.randomUUID(), date, kind, label })),
  };
}

/** Entrada duplicada em outro computador, com a anulação aprovada pelo RH. */
function voidEntry(
  date: string,
  time: string,
  entries: TimeEntry[],
  adjustments: AdjustmentRequest[],
) {
  const wrong = entryAt(date, 'clock_in', time, { deviceId: OTHER_DEVICE_ID });
  const reviewedAt = new Date(Date.parse(wrong.createdAt) + 60_000).toISOString();
  adjustments.push(
    requestFor(date, {
      kind: 'removal',
      timeEntryId: wrong.id,
      eventType: 'clock_in',
      reason: 'Entrada repetida por engano no notebook',
      status: 'approved',
      reviewedBy: 'RH',
      reviewedAt,
    }),
  );
  entries.push(
    wrong,
    entryAt(date, 'clock_in', time, {
      source: 'adjustment',
      adjustsEntryId: wrong.id,
      isVoid: true,
      createdAt: reviewedAt,
    }),
  );
}

/** Horários variados, mas sempre os mesmos a cada recarga. */
const VARIATIONS: [number, number, number, number][] = [
  [0, 0, 0, 0],
  [-6, 2, 1, 14],
  [3, 0, 2, 0],
  [12, 0, 0, 25],
  [1, -3, 0, 2],
  [0, 5, 18, 8],
  [2, 0, 0, -21],
  [-2, 0, 1, 3],
  [0, 0, 0, 47],
];

function seed(config: RemoteConfig, today: string, duplicated: boolean, shift = 0) {
  const entries: TimeEntry[] = [];
  const adjustments: AdjustmentRequest[] = [];
  const current = periodForDate(today, config.company.closingDay);
  const isWorkDay = (d: string) =>
    weekday(d) % 6 !== 0 && !config.exceptions.some((e) => e.date === d);
  const past = dateRange(config.user.trackingStartDate, addDays(today, -1)).filter(isWorkDay);
  const previousStart = periodForDate(addDays(current.start, -1), 15).start;
  const inPrevious = past.filter((d) => d >= previousStart && d < current.start);
  const inCurrent = past.filter((d) => d >= current.start);
  const absent = inPrevious[4];
  const corrected = inPrevious[8];
  const forgotten = inCurrent[Math.max(0, inCurrent.length - 2)];

  past.forEach((date, i) => {
    if (date === absent) {
      adjustments.push(
        requestFor(date, {
          kind: 'justification',
          reason: 'Consulta médica, atestado entregue ao RH',
          status: 'approved',
          reviewedBy: 'RH',
          reviewedAt: `${addDays(date, 1)}T13:00:00.000Z`,
        }),
      );
      return;
    }
    const delta = VARIATIONS[(i + shift) % VARIATIONS.length]!;
    const times = [480, 720, 780, 1020].map((base, k) => toTime(base + delta[k]!));
    EVENT_TYPES.forEach((type, k) => {
      if (date === forgotten && type === 'clock_out') return;
      entries.push(entryAt(date, type, date === corrected && k === 0 ? '08:42' : times[k]!));
    });
    if (date === corrected) {
      const original = entries.at(-4)!;
      const request = requestFor(date, {
        kind: 'correction',
        timeEntryId: original.id,
        eventType: 'clock_in',
        requestedLocalDatetime: `${date}T08:02:00`,
        reason: 'Queda de energia ao iniciar o computador',
        status: 'approved',
        reviewedBy: 'RH',
        reviewedAt: `${addDays(date, 1)}T13:00:00.000Z`,
      });
      adjustments.push(request);
      entries.push(
        entryAt(date, 'clock_in', '08:02', {
          source: 'adjustment',
          adjustsEntryId: original.id,
          createdAt: request.reviewedAt!,
        }),
      );
    }
  });
  if (duplicated) {
    // Um dia ainda por resolver e outro, no período fechado, com a anulação já aprovada.
    const open = inCurrent.at(-1);
    if (open) entries.push(entryAt(open, 'clock_in', '12:55', { deviceId: OTHER_DEVICE_ID }));
    const solved = inPrevious[1];
    if (solved) voidEntry(solved, '12:55', entries, adjustments);
  }
  return { entries, adjustments };
}

export function createMockApi(): MeuPontoApi {
  const flags = new Set(
    (new URLSearchParams(window.location.search).get('cenario') ?? '').split(','),
  );
  const startedOn = nowLocal().slice(0, 10);
  const roles: Role[] = [];
  if (flags.has('gestor')) roles.push('manager');
  if (flags.has('rh')) roles.push('hr');
  const config = { ...buildConfig(startedOn, roles), tracksTime: !flags.has('semponto') };
  const { entries, adjustments } = seed(config, startedOn, flags.has('duplicada'));
  const signatures: ReportSignature[] = [];
  const syncStatus: Record<string, SyncStatus> = {};
  const queue = new Map<string, SyncItem>();
  const listeners = {
    sync: new Set<(state: SyncState) => void>(),
    data: new Set<() => void>(),
  };

  const signedIn: Session = {
    user: config.user,
    roles,
    tracksTime: config.tracksTime,
    deviceStatus: flags.has('secundario') ? 'secondary' : 'primary',
    needsReauth: flags.has('reauth'),
  };
  let session: Session | null = flags.has('login') ? null : signedIn;
  let settings: Settings = {
    startWithWindows: true,
    closeToTray: true,
    notificationsEnabled: true,
    reminderMinutes: 15,
  };
  let lastSyncAt: string | null = new Date(Date.now() - 4 * 60_000).toISOString();
  let running = false;
  let changeOnce = flags.has('mudou');

  for (const item of [...entries, ...adjustments]) syncStatus[item.id] = 'synced';

  const syncState = (): SyncState => {
    const items = [...queue.values()];
    const problems = items.filter((i) => i.status === 'conflict' || i.status === 'rejected');
    return {
      internet: !flags.has('offline'),
      online: !flags.has('offline') && !flags.has('semservidor'),
      running,
      pendingCount: items.length - problems.length,
      problemCount: problems.length,
      lastSyncAt,
      lastError: null,
    };
  };
  const emitSync = () => listeners.sync.forEach((listener) => listener(syncState()));
  const emitData = () => listeners.data.forEach((listener) => listener());

  function enqueue(
    id: string,
    kind: SyncItem['kind'],
    description: string,
    status: SyncStatus = 'pending',
    lastError: string | null = null,
  ) {
    syncStatus[id] = status;
    queue.set(id, {
      id,
      kind,
      description,
      status,
      attempts: status === 'pending' ? 0 : 1,
      nextAttemptAt: status === 'retry' ? new Date(Date.now() + 5 * 60_000).toISOString() : null,
      lastError,
      createdAt: new Date().toISOString(),
    });
    emitSync();
    if (status === 'pending') setTimeout(() => void flush(), SEND_DELAY_MS);
  }

  async function flush() {
    const waiting = [...queue.values()].filter(
      (i) => i.status === 'pending' || i.status === 'retry',
    );
    if (!syncState().online || session?.needsReauth || running) return;
    running = true;
    emitSync();
    await wait(600);
    for (const { id } of waiting) {
      queue.delete(id);
      syncStatus[id] = 'synced';
    }
    running = false;
    lastSyncAt = new Date().toISOString();
    emitSync();
    emitData();
  }

  const report = (reference: string) =>
    buildMonthlyReport({
      reference,
      config,
      entries,
      adjustments,
      today: nowLocal().slice(0, 10),
      nowLocal: nowLocal(),
    });
  const currentReference = () => periodForDate(nowLocal().slice(0, 10), 15).reference;

  function sign(reference: string, hash: string, localDatetime: string): ReportSignature {
    const content = report(reference);
    const { occurredAtUtc, utcOffset } = localToUtc(localDatetime, TIMEZONE);
    const signature: ReportSignature = {
      id: crypto.randomUUID(),
      userId: USER_ID,
      deviceId: DEVICE_ID,
      reference,
      periodStart: content.period.start,
      periodEnd: content.period.end,
      reportHash: hash,
      reportSnapshot: canonicalReportJson(content),
      statement: SIGNATURE_STATEMENT,
      signedAtUtc: occurredAtUtc,
      localDatetime,
      timezone: TIMEZONE,
      utcOffset,
    };
    signatures.push(signature);
    return signature;
  }

  async function detail(reference: string): Promise<ReportDetail> {
    const content = report(reference);
    const hash = await sha256(canonicalReportJson(content));
    const signature = signatures.filter((s) => s.reference === reference).at(-1) ?? null;
    const open = content.period.end >= nowLocal().slice(0, 10);
    const status = open
      ? 'open'
      : !signature
        ? 'awaiting_signature'
        : signature.reportHash === hash
          ? 'signed'
          : 'outdated';
    const inconsistent = content.days.filter((d) => d.status === 'inconsistent').length;
    const pending = content.days
      .flatMap((d) => d.adjustments)
      .filter((a) => a.status === 'pending');
    const unsynced = content.days
      .flatMap((d) => [...d.entries, ...d.adjustments])
      .filter((item) => syncStatus[item.id] !== 'synced');
    const warnings = [
      inconsistent && `${inconsistent} dia(s) com marcação inconsistente.`,
      pending.length && `${pending.length} solicitação(ões) em análise.`,
      unsynced.length && `${unsynced.length} item(ns) ainda não sincronizado(s).`,
    ].filter((w): w is string => !!w);
    return {
      report: content,
      syncStatus,
      status,
      hash,
      signature,
      signatureSyncStatus: signature ? (syncStatus[signature.id] ?? 'synced') : null,
      warnings: status === 'signed' ? [] : warnings,
    };
  }

  async function list(): Promise<ReportListItem[]> {
    const items: ReportListItem[] = [];
    const first = periodForDate(config.user.trackingStartDate, 15).reference;
    for (let ref = currentReference(); ref >= first; ref = shiftReference(ref, -1)) {
      const d = await detail(ref);
      items.push({
        period: d.report.period,
        status: d.status,
        signedAt: d.signature?.signedAtUtc ?? null,
        signatureSyncStatus: d.signatureSyncStatus,
        bankFinalMinutes: d.report.bank.finalMinutes,
      });
    }
    return items;
  }

  async function dashboard(): Promise<Dashboard> {
    const now = new Date();
    const local = nowLocal();
    const workDate = resolveWorkDate(local, entries);
    const dayEntries = entries.filter((e) => e.workDate === workDate);
    const current = report(currentReference());
    const today =
      current.days.find((d) => d.date === workDate) ??
      report(periodForDate(workDate, 15).reference).days.find((d) => d.date === workDate)!;
    const at = (type: EventType) => {
      const entry = effectiveEntries(dayEntries).find((e) => e.eventType === type);
      return entry ? minutesFromWorkDate(workDate, entry.localDatetime) : null;
    };
    const lunch = (at('break_end') ?? 780) - (at('break_start') ?? 720);
    const end = at('clock_out') ?? (at('clock_in') ?? 480) + 480 + Math.max(0, lunch);
    const works = today.scheduleCode !== null;
    const reports = await list();
    return {
      now: now.toISOString(),
      timezone: TIMEZONE,
      workDate,
      journeyState: today.journeyState,
      actions: availableActions(dayEntries),
      today,
      expected: {
        start: works ? '08:00' : null,
        breakStart: works ? '12:00' : null,
        breakEnd: works ? '13:00' : null,
        end: works ? toTime(end % 1440) : null,
      },
      period: { report: current, syncStatus },
      reportsToSign: reports
        .filter((r) => r.status === 'awaiting_signature' || r.status === 'outdated')
        .reverse(),
      daysToFix: reports
        .flatMap((r) => report(r.period.reference).days)
        .filter(
          (d) => d.date < workDate && d.status === 'inconsistent' && d.adjustments.length === 0,
        )
        .map((d) => d.date)
        .sort(),
    };
  }

  // ---------- estado inicial ----------
  const ready = (async () => {
    const current = currentReference();
    for (const back of [3, 2]) {
      const reference = shiftReference(current, -back);
      const content = report(reference);
      if (content.period.end < config.user.trackingStartDate) continue;
      const hash = await sha256(canonicalReportJson(content));
      const outdated = back === 2 && flags.has('desatualizado');
      const signature = sign(
        reference,
        outdated ? '0'.repeat(64) : hash,
        `${addDays(content.period.end, 1)}T09:12:40`,
      );
      syncStatus[signature.id] = 'synced';
      if (back === 2 && flags.has('conflito'))
        enqueue(
          signature.id,
          'report_signature',
          `Assinatura do cartão ${formatReference(reference)}`,
          'conflict',
          'O cartão recalculado no servidor é diferente do assinado.',
        );
    }
    const today = startedOn;
    if (flags.has('novo')) return;
    const planned: [EventType, string][] = flags.has('encerrado')
      ? [
          ['clock_in', '08:01'],
          ['break_start', '12:00'],
          ['break_end', '13:02'],
          ['clock_out', '17:05'],
        ]
      : [['clock_in', '08:01']];
    for (const [type, time] of planned) {
      if (timeToMinutes(time) > timeToMinutes(nowLocal().slice(11, 16))) continue;
      const entry = entryAt(today, type, time);
      entries.push(entry);
      syncStatus[entry.id] = 'synced';
      if (flags.has('duplicada') && type === 'clock_in') {
        voidEntry(today, '07:40', entries, adjustments);
        entries.push(entryAt(today, type, '08:03', { deviceId: OTHER_DEVICE_ID }));
        for (const item of [...entries, ...adjustments]) syncStatus[item.id] ??= 'synced';
      }
      if (flags.has('offline') || flags.has('semservidor') || flags.has('reauth'))
        enqueue(
          entry.id,
          'time_entry',
          `${EVENT_LABELS[type]} - ${formatDate(today)} ${time}`,
          'retry',
          'Sem conexão com o servidor.',
        );
    }
  })();

  /** Espera a carga inicial, simula a demora do banco e exige sessão. */
  const guarded = async <T>(run: () => Promise<Result<T>>): Promise<Result<T>> => {
    await Promise.all([ready, wait()]);
    return session ? run() : fail('UNAUTHENTICATED', 'Entre para continuar.');
  };
  const subscribe = <T>(set: Set<T>, listener: T) => {
    set.add(listener);
    return () => void set.delete(listener);
  };

  return {
    auth: {
      getSession: async () => {
        await wait(50);
        return ok(session);
      },
      changePassword: async ({ username }) => {
        await wait(500);
        session = { ...signedIn, needsReauth: false, user: { ...config.user, username } };
        return ok(session);
      },
      login: async ({ username, password }) => {
        if (password === 'inicial')
          return fail('PASSWORD_CHANGE', 'Crie a sua senha para continuar.');
        await wait(500);
        if (flags.has('offline'))
          return fail(
            'OFFLINE',
            'Sem conexão com o servidor. Verifique a internet e tente de novo.',
          );
        if (password === 'errada')
          return fail('INVALID_CREDENTIALS', 'Usuário ou senha incorretos.');
        session = { ...signedIn, needsReauth: false, user: { ...config.user, username } };
        void flush();
        return ok(session);
      },
      logout: async () => {
        await wait();
        session = null;
        return ok(null);
      },
    },
    clock: {
      getDashboard: () => guarded(async () => ok(await dashboard())),
      punch: ({ eventType }) =>
        guarded(async () => {
          const local = nowLocal();
          const workDate = resolveWorkDate(local, entries);
          const allowed = availableActions(entries.filter((e) => e.workDate === workDate));
          if (!allowed.includes(eventType))
            return fail(
              'INVALID_ACTION',
              'Esta marcação não é possível agora. A tela foi atualizada.',
            );
          const entry = entryAt(workDate, eventType, local, {
            createdAt: new Date().toISOString(),
          });
          entries.push(entry);
          enqueue(
            entry.id,
            'time_entry',
            `${EVENT_LABELS[eventType]} - ${formatDate(workDate)} ${timeOf(local)}`,
          );
          return ok(await dashboard());
        }),
    },
    history: {
      getPeriod: ({ reference }) =>
        guarded(async () => ok({ report: report(reference), syncStatus })),
      exportCsv: ({ reference }) =>
        guarded(async () => ok({ path: `C:\\Documentos\\ponto-${reference}.csv` })),
    },
    adjustments: {
      create: (input) =>
        guarded(async () => {
          const original =
            'timeEntryId' in input ? entries.find((e) => e.id === input.timeEntryId) : undefined;
          if ('timeEntryId' in input && !original)
            return fail('VALIDATION', 'A marcação original não foi encontrada.');
          const workDate = 'workDate' in input ? input.workDate : original!.workDate;
          const request = requestFor(workDate, {
            kind: input.kind,
            reason: input.reason,
            timeEntryId: original?.id ?? null,
            eventType: input.kind === 'inclusion' ? input.eventType : (original?.eventType ?? null),
            requestedLocalDatetime:
              'requestedTime' in input ? `${workDate}T${input.requestedTime}:00` : null,
          });
          adjustments.push(request);
          enqueue(request.id, 'adjustment_request', `Solicitação - ${formatDate(workDate)}`);
          emitData();
          return ok(request);
        }),
    },
    reports: {
      list: () => guarded(async () => ok(await list())),
      get: ({ reference }) => guarded(async () => ok(await detail(reference))),
      sign: ({ reference, hash, password }) =>
        guarded(async () => {
          if (password === 'errada') return fail('INVALID_CREDENTIALS', 'Senha incorreta.');
          if (changeOnce) {
            changeOnce = false;
            const day = report(reference).days.find((d) => d.status === 'complete')!;
            const request = requestFor(day.date, {
              kind: 'justification',
              reason: 'Justificativa registrada em outro computador',
            });
            adjustments.push(request);
            syncStatus[request.id] = 'synced';
          }
          const current = await detail(reference);
          if (current.status === 'open')
            return fail('PERIOD_OPEN', 'Este período ainda não terminou.');
          if (current.status === 'signed')
            return fail('ALREADY_SIGNED', 'Este cartão já está assinado.');
          if (current.hash !== hash)
            return fail('REPORT_CHANGED', 'O cartão mudou. Confira a versão atual.');
          const signature = sign(reference, hash, nowLocal());
          enqueue(
            signature.id,
            'report_signature',
            `Assinatura do cartão ${formatReference(reference)}`,
          );
          emitData();
          return ok(await detail(reference));
        }),
      exportPdf: () => guarded(async () => fail('CANCELLED', 'Cancelado.')),
    },
    management: createMockManagement({
      config,
      roles,
      nowLocal,
      offline: flags.has('offline'),
      empty: flags.has('semequipe'),
      fresh: flags.has('configurar'),
      seed: (shift) => seed(config, startedOn, false, shift),
      entryAt,
      requestFor,
      guarded,
      ok,
      fail,
    }),
    sync: {
      getState: async () => ok(syncState()),
      listItems: () => guarded(async () => ok([...queue.values()])),
      syncNow: () =>
        guarded(async () => {
          if (flags.has('offline'))
            return fail(
              'OFFLINE',
              'Sem conexão com o servidor. O envio será feito quando ela voltar.',
            );
          await flush();
          return ok(syncState());
        }),
    },
    backup: {
      getState: () =>
        guarded(async () =>
          ok({
            savedAt: new Date().toISOString(),
            recordCount: entries.length + adjustments.length + signatures.length,
            unsentCount: syncState().pendingCount,
            failed: false,
          }),
        ),
      openFolder: () => guarded(async () => ok(null)),
    },
    settings: {
      get: async () => ok(settings),
      update: async (input) => {
        await wait();
        settings = { ...settings, ...input };
        return ok(settings);
      },
    },
    app: {
      getVersion: async () => ok('0.2.0'),
      getUpdate: async () => ok(flags.has('atualizacao') ? '0.3.0' : null),
      installUpdate: async () => ok(null),
      quit: async () => ok(null),
    },
    events: {
      onSyncState: (listener) => subscribe(listeners.sync, listener),
      onDataChanged: (listener) => subscribe(listeners.data, listener),
      onNavigate: () => () => undefined,
      onUpdateReady: () => () => undefined,
    },
  };
}
