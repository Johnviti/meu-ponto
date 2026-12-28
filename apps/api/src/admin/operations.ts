import { randomUUID } from 'node:crypto';
import {
  dateRange,
  diffDays,
  effectiveEntries,
  EVENT_LABELS,
  localToUtc,
  periodOf,
  timeToMinutes,
  type Company,
  type DayException,
  type TimeEntry,
  type UserProfile,
  type WorkSchedule,
} from '@meuponto/shared';
import { hashPassword } from '../auth/password.js';
import { revokeSessions } from '../auth/tokens.js';
import { audit } from '../common/audit.js';
import { SetupError } from '../config.js';
import { lockUser, type Database, type Queryable } from '../database/database.js';
import {
  insertAdjustment,
  insertEntry,
  loadDay,
  loadRemoteConfig,
  toAdjustment,
  toEntry,
  type AdjustmentRow,
  type EntryRow,
  type UserRow,
} from '../sync/records.js';
import { differingDays, formatDate, loadReport, localToday, timezoneAt } from '../sync/report.js';

import { suspiciousEntries } from './queries.js';

export const MIN_PASSWORD_LENGTH = 8;
const CLI = 'cli';

export async function findUser(q: Queryable, email: string): Promise<UserRow> {
  const [user] = await q.query<UserRow>('select * from users where email = $1', [
    email.trim().toLowerCase(),
  ]);
  if (!user) throw new SetupError(`Nenhum colaborador com o e-mail ${email}.`);
  return user;
}

export async function loadCompany(q: Queryable): Promise<Company> {
  const [company] = await q.query<Company>(
    'select name, document, address, closing_day as "closingDay" from company_settings',
  );
  return company!;
}

/** Cartões que têm assinatura, contando uma vez cada colaborador e período. */
export async function countSignedReports(q: Queryable): Promise<number> {
  const [row] = await q.query<{ total: number }>(
    'select count(distinct (user_id, reference))::int as total from report_signatures',
  );
  return row!.total;
}

export async function setCompany(db: Database, company: Company): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query(
      'update company_settings set name = $1, document = $2, address = $3, closing_day = $4',
      [company.name, company.document, company.address, company.closingDay],
    );
    await audit(tx, { actor: CLI, action: 'company.set', detail: company });
  });
}

const checkPassword = (password: string) => {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new SetupError(`A senha precisa ter ao menos ${MIN_PASSWORD_LENGTH} caracteres.`);
};

export async function createUser(
  db: Database,
  profile: UserProfile,
  password: string,
): Promise<void> {
  checkPassword(password);
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const rows = await tx.query(
      `insert into users (id, name, email, registration, job_title, department, admission_date,
         tracking_start_date, opening_bank_minutes, password_hash)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (email) do nothing returning id`,
      [
        profile.id,
        profile.name,
        profile.email,
        profile.registration,
        profile.jobTitle,
        profile.department,
        profile.admissionDate,
        profile.trackingStartDate,
        profile.openingBankMinutes,
        passwordHash,
      ],
    );
    if (!rows.length)
      throw new SetupError(`Já existe um colaborador com o e-mail ${profile.email}.`);
    await audit(tx, {
      actor: CLI,
      action: 'user.create',
      userId: profile.id,
      detail: { ...profile },
    });
  });
}

export async function setPassword(db: Database, email: string, password: string): Promise<void> {
  checkPassword(password);
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const user = await findUser(tx, email);
    await lockUser(tx, user.id);
    await tx.query('update users set password_hash = $2 where id = $1', [user.id, passwordHash]);
    await revokeSessions(tx, user.id);
    await audit(tx, { actor: CLI, action: 'user.set_password', userId: user.id });
  });
}

export async function setUserStatus(
  db: Database,
  email: string,
  status: UserRow['status'],
): Promise<void> {
  await db.transaction(async (tx) => {
    const user = await findUser(tx, email);
    await lockUser(tx, user.id);
    await tx.query('update users set status = $2 where id = $1', [user.id, status]);
    if (status === 'inactive') await revokeSessions(tx, user.id);
    await audit(tx, { actor: CLI, action: `user.${status}`, userId: user.id });
  });
}

