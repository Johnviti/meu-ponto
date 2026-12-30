import { createHash, randomUUID } from 'node:crypto';
import {
  addDays,
  dateRange,
  localToUtc,
  periodForDate,
  shiftReference,
  SIGNATURE_STATEMENT,
  toLocal,
  weekday,
  type AdjustmentRequest,
  type EventType,
  type Role,
  type TimeEntry,
} from '@meuponto/shared';
import { SetupError, type AppConfig } from '../config.js';
import { lockUser, type Database, type Queryable } from '../database/database.js';
import {
  insertAdjustment,
  insertEntry,
  insertSignature,
  toEntry,
  type EntryRow,
  type UserRow,
} from '../sync/records.js';
import { loadReport } from '../sync/report.js';
import {
  addExceptions,
  addSchedule,
  createUser,
  leaveDays,
  setAccess,
  setCompany,
} from './operations.js';

/** Credenciais fictícias, só para desenvolvimento; a senha é a mesma. Documentadas em docs/api.md. */
export const DEMO_USERNAME = 'demo';
export const DEMO_MANAGER_USERNAME = 'gestor';
export const DEMO_HR_USERNAME = 'rh';
export const DEMO_PASSWORD = 'demo-ponto-2026';

const TIMEZONE = 'America/Maceio';
const TRACKING_START = '2026-10-16';

const NATIONAL_HOLIDAYS: Record<string, string> = {
  '2026-01-01': 'Confraternização Universal',
  '2026-04-03': 'Paixão de Cristo',
  '2026-04-21': 'Tiradentes',
  '2026-05-01': 'Dia do Trabalho',
  '2026-09-07': 'Independência do Brasil',
  '2026-10-12': 'Nossa Senhora Aparecida',
  '2026-11-02': 'Finados',
  '2026-11-15': 'Proclamação da República',
  '2026-11-20': 'Consciência Negra',
  '2026-12-25': 'Natal',
  '2027-01-01': 'Confraternização Universal',
  '2027-03-26': 'Paixão de Cristo',
  '2027-04-21': 'Tiradentes',
  '2027-05-01': 'Dia do Trabalho',
  '2027-09-07': 'Independência do Brasil',
  '2027-10-12': 'Nossa Senhora Aparecida',
  '2027-11-02': 'Finados',
  '2027-11-15': 'Proclamação da República',
  '2027-11-20': 'Consciência Negra',
  '2027-12-25': 'Natal',
};

const VACATION = leaveDays('2026-12-07', '2026-12-11', 'leave', 'Férias');

/** Entrada, almoço, retorno, saída; repetidos em sequência nos dias úteis. */
const ROUTINE = [
  ['08:01', '12:00', '13:01', '17:03'],
  ['07:52', '12:04', '13:02', '17:21'],
  ['08:17', '12:00', '13:00', '17:02'],
  ['07:58', '12:01', '13:00', '18:34'],
  ['08:00', '12:10', '13:32', '17:00'],
  ['07:45', '11:58', '12:59', '16:30'],
  ['08:03', '12:02', '13:01', '17:00'],
  ['08:24', '12:15', '13:14', '19:06'],
];
const FORGOTTEN = '2026-12-21';
/** null: não marcou. A saída de 17/12 fica para corrigir; a de 21/12 já tem solicitação pendente. */
const SPECIAL: Record<string, (string | null)[]> = {
  '2026-11-11': [null, null, null, null],
  '2026-11-18': ['08:00', null, null, '12:00'],
  '2026-12-17': ['08:02', '12:01', '13:00', null],
  [FORGOTTEN]: ['07:57', '12:00', '13:02', null],
};
const TYPES: EventType[] = ['clock_in', 'break_start', 'break_end', 'clock_out'];

interface DemoPerson {
  name: string;
  username: string;
  registration: string;
  jobTitle: string;
  department: string;
  openingBankMinutes: number;
  roles: Role[];
  managerUsername: string | null;
  /** Onde começa na ROUTINE, para os horários não serem iguais entre as pessoas. */
  shift: number;
  special: Record<string, (string | null)[]>;
  onLeave: boolean;
  /** Marcações de hoje; só entram as que já passaram da hora. */
  today: string[];
  request:
    | (Pick<AdjustmentRequest, 'kind' | 'workDate' | 'reason'> & {
        eventType?: EventType;
        time?: string;
      })
    | null;
  /** Quantos dos cartões encerrados já assinou, a partir do mais antigo. */
  signed: number;
}

