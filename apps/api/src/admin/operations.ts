import { randomUUID } from 'node:crypto';
import {
  AdjustmentError,
  dateRange,
  diffDays,
  effectiveEntries,
  EVENT_LABELS,
  localToUtc,
  MIN_PASSWORD_LENGTH,
  nationalHolidays,
  periodOf,
  planAdjustment,
  timeToMinutes,
  type AbsenceDays,
  type CardStatus,
  type Company,
  type DayException,
  type NewAbsence,
  type NewAdjustment,
  type NewPerson,
  type ProfileInput,
  type Role,
  type ScheduleInput,
  type TimeEntry,
  type UserProfile,
  type WorkSchedule,
} from '@meuponto/shared';
import { hashPassword } from '../auth/password.js';
import { revokeSessions } from '../auth/tokens.js';
import { audit } from '../common/audit.js';
import { InputError, NotFoundError, SetupError } from '../config.js';
import { lockUser, type Database, type Queryable } from '../database/database.js';
import {
  insertAdjustment,
  insertEntry,
  loadDay,
  loadRemoteConfig,
  loadRoles,
  toAdjustment,
  toEntry,
  type AdjustmentRow,
  type EntryRow,
  type UserRow,
} from '../sync/records.js';
import {
  cardStatus,
  differingDays,
  formatDate,
  latestSignature,
  loadReport,
  localNow,
  localToday,
  timezoneAt,
} from '../sync/report.js';

import { suspiciousEntries } from './queries.js';

const CLI = 'cli';
/** O nome que a primeira migration grava em company_settings. */
const UNCONFIGURED_COMPANY = 'Empresa não configurada';
const DEFAULT_SCHEDULE = {
  timezone: 'America/Maceio',
  tolerancePerPunchMinutes: 5,
  toleranceDailyMinutes: 10,
};

/** Quem decide: o nome informado na CLI, ou o usuário do aplicativo. */
export interface Actor {
  by: string;
  byId?: string;
  /**
   * Confere a permissão na mesma transação que grava; lança se não puder. userId nulo: a mudança não
   * é sobre um colaborador que já existe.
   */
  authorize?: (tx: Queryable, userId: string | null) => Promise<void>;
}
const BY_CLI: Actor = { by: CLI };
const signedBy = (actor: Actor) => ({ actor: actor.by, actorId: actor.byId ?? null });

export async function findUser(q: Queryable, username: string): Promise<UserRow> {
  const [user] = await q.query<UserRow>('select * from users where username = $1', [
    username.trim().toLowerCase(),
  ]);
  if (!user) throw new SetupError(`Nenhum colaborador com o usuário ${username}.`);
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

export const isCompanyConfigured = (company: Company): boolean =>
  company.name !== UNCONFIGURED_COMPANY && company.document !== '';

export async function setCompany(
  db: Database,
  company: Company,
  actor: Actor = BY_CLI,
): Promise<void> {
  await db.transaction(async (tx) => {
    await actor.authorize?.(tx, null);
    await tx.query(
      'update company_settings set name = $1, document = $2, address = $3, closing_day = $4',
      [company.name, company.document, company.address, company.closingDay],
    );
    await audit(tx, { ...signedBy(actor), action: 'company.set', detail: company });
  });
}

const checkPassword = (password: string) => {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new SetupError(`A senha precisa ter ao menos ${MIN_PASSWORD_LENGTH} caracteres.`);
};

/**
 * tracksTime false: só gerencia, não bate ponto. temporary: a senha é inicial, e a pessoa cria a
 * dela no primeiro acesso.
 */
export async function createUser(
  db: Database,
  profile: UserProfile,
  password: string,
  { tracksTime = true, temporary = true } = {},
): Promise<void> {
  checkPassword(password);
  const passwordHash = await hashPassword(password);
  await db.transaction((tx) =>
    insertUser(tx, profile, { passwordHash, tracksTime, temporary }, BY_CLI),
  );
}

async function insertUser(
  tx: Queryable,
  profile: UserProfile,
  account: { passwordHash: string; tracksTime: boolean; temporary: boolean },
  actor: Actor,
): Promise<void> {
  const rows = await tx.query(
    `insert into users (id, name, username, registration, job_title, department, admission_date,
       tracking_start_date, opening_bank_minutes, password_hash, tracks_time, must_change_password)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     on conflict (username) do nothing returning id`,
    [
      profile.id,
      profile.name,
      profile.username,
      profile.registration,
      profile.jobTitle,
      profile.department,
      profile.admissionDate,
      profile.trackingStartDate,
      profile.openingBankMinutes,
      account.passwordHash,
      account.tracksTime,
      account.temporary,
    ],
  );
  if (!rows.length)
    throw new InputError(`Já existe um colaborador com o usuário ${profile.username}.`);
  await audit(tx, {
    ...signedBy(actor),
    action: 'user.create',
    userId: profile.id,
    detail: { ...profile, tracksTime: account.tracksTime },
  });
}

/** Cadastro feito pelo RH: conta, papéis, gestor e jornada, tudo ou nada. */
export async function createPerson(
  db: Database,
  { roles, managerId, schedule, tracksTime, ...profile }: NewPerson,
  password: string,
  actor: Actor,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await lockAccess(tx);
    await actor.authorize?.(tx, null);
    await assertRegistrationFree(tx, profile.registration, id);
    await insertUser(
      tx,
      { ...profile, id, openingBankMinutes: 0 },
      { passwordHash, tracksTime, temporary: true },
      actor,
    );
    await applyAccess(tx, id, { roles, managerId }, actor);
    if (tracksTime && schedule)
      await insertSchedule(tx, id, await completeSchedule(tx, id, schedule), actor);
  });
}