export async function addSchedule(
  db: Database,
  userId: string,
  input: Omit<WorkSchedule, 'id' | 'version'>,
): Promise<WorkSchedule> {
  const times = [
    input.expectedStart,
    input.expectedBreakStart,
    input.expectedBreakEnd,
    input.expectedEnd,
  ].map(timeToMinutes);
  // Intervalo de tamanho zero (jornada corrida) é válido; as regras não cobrem jornada que vira o dia.
  if (times[0]! >= times[3]! || times.some((t, i) => i > 0 && t < times[i - 1]!))
    throw new SetupError(
      'Os horários precisam estar em ordem: entrada, almoço, retorno e saída no mesmo dia.',
    );
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [last] = await tx.query<{ version: number }>(
      'select coalesce(max(version), 0)::int as version from work_schedules where user_id = $1',
      [userId],
    );
    const schedule: WorkSchedule = { id: randomUUID(), ...input, version: last!.version + 1 };
    await tx.query(
      `insert into work_schedules (id, user_id, code, work_days, expected_start, expected_break_start,
         expected_break_end, expected_end, timezone, version, effective_from, tolerance_per_punch_minutes,
         tolerance_daily_minutes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        schedule.id,
        userId,
        schedule.code,
        schedule.workDays,
        schedule.expectedStart,
        schedule.expectedBreakStart,
        schedule.expectedBreakEnd,
        schedule.expectedEnd,
        schedule.timezone,
        schedule.version,
        schedule.effectiveFrom,
        schedule.tolerancePerPunchMinutes,
        schedule.toleranceDailyMinutes,
      ],
    );
    await audit(tx, {
      actor: CLI,
      action: 'schedule.set',
      userId,
      entityId: schedule.id,
      detail: { ...schedule },
    });
    return schedule;
  });
}

/** userId nulo: vale para todos. Repetir a data troca a descrição. */
export async function addExceptions(
  db: Database,
  userId: string | null,
  exceptions: readonly Omit<DayException, 'id'>[],
): Promise<void> {
  const target = userId
    ? '(user_id, date) where user_id is not null'
    : '(date) where user_id is null';
  await db.transaction(async (tx) => {
    for (const e of exceptions)
      await tx.query(
        `insert into day_exceptions (id, user_id, date, kind, label) values ($1, $2, $3, $4, $5)
         on conflict ${target} do update set kind = excluded.kind, label = excluded.label`,
        [randomUUID(), userId, e.date, e.kind, e.label],
      );
    await audit(tx, { actor: CLI, action: 'exception.add', userId, detail: { exceptions } });
  });
}

export function leaveDays(from: string, to: string, kind: DayException['kind'], label: string) {
  if (to < from) throw new SetupError('A data final vem antes da inicial.');
  if (diffDays(from, to) > 366)
    throw new SetupError('Intervalo maior que um ano; confira as datas.');
  return dateRange(from, to).map((date) => ({ date, kind, label }));
}

export interface Review {
  by: string;
  note: string | null;
}

export async function reviewAdjustment(
  db: Database,
  id: string,
  decision: 'approved' | 'rejected',
  review: Review,
  now: Date,
): Promise<TimeEntry | null> {
  return db.transaction(async (tx) => {
    const [owner] = await tx.query<{ user_id: string }>(
      'select user_id from adjustment_requests where id = $1',
      [id],
    );
    if (!owner) throw new SetupError('Solicitação não encontrada.');
    await lockUser(tx, owner.user_id);
    const [row] = await tx.query<AdjustmentRow>('select * from adjustment_requests where id = $1', [
      id,
    ]);
    if (row!.status !== 'pending') throw new SetupError('Esta solicitação já foi decidida.');

    const entry = decision === 'approved' ? await adjustmentEntry(tx, row!, now) : null;
    if (entry) await insertEntry(tx, entry);
    await decide(tx, id, decision, review, now);
    await audit(tx, {
      actor: review.by,
      action: `adjustment.${decision}`,
      userId: owner.user_id,
      deviceId: row!.device_id,
      entityId: id,
      detail: { note: review.note, timeEntry: entry },
    });
    return entry;
  });
}

const decide = (
  tx: Queryable,
  id: string,
  decision: 'approved' | 'rejected',
  review: Review,
  now: Date,
) =>
  tx.query(
    `update adjustment_requests set status = $2, reviewed_by = $3, reviewed_at = $4, review_note = $5,
       change_seq = nextval('sync_change_seq') where id = $1`,
    [id, decision, review.by, now.toISOString(), review.note],
  );

async function adjustmentEntry(
  tx: Queryable,
  row: AdjustmentRow,
  now: Date,
): Promise<TimeEntry | null> {
  const request = toAdjustment(row);
  if (request.kind === 'justification') return null;

  const original = request.timeEntryId ? await entryById(tx, request.timeEntryId) : null;
  if (request.kind === 'removal') return voiding(tx, original!, now);

  const target = request.kind === 'correction' ? original! : null;
  const workDate = target?.workDate ?? request.workDate;
  const eventType = target?.eventType ?? request.eventType!;
  const { schedules } = await loadRemoteConfig(tx, request.userId);
  const timezone = timezoneAt(workDate, schedules);
  const localDatetime = request.requestedLocalDatetime!;
  const day = await loadDay(tx, request.userId, workDate);
  const entry: TimeEntry = {
    id: randomUUID(),
    userId: request.userId,
    deviceId: request.deviceId,
    eventType,
    workDate,
    ...localToUtc(localDatetime, timezone),
    localDatetime,
    timezone,
    source: 'adjustment',
    adjustsEntryId: target?.id ?? null,
    isVoid: false,
    clockSuspect: false,
    clockNote: null,
    createdAt: createdAfter(day, now),
  };
  // Vale para a inclusão e para a correção de uma marcação anulada, que voltaria a valer.
  const count = (entries: TimeEntry[]) =>
    effectiveEntries(entries).filter((e) => e.eventType === eventType).length;
  if (count([...day, entry]) > Math.max(1, count(day)))
    throw new SetupError(
      `Já existe "${EVENT_LABELS[eventType]}" valendo em ${formatDate(workDate)}. ` +
        'Recuse este pedido e corrija ou anule a marcação existente.',
    );
  return entry;
}

const entryById = async (q: Queryable, id: string): Promise<TimeEntry | null> => {
  const [row] = await q.query<EntryRow>('select * from time_entries where id = $1', [id]);
  return row ? toEntry(row) : null;
};

/** Entre ajustes da mesma marcação vale o createdAt maior, mesmo que o relógio do servidor recue. */
const createdAfter = (day: readonly TimeEntry[], now: Date): string =>
  new Date(
    Math.max(
      now.getTime(),
      ...day.filter((e) => e.source === 'adjustment').map((e) => Date.parse(e.createdAt) + 1),
    ),
  ).toISOString();

async function voiding(tx: Queryable, target: TimeEntry, now: Date): Promise<TimeEntry> {
  const day = await loadDay(tx, target.userId, target.workDate);
  const entry: TimeEntry = {
    ...target,
    id: randomUUID(),
    source: 'adjustment',
    adjustsEntryId: target.id,
    isVoid: true,
    clockSuspect: false,
    clockNote: null,
    createdAt: createdAfter(day, now),
  };
  if (effectiveEntries([...day, entry]).length === effectiveEntries(day).length)
    throw new SetupError('Esta marcação já está anulada.');
  return entry;
}

/**
 * Anulação por iniciativa do RH. O aplicativo mostra o motivo a partir da solicitação aprovada, então
 * uma é criada junto; se o colaborador já tinha pedido, é o pedido dele que fica aprovado.
 */
export async function voidEntry(
  db: Database,
  id: string,
  { by, reason }: { by: string; reason: string },
  now: Date,
): Promise<{ entry: TimeEntry; requestedByUser: boolean }> {
  return db.transaction(async (tx) => {
    const target = await entryById(tx, id);
    if (!target) throw new SetupError('Marcação não encontrada.');
    await lockUser(tx, target.userId);
    const entry = await voiding(tx, target, now);
    await insertEntry(tx, entry);

    const [pending] = await tx.query<{ id: string }>(
      `select id from adjustment_requests where time_entry_id = $1 and kind = 'removal' and status = 'pending'
       order by recorded_at_server, id limit 1`,
      [target.id],
    );
    const requestId = pending?.id ?? randomUUID();
    if (!pending)
      await insertAdjustment(tx, {
        id: requestId,
        userId: target.userId,
        deviceId: target.deviceId,
        kind: 'removal',
        workDate: target.workDate,
        timeEntryId: target.id,
        eventType: target.eventType,
        requestedLocalDatetime: null,
        reason,
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        createdAt: now.toISOString(),
      });
    await decide(tx, requestId, 'approved', { by, note: pending ? reason : null }, now);
    await audit(tx, {
      actor: by,
      action: 'time_entry.void',
      userId: target.userId,
      deviceId: target.deviceId,
      entityId: target.id,
      detail: { reason, timeEntry: entry, adjustmentRequestId: requestId },
    });
    return { entry, requestedByUser: !!pending };
  });
}

export interface SignatureStatus {
  name: string;
  email: string;
  status: 'em aberto' | 'não se aplica' | 'falta assinar' | 'assinado' | 'divergente';
  detail: string;
  /** Marcações do período que aparecem em entries:suspicious. */
  suspicious: number;
}

export async function reportStatus(
  db: Database,
  reference: string,
  now: Date,
): Promise<SignatureStatus[]> {
  const users = await db.query<UserRow>(
    "select * from users where status = 'active' order by name",
  );
  const [company] = await db.query<{ closing_day: number }>(
    'select closing_day from company_settings',
  );
  const period = periodOf(reference, company!.closing_day);
  const suspicious = await suspiciousEntries(db, period);
  const result: SignatureStatus[] = [];
  for (const user of users) {
    const { name, email } = user;
    const { schedules } = await loadRemoteConfig(db, user.id);
    const count = suspicious.filter((e) => e.userId === user.id).length;
    const add = (status: SignatureStatus['status'], detail = '') =>
      result.push({ name, email, status, detail, suspicious: count });
    if (user.tracking_start_date > period.end) {
      add('não se aplica', `controle inicia em ${formatDate(user.tracking_start_date)}`);
      continue;
    }
    if (period.end >= localToday(now, schedules)) {
      add('em aberto', `encerra em ${formatDate(period.end)}`);
      continue;
    }
    // A última gravada: signed_at vem do relógio do computador do colaborador.
    const [signature] = await db.query<{
      report_hash: string;
      report_snapshot: string;
      signed_at: string;
    }>(
      `select report_hash, report_snapshot, signed_at from report_signatures
       where user_id = $1 and reference = $2 order by change_seq desc limit 1`,
      [user.id, reference],
    );
    if (!signature) {
      add('falta assinar');
      continue;
    }
    const server = await loadReport(db, user.id, reference, now);
    if (server.hash === signature.report_hash) add('assinado', `em ${signature.signed_at}`);
    else {
      const days = differingDays(signature.report_snapshot, server.canonical).map(formatDate);
      add('divergente', days.length ? `dias ${days.join(', ')}` : 'cadastro, jornada ou saldo');
    }
  }
  return result;
}

export interface DeviceRow {
  email: string;
  user_id: string;
  id: string;
  name: string;
  status: 'primary' | 'secondary' | 'blocked';
  last_sync_at: string | null;
}

/** O mesmo computador pode ter dois colaboradores: sem --email, o id precisa ser de um só. */
export async function findDevice(
  q: Queryable,
  deviceId: string,
  email?: string,
): Promise<DeviceRow> {
  const devices = await q.query<DeviceRow>(
    `select u.email, d.* from devices d join users u on u.id = d.user_id
     where d.id = $1 and ($2::text is null or u.email = $2)`,
    [deviceId, email?.trim().toLowerCase() ?? null],
  );
  if (!devices.length) throw new SetupError('Dispositivo não encontrado.');
  if (devices.length > 1)
    throw new SetupError(
      `Computador usado por ${devices.map((d) => d.email).join(' e ')}. Informe --email.`,
    );
  return devices[0]!;
}

export async function setDeviceStatus(
  db: Database,
  deviceId: string,
  status: 'primary' | 'blocked',
  email?: string,
): Promise<DeviceRow> {
  return db.transaction(async (tx) => {
    const device = await findDevice(tx, deviceId, email);
    await lockUser(tx, device.user_id);
    if (status === 'primary')
      await tx.query(
        "update devices set status = 'secondary' where user_id = $1 and status = 'primary'",
        [device.user_id],
      );
    else await revokeSessions(tx, device.user_id, device.id);
    await tx.query('update devices set status = $3 where user_id = $1 and id = $2', [
      device.user_id,
      device.id,
      status,
    ]);
    await audit(tx, {
      actor: CLI,
      action: `device.${status}`,
      userId: device.user_id,
      deviceId: device.id,
    });
    return { ...device, status };
  });
}
