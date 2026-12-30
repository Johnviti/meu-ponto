import type {
  AdjustmentRequest,
  Allowance,
  Company,
  DayException,
  EventType,
  RemoteConfig,
  ReportSignature,
  Role,
  TimeEntry,
  UserProfile,
  WorkSchedule,
} from '@meuponto/shared';
import type { Queryable } from '../database/database.js';

export interface UserRow {
  id: string;
  name: string;
  username: string;
  registration: string;
  job_title: string;
  department: string;
  admission_date: string;
  tracking_start_date: string;
  opening_bank_minutes: number;
  password_hash: string;
  status: 'active' | 'inactive';
  manager_id: string | null;
  /** false: conta só de gestão, que não bate ponto. */
  tracks_time: boolean;
  /** Ainda com a senha inicial. */
  must_change_password: boolean;
}

interface SyncedRow {
  id: string;
  user_id: string;
  device_id: string;
  recorded_at_server: string;
  conflict_reason: string | null;
}

export interface EntryRow extends SyncedRow {
  event_type: EventType;
  work_date: string;
  occurred_at: string;
  local_datetime: string;
  timezone: string;
  utc_offset: number;
  source: TimeEntry['source'];
  adjusts_entry_id: string | null;
  is_void: boolean;
  clock_suspect: boolean;
  clock_note: string | null;
  created_at: string;
}

export interface AdjustmentRow extends SyncedRow {
  kind: AdjustmentRequest['kind'];
  work_date: string;
  time_entry_id: string | null;
  event_type: EventType | null;
  requested_local_datetime: string | null;
  reason: string;
  status: AdjustmentRequest['status'];
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  excused: boolean | null;
  created_at: string;
}

export interface SignatureRow extends SyncedRow {
  reference: string;
  period_start: string;
  period_end: string;
  report_hash: string;
  report_snapshot: string;
  statement: string;
  signed_at: string;
  local_datetime: string;
  timezone: string;
  utc_offset: number;
}

export const toUserProfile = (r: UserRow): UserProfile => ({
  id: r.id,
  name: r.name,
  username: r.username,
  registration: r.registration,
  jobTitle: r.job_title,
  department: r.department,
  admissionDate: r.admission_date,
  trackingStartDate: r.tracking_start_date,
  openingBankMinutes: r.opening_bank_minutes,
});

export const toEntry = (r: EntryRow): TimeEntry => ({
  id: r.id,
  userId: r.user_id,
  deviceId: r.device_id,
  eventType: r.event_type,
  workDate: r.work_date,
  occurredAtUtc: r.occurred_at,
  localDatetime: r.local_datetime,
  timezone: r.timezone,
  utcOffset: r.utc_offset,
  source: r.source,
  adjustsEntryId: r.adjusts_entry_id,
  isVoid: r.is_void,
  clockSuspect: r.clock_suspect,
  clockNote: r.clock_note,
  createdAt: r.created_at,
});

export const toAdjustment = (r: AdjustmentRow): AdjustmentRequest => ({
  id: r.id,
  userId: r.user_id,
  deviceId: r.device_id,
  kind: r.kind,
  workDate: r.work_date,
  timeEntryId: r.time_entry_id,
  eventType: r.event_type,
  requestedLocalDatetime: r.requested_local_datetime,
  reason: r.reason,
  status: r.status,
  reviewedBy: r.reviewed_by,
  reviewedAt: r.reviewed_at,
  reviewNote: r.review_note,
  excused: r.excused,
  createdAt: r.created_at,
});

export const toSignature = (r: SignatureRow): ReportSignature => ({
  id: r.id,
  userId: r.user_id,
  deviceId: r.device_id,
  reference: r.reference,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  reportHash: r.report_hash,
  reportSnapshot: r.report_snapshot,
  statement: r.statement,
  signedAtUtc: r.signed_at,
  localDatetime: r.local_datetime,
  timezone: r.timezone,
  utcOffset: r.utc_offset,
});

/** Devolve o recorded_at_server, ou null se o id já existe. */
export type Inserted = string | null;

const inserted = (rows: { recorded_at_server: string }[]): Inserted =>
  rows[0]?.recorded_at_server ?? null;