/** A primeira pessoa do RH, que cadastra as outras pelo aplicativo e completa o próprio cadastro. */
export async function createFirstHr(
  db: Database,
  person: { name: string; username: string },
  password: string,
  today: string,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await lockAccess(tx);
    const [hr] = await tx.query<{ name: string }>(
      `select u.name from users u join user_roles r on r.user_id = u.id
       where r.role = 'hr' and u.status = 'active' limit 1`,
    );
    if (hr)
      throw new SetupError(`${hr.name} já é do RH e pode cadastrar as pessoas no aplicativo.`);
    const profile: UserProfile = {
      id,
      ...person,
      ...{ registration: '', jobTitle: '', department: '', openingBankMinutes: 0 },
      ...{ admissionDate: today, trackingStartDate: today },
    };
    await insertUser(tx, profile, { passwordHash, tracksTime: true, temporary: true }, BY_CLI);
    await applyAccess(tx, id, { roles: ['manager', 'hr'] }, BY_CLI);
  });
}

async function assertRegistrationFree(
  tx: Queryable,
  registration: string,
  userId: string,
): Promise<void> {
  const [taken] = await tx.query<{ name: string }>(
    "select name from users where registration = $1 and status = 'active' and id <> $2 limit 1",
    [registration, userId],
  );
  if (taken) throw new InputError(`A matrícula ${registration} já é de ${taken.name}.`);
}

/** Já marcou ponto, fez um pedido ou assinou. */
export async function hasRecords(q: Queryable, userId: string): Promise<boolean> {
  const rows = await q.query(
    `select 1 from time_entries where user_id = $1
     union all select 1 from adjustment_requests where user_id = $1
     union all select 1 from report_signatures where user_id = $1 limit 1`,
    [userId],
  );
  return rows.length > 0;
}

export async function updateProfile(
  db: Database,
  userId: string,
  profile: ProfileInput,
  actor: Actor,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockAccess(tx);
    await lockUser(tx, userId);
    await actor.authorize?.(tx, userId);
    const [user] = await tx.query<UserRow>('select * from users where id = $1', [userId]);
    if (!user) throw new NotFoundError('Colaborador não encontrado.');
    if (user.status === 'active') await assertRegistrationFree(tx, profile.registration, userId);
    if (profile.trackingStartDate !== user.tracking_start_date && (await hasRecords(tx, userId)))
      throw new SetupError(
        `${user.name} já tem registros de ponto: a data em que o controle começa não muda mais.`,
      );
    await tx.query(
      `update users set name = $2, registration = $3, job_title = $4, department = $5,
         admission_date = $6, tracking_start_date = $7 where id = $1`,
      [
        userId,
        profile.name,
        profile.registration,
        profile.jobTitle,
        profile.department,
        profile.admissionDate,
        profile.trackingStartDate,
      ],
    );
    const before: ProfileInput = {
      name: user.name,
      registration: user.registration,
      jobTitle: user.job_title,
      department: user.department,
      admissionDate: user.admission_date,
      trackingStartDate: user.tracking_start_date,
    };
    await audit(tx, {
      ...signedBy(actor),
      action: 'user.profile',
      userId,
      detail: { before, after: profile },
    });
  });
}