/** Quem é gestor vem antes de quem responde a ele. */
const PEOPLE: DemoPerson[] = [
  {
    name: 'Helena Exemplo Rocha',
    username: DEMO_HR_USERNAME,
    registration: '000101',
    jobTitle: 'Analista de RH',
    department: 'Pessoas',
    openingBankMinutes: 95,
    roles: ['manager', 'hr'],
    managerUsername: null,
    shift: 6,
    special: {},
    onLeave: false,
    today: ['07:58', '12:02', '13:01', '17:00'],
    request: null,
    signed: 9,
  },
  {
    name: 'Renato Exemplo Costa',
    username: DEMO_MANAGER_USERNAME,
    registration: '000110',
    jobTitle: 'Coordenador de Sistemas',
    department: 'Tecnologia',
    openingBankMinutes: 210,
    roles: ['manager'],
    managerUsername: DEMO_HR_USERNAME,
    shift: 3,
    special: { '2026-12-18': ['08:00', '12:00', '13:00', null] },
    onLeave: false,
    today: ['08:04', '12:00', '13:00', '17:06'],
    request: {
      kind: 'inclusion',
      workDate: '2026-12-18',
      eventType: 'clock_out',
      time: '17:30',
      reason: 'Reunião externa no fim do dia, encerrei fora do computador.',
    },
    signed: 1,
  },
  {
    name: 'Marina Exemplo da Silva',
    username: DEMO_USERNAME,
    registration: '000123',
    jobTitle: 'Analista de Sistemas',
    department: 'Tecnologia',
    openingBankMinutes: 454,
    roles: [],
    managerUsername: DEMO_MANAGER_USERNAME,
    shift: 0,
    special: SPECIAL,
    onLeave: true,
    today: [],
    request: {
      kind: 'inclusion',
      workDate: FORGOTTEN,
      eventType: 'clock_out',
      time: '17:10',
      reason: 'Esqueci de encerrar o expediente.',
    },
    signed: 0,
  },
  {
    name: 'Caio Exemplo Nunes',
    username: 'caio',
    registration: '000131',
    jobTitle: 'Desenvolvedor',
    department: 'Tecnologia',
    openingBankMinutes: -45,
    roles: [],
    managerUsername: DEMO_MANAGER_USERNAME,
    shift: 2,
    special: { '2026-12-22': ['08:41', '12:00', '13:00', '17:04'] },
    onLeave: false,
    today: ['08:11', '12:05', '13:04', '17:12'],
    request: {
      kind: 'correction',
      workDate: '2026-12-22',
      eventType: 'clock_in',
      time: '08:02',
      reason: 'O computador atualizou ao ligar e só consegui abrir o aplicativo mais tarde.',
    },
    signed: 9,
  },
  {
    name: 'Lívia Exemplo Prado',
    username: 'livia',
    registration: '000138',
    jobTitle: 'Analista de Suporte',
    department: 'Tecnologia',
    openingBankMinutes: 0,
    roles: [],
    managerUsername: DEMO_MANAGER_USERNAME,
    shift: 5,
    special: { '2026-12-16': [null, null, null, null] },
    onLeave: false,
    today: ['07:49', '11:58'],
    request: {
      kind: 'justification',
      workDate: '2026-12-16',
      reason: 'Consulta médica; entreguei o atestado no mesmo dia.',
    },
    signed: 1,
  },
];

