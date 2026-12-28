import { createHash, randomUUID } from 'node:crypto';
import {
  addDays,
  dateRange,
  localToUtc,
  toLocal,
  weekday,
  type AdjustmentRequest,
  type EventType,
  type TimeEntry,
} from '@meuponto/shared';
import { SetupError, type AppConfig } from '../config.js';
import { lockUser, type Database } from '../database/database.js';
import { insertAdjustment, insertEntry, type UserRow } from '../sync/records.js';
import { addExceptions, addSchedule, createUser, leaveDays, setCompany } from './operations.js';

/** Credencial fictícia, só para desenvolvimento. Documentada em docs/api.md. */
export const DEMO_EMAIL = 'demo@meuponto.test';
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

  const byEmail = () => db.query<UserRow>('select * from users where email = $1', [DEMO_EMAIL]);
  let [user] = await byEmail();
  if (!user) {
    await createUser(
      db,
      {
        id: randomUUID(),
        name: 'Marina Exemplo da Silva',
        email: DEMO_EMAIL,
        registration: '000123',
        jobTitle: 'Analista de Sistemas',
        department: 'Tecnologia',
        admissionDate: '2025-03-10',
        trackingStartDate: TRACKING_START,
        openingBankMinutes: 454,
      },
      DEMO_PASSWORD,
    );
    [user] = await byEmail();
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
  const leaves = await db.query('select 1 from day_exceptions where user_id = $1 limit 1', [
    userId,
  ]);
  if (!leaves.length) await addExceptions(db, userId, VACATION);

  const deviceId = seedId('device');
  const created = await db.transaction(async (tx) => {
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
    const yesterday = addDays(toLocal(config.now(), TIMEZONE).localDatetime.slice(0, 10), -1);
    const daysOff = new Set([...Object.keys(NATIONAL_HOLIDAYS), ...VACATION.map((v) => v.date)]);
    let count = 0;
    let index = 0;
    for (const date of dateRange(TRACKING_START, yesterday)) {
      if ([0, 6].includes(weekday(date)) || daysOff.has(date)) continue;
      const times = SPECIAL[date] ?? ROUTINE[index++ % ROUTINE.length]!;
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
    if (FORGOTTEN < yesterday) {
      const request: AdjustmentRequest = {
        id: seedId(`${userId}:request`),
        userId,
        deviceId,
        kind: 'inclusion',
        workDate: FORGOTTEN,
        timeEntryId: null,
        eventType: 'clock_out',
        requestedLocalDatetime: `${FORGOTTEN}T17:10:00`,
        reason: 'Esqueci de encerrar o expediente.',
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        createdAt: localToUtc(`${addDays(FORGOTTEN, 1)}T08:30:00`, TIMEZONE).occurredAtUtc,
      };
      await insertAdjustment(tx, request);
    }
    return count;
  });
  return { created };
}