/** Volta a uma senha inicial: a pessoa cria outra ao entrar. */
export async function resetPassword(
  db: Database,
  username: string,
  password: string,
  actor: Actor = BY_CLI,
): Promise<void> {
  checkPassword(password);
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const user = await findUser(tx, username);
    await lockUser(tx, user.id);
    await actor.authorize?.(tx, user.id);
    await tx.query(
      'update users set password_hash = $2, must_change_password = true where id = $1',
      [user.id, passwordHash],
    );
    await revokeSessions(tx, user.id);
    await audit(tx, { ...signedBy(actor), action: 'user.reset_password', userId: user.id });
  });
}

/** Passa a bater ponto a partir de trackingStart, ou deixa de bater se ainda não há nada registrado. */
export async function setTimeTracking(
  db: Database,
  username: string,
  trackingStart: string | null,
): Promise<UserRow> {
  return db.transaction(async (tx) => {
    const user = await findUser(tx, username);
    await lockUser(tx, user.id);
    const tracksTime = trackingStart !== null;
    if (user.tracks_time === tracksTime)
      throw new SetupError(`${user.name} já ${tracksTime ? 'bate' : 'não bate'} ponto.`);
    // O cartão de quem já marcou ponto é documento: não pode sumir das listas.
    if (!tracksTime && (await hasRecords(tx, user.id)))
      throw new SetupError(`${user.name} já tem registros de ponto, e eles precisam continuar.`);
    await tx.query(
      `update users set tracks_time = $2,
         tracking_start_date = coalesce($3::date, tracking_start_date) where id = $1`,
      [user.id, tracksTime, trackingStart],
    );
    await audit(tx, {
      actor: CLI,
      action: 'user.time_tracking',
      userId: user.id,
      detail: { tracksTime, trackingStart },
    });
    return user;
  });
}

export async function setUserStatus(
  db: Database,
  username: string,
  status: UserRow['status'],
  actor: Actor = BY_CLI,
): Promise<void> {
  await db.transaction(async (tx) => {
    const user = await findUser(tx, username);
    await lockUser(tx, user.id);
    await actor.authorize?.(tx, user.id);
    await tx.query('update users set status = $2 where id = $1', [user.id, status]);
    if (status === 'inactive') await revokeSessions(tx, user.id);
    await audit(tx, { ...signedBy(actor), action: `user.${status}`, userId: user.id });
  });
}

export async function addSchedule(
  db: Database,
  userId: string,
  input: Omit<WorkSchedule, 'id' | 'version'>,
): Promise<WorkSchedule> {
  return db.transaction((tx) => insertSchedule(tx, userId, input, BY_CLI));
}

/** Jornada informada pelo RH. */
export async function setSchedule(
  db: Database,
  userId: string,
  input: ScheduleInput,
  actor: Actor,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    await actor.authorize?.(tx, userId);
    const [user] = await tx.query<UserRow>('select * from users where id = $1', [userId]);
    if (!user) throw new NotFoundError('Colaborador não encontrado.');
    if (!user.tracks_time) throw new SetupError(`${user.name} não bate ponto.`);
    await insertSchedule(tx, userId, await completeSchedule(tx, userId, input), actor);
  });
}

/** O que o RH não informa vem da última jornada; o código identifica o horário no cartão. */
async function completeSchedule(
  tx: Queryable,
  userId: string,
  input: ScheduleInput,
): Promise<Omit<WorkSchedule, 'id' | 'version'>> {
  const { schedules } = await loadRemoteConfig(tx, userId);
  const workDays = [...new Set(input.workDays)].sort();
  const hours = (s: ScheduleInput) =>
    [
      s.expectedStart,
      s.expectedBreakStart,
      s.expectedBreakEnd,
      s.expectedEnd,
      ...s.workDays,
    ].join();
  const wanted = hours({ ...input, workDays });
  const same = schedules.find((s) => hours({ ...s, workDays: [...s.workDays].sort() }) === wanted);
  const highest = Math.max(
    0,
    ...schedules.map((s) => Number(s.code)).filter((code) => Number.isInteger(code)),
  );
  const last = schedules.toSorted((a, b) => a.version - b.version).at(-1);
  const { timezone, tolerancePerPunchMinutes, toleranceDailyMinutes } = last ?? DEFAULT_SCHEDULE;
  return {
    ...input,
    workDays,
    code: same?.code ?? String(highest + 1).padStart(2, '0'),
    timezone,
    tolerancePerPunchMinutes,
    toleranceDailyMinutes,
  };
}