/** UUID fixo por nome: rodar de novo encontra os mesmos registros. */
function seedId(name: string): string {
  const h = createHash('sha256').update(`meuponto:demo:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function assertSeedAllowed(config: AppConfig): void {
  // NODE_ENV esquecido é comum; ter DATABASE_URL já indica um banco que pode ser de verdade.
  if (config.production || config.databaseUrl)
    throw new SetupError(
      'seed:demo cria um usuário com senha pública e só roda no banco embutido: remova DATABASE_URL e NODE_ENV=production.',
    );
}

export async function seedDemo(db: Database, config: AppConfig): Promise<{ created: number }> {
  assertSeedAllowed(config);

  const [company] = await db.query<{ document: string }>('select document from company_settings');
  // Não sobrescreve uma empresa que alguém já configurou.
  if (!company!.document)
    await setCompany(db, {
      name: 'Aurora Exemplo Tecnologia Ltda (fictícia)',
      document: '00.000.000/0000-00',
      address: 'Rua do Exemplo, 100 - Maceió/AL',
      closingDay: 15,
    });
  const holidays = await db.query<{ date: string }>(
    'select date from day_exceptions where user_id is null',
  );
  const missing = Object.entries(NATIONAL_HOLIDAYS).filter(
    ([date]) => !holidays.some((h) => h.date === date),
  );
  if (missing.length)
    await addExceptions(
      db,
      null,
      missing.map(([date, label]) => ({ date, kind: 'holiday' as const, label })),
    );

  let created = 0;
  for (const person of PEOPLE) created += await seedPerson(db, config, person);
  return { created };
}

async function seedPerson(db: Database, config: AppConfig, person: DemoPerson): Promise<number> {
  const byUsername = async (username: string) =>
    (await db.query<UserRow>('select * from users where username = $1', [username]))[0];
  let user = await byUsername(person.username);
  if (!user) {
    const { name, username, registration, jobTitle, department, openingBankMinutes } = person;
    await createUser(
      db,
      {
        ...{ id: randomUUID(), name, username, registration, jobTitle, department },
        admissionDate: '2025-03-10',
        trackingStartDate: TRACKING_START,
        openingBankMinutes,
      },
      DEMO_PASSWORD,
      { temporary: false },
    );
    user = await byUsername(person.username);
    const manager = person.managerUsername ? await byUsername(person.managerUsername) : null;
    await setAccess(
      db,
      user!.id,
      { roles: person.roles, managerId: manager?.id ?? null },
      { by: 'cli' },
    );
  }
  const userId = user!.id;
  const schedules = await db.query('select 1 from work_schedules where user_id = $1 limit 1', [
    userId,
  ]);
  if (!schedules.length)
    await addSchedule(db, userId, {
      code: '01',
      workDays: [1, 2, 3, 4, 5],
      expectedStart: '08:00',
      expectedBreakStart: '12:00',
      expectedBreakEnd: '13:00',
      expectedEnd: '17:00',
      timezone: TIMEZONE,
      effectiveFrom: '2025-03-10',
      tolerancePerPunchMinutes: 5,
      toleranceDailyMinutes: 10,
    });
  const leave = person.onLeave ? VACATION : [];
  const leaves = await db.query('select 1 from day_exceptions where user_id = $1 limit 1', [
    userId,
  ]);
  if (leave.length && !leaves.length) await addExceptions(db, userId, leave);

  const deviceId = seedId('device');
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    // Secundário e nunca usado para entrar: o primeiro computador real vira o principal.
    await tx.query(
      `insert into devices (user_id, id, name, platform, app_version, status)
       values ($1, $2, 'Dados de demonstração', 'seed', '0', 'secondary') on conflict do nothing`,
      [userId, deviceId],
    );
    const used = new Set(
      (
        await tx.query<{ work_date: string }>(
          'select distinct work_date from time_entries where user_id = $1',
          [userId],
        )
      ).map((r) => r.work_date),
    );
    const nowLocal = toLocal(config.now(), TIMEZONE).localDatetime;
    const today = nowLocal.slice(0, 10);
    const daysOff = new Set([...Object.keys(NATIONAL_HOLIDAYS), ...leave.map((v) => v.date)]);
    let count = 0;
    let index = person.shift;
    for (const date of dateRange(TRACKING_START, today)) {
      if ([0, 6].includes(weekday(date)) || daysOff.has(date)) continue;
      const times =
        date === today
          ? person.today.filter((time) => `${date}T${time}:00` <= nowLocal)
          : (person.special[date] ?? ROUTINE[index++ % ROUTINE.length]!);
      if (used.has(date)) continue;
      for (const [i, time] of times.entries()) {
        if (!time) continue;
        const localDatetime = `${date}T${time}:00`;
        const at = localToUtc(localDatetime, TIMEZONE);
        const entry: TimeEntry = {
          id: seedId(`${userId}:${date}:${TYPES[i]}`),
          userId,
          deviceId,
          eventType: TYPES[i]!,
          workDate: date,
          ...at,
          localDatetime,
          timezone: TIMEZONE,
          source: 'manual',
          adjustsEntryId: null,
          isVoid: false,
          clockSuspect: false,
          clockNote: null,
          createdAt: at.occurredAtUtc,
        };
        if (await insertEntry(tx, entry)) count++;
      }
    }
    if (person.request && person.request.workDate < addDays(today, -1))
      await insertAdjustment(tx, await demoRequest(tx, userId, deviceId, person.request));
    await signClosed(tx, userId, deviceId, person.signed, config.now());
    return count;
  });
}

async function demoRequest(
  tx: Queryable,
  userId: string,
  deviceId: string,
  { kind, workDate, reason, eventType, time }: NonNullable<DemoPerson['request']>,
): Promise<AdjustmentRequest> {
  const [target] =
    kind === 'correction'
      ? await tx.query<EntryRow>(
          'select * from time_entries where user_id = $1 and work_date = $2 and event_type = $3',
          [userId, workDate, eventType],
        )
      : [];
  return {
    id: seedId(`${userId}:request`),
    userId,
    deviceId,
    kind,
    workDate,
    timeEntryId: target ? toEntry(target).id : null,
    eventType: eventType ?? null,
    requestedLocalDatetime: time ? `${workDate}T${time}:00` : null,
    reason,
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    excused: null,
    createdAt: localToUtc(`${addDays(workDate, 1)}T08:30:00`, TIMEZONE).occurredAtUtc,
  };
}

async function signClosed(
  tx: Queryable,
  userId: string,
  deviceId: string,
  total: number,
  now: Date,
): Promise<void> {
  let reference = periodForDate(TRACKING_START, 15).reference;
  for (let i = 0; i < total; i++, reference = shiftReference(reference, 1)) {
    const { report, canonical, hash, today } = await loadReport(tx, userId, reference, now);
    if (report.period.end >= today) return;
    const localDatetime = `${addDays(report.period.end, 1)}T09:1${i % 10}:00`;
    const at = localToUtc(localDatetime, TIMEZONE);
    if (at.occurredAtUtc > now.toISOString()) return;
    await insertSignature(
      tx,
      {
        id: seedId(`${userId}:signature:${reference}`),
        userId,
        deviceId,
        reference,
        periodStart: report.period.start,
        periodEnd: report.period.end,
        reportHash: hash,
        reportSnapshot: canonical,
        statement: SIGNATURE_STATEMENT,
        signedAtUtc: at.occurredAtUtc,
        utcOffset: at.utcOffset,
        localDatetime,
        timezone: TIMEZONE,
      },
      null,
    );
  }
}