export const insertEntry = async (
  tx: Queryable,
  e: TimeEntry,
  conflictReason: string | null = null,
): Promise<Inserted> =>
  inserted(
    await tx.query(
      `insert into time_entries (id, user_id, device_id, event_type, work_date, occurred_at, local_datetime,
         timezone, utc_offset, source, adjusts_entry_id, clock_suspect, clock_note, created_at, conflict_reason, is_void)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       on conflict (id) do nothing returning recorded_at_server`,
      [
        e.id,
        e.userId,
        e.deviceId,
        e.eventType,
        e.workDate,
        e.occurredAtUtc,
        e.localDatetime,
        e.timezone,
        e.utcOffset,
        e.source,
        e.adjustsEntryId,
        e.clockSuspect,
        e.clockNote,
        e.createdAt,
        conflictReason,
        e.isVoid,
      ],
    ),
  );

export const loadDay = async (
  q: Queryable,
  userId: string,
  workDate: string,
): Promise<TimeEntry[]> =>
  (
    await q.query<EntryRow>(
      'select * from time_entries where user_id = $1 and work_date = $2 order by local_datetime, id',
      [userId, workDate],
    )
  ).map(toEntry);

/** Sempre pendente: status e revisão são decisão do servidor, não do cliente. */
export const insertAdjustment = async (tx: Queryable, a: AdjustmentRequest): Promise<Inserted> =>
  inserted(
    await tx.query(
      `insert into adjustment_requests (id, user_id, device_id, kind, work_date, time_entry_id, event_type,
         requested_local_datetime, reason, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (id) do nothing returning recorded_at_server`,
      [
        a.id,
        a.userId,
        a.deviceId,
        a.kind,
        a.workDate,
        a.timeEntryId,
        a.eventType,
        a.requestedLocalDatetime,
        a.reason,
        a.createdAt,
      ],
    ),
  );

export const insertSignature = async (
  tx: Queryable,
  s: ReportSignature,
  conflictReason: string | null,
): Promise<Inserted> =>
  inserted(
    await tx.query(
      `insert into report_signatures (id, user_id, device_id, reference, period_start, period_end, report_hash,
         report_snapshot, statement, signed_at, local_datetime, timezone, utc_offset, conflict_reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       on conflict (id) do nothing returning recorded_at_server`,
      [
        s.id,
        s.userId,
        s.deviceId,
        s.reference,
        s.periodStart,
        s.periodEnd,
        s.reportHash,
        s.reportSnapshot,
        s.statement,
        s.signedAtUtc,
        s.localDatetime,
        s.timezone,
        s.utcOffset,
        conflictReason,
      ],
    ),
  );

/** Configuração como o aplicativo recebe; o cartão do servidor é montado com exatamente a mesma. */
export async function loadRemoteConfig(q: Queryable, userId: string): Promise<RemoteConfig> {
  const [company] = await q.query<Company>(
    'select name, document, address, closing_day as "closingDay" from company_settings',
  );
  const [user] = await q.query<UserRow>('select * from users where id = $1', [userId]);
  const schedules = await q.query<WorkSchedule>(
    `select id, code, work_days as "workDays", expected_start as "expectedStart",
       expected_break_start as "expectedBreakStart", expected_break_end as "expectedBreakEnd",
       expected_end as "expectedEnd", timezone, version, effective_from as "effectiveFrom",
       tolerance_per_punch_minutes as "tolerancePerPunchMinutes",
       tolerance_daily_minutes as "toleranceDailyMinutes"
     from work_schedules where user_id = $1 order by effective_from, version`,
    [userId],
  );
  // Na mesma data, a exceção do usuário vence a geral (nulls last).
  const exceptions = await q.query<DayException>(
    `select distinct on (date) id, date, kind, label from day_exceptions
     where (user_id is null or user_id = $1) and kind in ('holiday', 'leave', 'day_off')
     order by date, user_id nulls last`,
    [userId],
  );
  // Separados: um abono de horas não pode esconder o feriado geral do mesmo dia.
  const allowances = await q.query<Allowance>(
    `select id, date, kind, label, minutes from day_exceptions
     where (user_id is null or user_id = $1) and kind in ('partial', 'compensation')
     order by date, user_id nulls last`,
    [userId],
  );
  const roles = await loadRoles(q, userId);
  return {
    company: company!,
    user: toUserProfile(user!),
    schedules,
    exceptions,
    allowances,
    roles,
    tracksTime: user!.tracks_time,
  };
}

export const loadRoles = async (q: Queryable, userId: string): Promise<Role[]> =>
  (
    await q.query<{ role: Role }>(
      'select role from user_roles where user_id = $1 order by role desc',
      [userId],
    )
  ).map((r) => r.role);