async function insertSchedule(
  tx: Queryable,
  userId: string,
  input: Omit<WorkSchedule, 'id' | 'version'>,
  actor: Actor,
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
    ...signedBy(actor),
    action: 'schedule.set',
    userId,
    entityId: schedule.id,
    detail: { ...schedule },
  });
  return schedule;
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

/** Um cadastro por vez, para que dois do RH não ocupem os mesmos dias. */
const lockCalendar = (tx: Queryable) =>
  tx.query("select pg_advisory_xact_lock(hashtextextended('meuponto:calendar', 0))");

/** Feriado, férias ou folga informados pelo RH. Dias já ocupados não são trocados em silêncio. */
export async function registerAbsence(
  db: Database,
  { userId, from, to, kind, label, minutes }: NewAbsence,
  actor: Actor,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCalendar(tx);
    await actor.authorize?.(tx, userId);
    if (userId) {
      const [user] = await tx.query<UserRow>('select * from users where id = $1', [userId]);
      if (!user) throw new NotFoundError('Colaborador não encontrado.');
      if (!user.tracks_time) throw new SetupError(`${user.name} não bate ponto.`);
    }
    const [taken] = await tx.query<{ date: string; label: string }>(
      `select date, label from day_exceptions
       where user_id is not distinct from $1::uuid and date between $2 and $3 order by date limit 1`,
      [userId, from, to],
    );
    if (taken)
      throw new SetupError(
        `${formatDate(taken.date)} já está como "${taken.label}". Remova antes ou escolha outros dias.`,
      );
    for (const date of dateRange(from, to))
      await tx.query(
        `insert into day_exceptions (id, user_id, date, kind, label, minutes)
         values ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), userId, date, kind, label, minutes],
      );
    await audit(tx, {
      ...signedBy(actor),
      action: 'exception.add',
      userId,
      detail: { from, to, kind, label, minutes },
    });
  });
}

export async function removeAbsence(
  db: Database,
  { userId, from, to }: AbsenceDays,
  actor: Actor,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCalendar(tx);
    await actor.authorize?.(tx, userId);
    const removed = await tx.query<Omit<NewAbsence, 'userId' | 'from' | 'to'> & { date: string }>(
      `delete from day_exceptions
       where user_id is not distinct from $1::uuid and date between $2 and $3
       returning date, kind, label, minutes`,
      [userId, from, to],
    );
    if (!removed.length) throw new NotFoundError('Isso já não estava mais no calendário.');
    await audit(tx, {
      ...signedBy(actor),
      action: 'exception.remove',
      userId,
      detail: { exceptions: removed },
    });
  });
}

/** Completa os feriados nacionais do ano; o que já ocupa a data fica como está. */
export async function addNationalHolidays(db: Database, year: number, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCalendar(tx);
    await actor.authorize?.(tx, null);
    const added: { date: string; label: string }[] = [];
    for (const holiday of nationalHolidays(year)) {
      const rows = await tx.query(
        `insert into day_exceptions (id, user_id, date, kind, label)
         values ($1, null, $2, 'holiday', $3)
         on conflict (date) where user_id is null do nothing returning id`,
        [randomUUID(), holiday.date, holiday.label],
      );
      if (rows.length) added.push(holiday);
    }
    if (added.length)
      await audit(tx, { ...signedBy(actor), action: 'exception.add', detail: { holidays: added } });
  });
}

/** Tudo que cai no ano, com os dias seguidos de mesmo motivo reunidos. */
export async function loadAbsences(
  q: Queryable,
  year: number,
): Promise<(NewAbsence & { name: string | null })[]> {
  const days = await q.query<
    Pick<NewAbsence, 'userId' | 'kind' | 'label' | 'minutes'> & { date: string; name: string }
  >(
    `select e.user_id as "userId", u.name, e.date, e.kind, e.label, e.minutes
     from day_exceptions e left join users u on u.id = e.user_id
     order by e.user_id nulls first, e.date`,
  );
  const items: (NewAbsence & { name: string | null })[] = [];
  for (const { date, ...day } of days) {
    const last = items.at(-1);
    if (
      last?.userId === day.userId &&
      last.kind === day.kind &&
      last.label === day.label &&
      last.minutes === day.minutes &&
      diffDays(last.to, date) === 1
    )
      last.to = date;
    else items.push({ ...day, from: date, to: date });
  }
  return items
    .filter((i) => i.from <= `${year}-12-31` && i.to >= `${year}-01-01`)
    .sort((a, b) => a.from.localeCompare(b.from));
}

export function leaveDays(from: string, to: string, kind: DayException['kind'], label: string) {
  if (to < from) throw new SetupError('A data final vem antes da inicial.');
  if (diffDays(from, to) > 366)
    throw new SetupError('Intervalo maior que um ano; confira as datas.');
  return dateRange(from, to).map((date) => ({ date, kind, label }));
}

export interface Review extends Actor {
  note: string | null;
  /** Só tem efeito ao aprovar uma justificativa. */
  excused?: boolean | undefined;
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
    if (!owner) throw new NotFoundError('Solicitação não encontrada.');
    await lockUser(tx, owner.user_id);
    await review.authorize?.(tx, owner.user_id);
    const [row] = await tx.query<AdjustmentRow>('select * from adjustment_requests where id = $1', [
      id,
    ]);
    if (row!.status !== 'pending') throw new SetupError('Esta solicitação já foi decidida.');
    return settle(tx, row!, decision, review, now);
  });
}

async function settle(
  tx: Queryable,
  row: AdjustmentRow,
  decision: 'approved' | 'rejected',
  review: Review,
  now: Date,
  action = `adjustment.${decision}`,
): Promise<TimeEntry | null> {
  const entry = decision === 'approved' ? await adjustmentEntry(tx, row, now) : null;
  if (entry) await insertEntry(tx, entry);
  const excused =
    row.kind === 'justification' && decision === 'approved' ? (review.excused ?? null) : null;
  await decide(tx, row.id, decision, review, now, excused);
  await audit(tx, {
    ...signedBy(review),
    action,
    userId: row.user_id,
    deviceId: row.device_id,
    entityId: row.id,
    detail: { note: review.note, timeEntry: entry, ...(excused === null ? {} : { excused }) },
  });
  return entry;
}

/**
 * Ajuste lançado pelo RH, sem esperar a pessoa pedir. Vira uma solicitação já aprovada: a marcação
 * original continua guardada, e a pessoa vê no histórico o que mudou, por quem e por quê.
 */
export async function adjustDay(
  db: Database,
  userId: string,
  input: NewAdjustment,
  actor: Actor,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    await actor.authorize?.(tx, userId);
    const [user] = await tx.query<UserRow>('select * from users where id = $1', [userId]);
    if (!user) throw new NotFoundError('Colaborador não encontrado.');
    if (!user.tracks_time) throw new SetupError(`${user.name} não bate ponto.`);
    const [device] = await tx.query<{ id: string }>(
      'select id from devices where user_id = $1 order by last_sync_at desc nulls last, id limit 1',
      [userId],
    );
    if (!device)
      throw new SetupError(
        `${user.name} ainda não entrou no aplicativo. O ajuste fica disponível depois do primeiro acesso.`,
      );

    const found = 'timeEntryId' in input ? await entryById(tx, input.timeEntryId) : null;
    const target = found?.userId === userId ? found : null;
    const { schedules } = await loadRemoteConfig(tx, userId);
    const nowLocal = localNow(now, schedules);
    const workDate =
      'workDate' in input ? input.workDate : (target?.workDate ?? nowLocal.slice(0, 10));
    const pending = await tx.query<AdjustmentRow>(
      "select * from adjustment_requests where user_id = $1 and work_date = $2 and status = 'pending'",
      [userId, workDate],
    );
    const request = {
      id: randomUUID(),
      userId,
      deviceId: device.id,
      ...plan(input, {
        nowLocal,
        trackingStartDate: user.tracking_start_date,
        target,
        entries: await loadDay(tx, userId, workDate),
        pending: pending.map(toAdjustment),
      }),
      status: 'pending' as const,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      excused: null,
      createdAt: now.toISOString(),
    };
    await insertAdjustment(tx, request);
    const [row] = await tx.query<AdjustmentRow>('select * from adjustment_requests where id = $1', [
      request.id,
    ]);
    const review = {
      ...actor,
      note: 'Ajuste lançado pelo RH.',
      excused: input.kind === 'justification' ? input.excused : undefined,
    };
    await settle(tx, row!, 'approved', review, now, 'adjustment.direct');
  });
}

function plan(...args: Parameters<typeof planAdjustment>) {
  try {
    return planAdjustment(...args);
  } catch (error) {
    if (!(error instanceof AdjustmentError)) throw error;
    const open = /em aberto/.test(error.message) ? ' Decida em Solicitações.' : '';
    throw new SetupError(error.message + open);
  }
}

const decide = (
  tx: Queryable,
  id: string,
  decision: 'approved' | 'rejected',
  review: Review,
  now: Date,
  excused: boolean | null = null,
) =>
  tx.query(
    `update adjustment_requests set status = $2, reviewed_by = $3, reviewed_at = $4, review_note = $5,
       excused = $6, change_seq = nextval('sync_change_seq') where id = $1`,
    [id, decision, review.by, now.toISOString(), review.note, excused],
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
  { by, byId, authorize, reason }: Actor & { reason: string },
  now: Date,
): Promise<{ entry: TimeEntry; requestedByUser: boolean }> {
  return db.transaction(async (tx) => {
    const target = await entryById(tx, id);
    if (!target) throw new NotFoundError('Marcação não encontrada.');
    await lockUser(tx, target.userId);
    await authorize?.(tx, target.userId);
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
        excused: null,
        createdAt: now.toISOString(),
      });
    await decide(tx, requestId, 'approved', { by, note: pending ? reason : null }, now);
    await audit(tx, {
      actor: by,
      actorId: byId ?? null,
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
  user: UserRow;
  status: CardStatus;
  detail: string;
  signedAt: string | null;
  /** Marcações do período que aparecem em entries:suspicious. */
  suspicious: number;
}

/**
 * Subconsulta com a equipe de um gestor: quem responde a ele e, descendo, quem responde a essas
 * pessoas. O union descarta repetidos, então termina mesmo que o cadastro tenha um ciclo.
 */
export const teamOf = (param: string): string =>
  `(with recursive team as (
      select id from users where manager_id = ${param}
      union
      select u.id from users u join team t on u.manager_id = t.id
    ) select id from team where id <> ${param})`;

/** Quem bate ponto. managerId: só a equipe dele. Sem ele, todos os ativos. */
export async function reportStatus(
  db: Queryable,
  reference: string,
  now: Date,
  managerId: string | null = null,
): Promise<SignatureStatus[]> {
  const users = await db.query<UserRow>(
    `select * from users where status = 'active' and tracks_time and ($1::uuid is null or id in ${teamOf('$1')})
     order by name, id`,
    [managerId],
  );
  const { closingDay } = await loadCompany(db);
  const period = periodOf(reference, closingDay);
  const suspicious = await suspiciousEntries(db, period);
  const result: SignatureStatus[] = [];
  for (const user of users) {
    const { schedules } = await loadRemoteConfig(db, user.id);
    const count = suspicious.filter((e) => e.userId === user.id).length;
    const add = (status: CardStatus, detail = '', signedAt: string | null = null) =>
      result.push({ user, status, detail, signedAt, suspicious: count });
    if (user.tracking_start_date > period.end) {
      add('not_applicable', `controle inicia em ${formatDate(user.tracking_start_date)}`);
      continue;
    }
    if (period.end >= localToday(now, schedules)) {
      add('open', `encerra em ${formatDate(period.end)}`);
      continue;
    }
    const signature = await latestSignature(db, user.id, reference);
    if (!signature) {
      add('awaiting_signature');
      continue;
    }
    const server = await loadReport(db, user.id, reference, now);
    const status = cardStatus(server, signature);
    const days =
      status === 'outdated'
        ? differingDays(signature.reportSnapshot, server.canonical).map(formatDate)
        : null;
    const detail = !days
      ? ''
      : days.length
        ? `${days.length === 1 ? 'dia' : 'dias'} ${days.join(', ')}`
        : 'cadastro, jornada ou saldo';
    add(status, detail, signature.signedAtUtc);
  }
  return result;
}

interface AccessChange {
  roles?: Role[];
  managerId?: string | null;
}

/** Papel e equipe dependem de mais de uma pessoa: uma mudança por vez. */
const lockAccess = (tx: Queryable) =>
  tx.query("select pg_advisory_xact_lock(hashtextextended('meuponto:access', 0))");

/** O que for omitido não muda. */
export async function setAccess(
  db: Database,
  userId: string,
  input: AccessChange,
  actor: Actor,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockAccess(tx);
    await actor.authorize?.(tx, userId);
    await applyAccess(tx, userId, input, actor);
  });
}

/** Depois de lockAccess. */
async function applyAccess(
  tx: Queryable,
  userId: string,
  input: AccessChange,
  actor: Actor,
): Promise<void> {
  const [user] = await tx.query<UserRow>('select * from users where id = $1', [userId]);
  if (!user) throw new NotFoundError('Colaborador não encontrado.');
  const before = { roles: await loadRoles(tx, userId), managerId: user.manager_id };
  const roles = input.roles ? [...new Set(input.roles)] : before.roles;
  const managerId = input.managerId === undefined ? before.managerId : input.managerId;

  if (managerId && managerId !== before.managerId) await checkManager(tx, user, managerId);
  if (before.roles.includes('manager') && !roles.includes('manager')) {
    const [team] = await tx.query<{ total: number }>(
      "select count(*)::int as total from users where manager_id = $1 and status = 'active'",
      [userId],
    );
    if (team!.total)
      throw new SetupError(
        `${user.name} ainda é gestor de ${team!.total} pessoa(s). Troque o gestor delas antes.`,
      );
  }

  await tx.query('update users set manager_id = $2 where id = $1', [userId, managerId]);
  await tx.query('delete from user_roles where user_id = $1 and role <> all($2::text[])', [
    userId,
    roles,
  ]);
  for (const role of roles)
    await tx.query(
      'insert into user_roles (user_id, role) values ($1, $2) on conflict do nothing',
      [userId, role],
    );
  await audit(tx, {
    ...signedBy(actor),
    action: 'user.access',
    userId,
    detail: { before, after: { roles, managerId } },
  });
}

async function checkManager(tx: Queryable, user: UserRow, managerId: string): Promise<void> {
  if (managerId === user.id) throw new SetupError('Ninguém pode ser gestor de si mesmo.');
  const [manager] = await tx.query<UserRow>('select * from users where id = $1', [managerId]);
  if (!manager) throw new NotFoundError('Gestor não encontrado.');
  if (manager.status !== 'active') throw new SetupError(`${manager.name} está inativo.`);
  if (!(await loadRoles(tx, managerId)).includes('manager'))
    throw new SetupError(`${manager.name} não tem o papel de gestor.`);
  const [below] = await tx.query(`select 1 where $2::uuid in ${teamOf('$1')}`, [
    user.id,
    managerId,
  ]);
  if (below)
    throw new SetupError(
      `${manager.name} é da equipe de ${user.name}: um aprovaria os pedidos do outro.`,
    );
}

export interface DeviceRow {
  username: string;
  user_id: string;
  id: string;
  name: string;
  status: 'primary' | 'secondary' | 'blocked';
  last_sync_at: string | null;
}

/** O mesmo computador pode ter dois colaboradores: sem --username, o id precisa ser de um só. */
export async function findDevice(
  q: Queryable,
  deviceId: string,
  username?: string,
): Promise<DeviceRow> {
  const devices = await q.query<DeviceRow>(
    `select u.username, d.* from devices d join users u on u.id = d.user_id
     where d.id = $1 and ($2::text is null or u.username = $2)`,
    [deviceId, username?.trim().toLowerCase() ?? null],
  );
  if (!devices.length) throw new SetupError('Dispositivo não encontrado.');
  if (devices.length > 1)
    throw new SetupError(
      `Computador usado por ${devices.map((d) => d.username).join(' e ')}. Informe --username.`,
    );
  return devices[0]!;
}

export async function setDeviceStatus(
  db: Database,
  deviceId: string,
  status: 'primary' | 'blocked',
  username?: string,
): Promise<DeviceRow> {
  return db.transaction(async (tx) => {
    const device = await findDevice(tx, deviceId, username);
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
