import { randomUUID } from 'node:crypto';
import {
  calendarSchema,
  companyDetailsSchema,
  initialPasswordSchema,
  setupSchema,
  staffSchema,
  type NewAbsence,
  type NewPerson,
  type ProfileInput,
  type Role,
  type ScheduleInput,
} from '@meuponto/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFirstHr, setAccess, setTimeTracking } from '../src/admin/operations.js';
import { startApi, type TestApi } from './support.js';

let api: TestApi;
type Session = Awaited<ReturnType<TestApi['session']>>;
beforeAll(async () => void (api = await startApi()));
afterAll(() => api.close());

const get = (s: Session, path: string) =>
  api.http().get(`/management/hr/${path}`).set('Authorization', s.bearer);
const post = (s: Session, path: string, body: object = {}) =>
  api.http().post(`/management/hr/${path}`).set('Authorization', s.bearer).send(body);

async function person(roles: Role[] = []): Promise<Session> {
  const s = await api.session();
  await setAccess(api.db, s.id, { roles }, { by: 'cli' });
  return s;
}
const staffOf = async (hr: Session, id: string) =>
  staffSchema.parse((await get(hr, 'staff').expect(200)).body).people.find((p) => p.id === id)!;
const byUsername = async (hr: Session, username: string) =>
  staffSchema
    .parse((await get(hr, 'staff').expect(200)).body)
    .people.find((p) => p.username === username);

const SCHEDULE: ScheduleInput = {
  effectiveFrom: '2026-01-05',
  workDays: [1, 2, 3, 4, 5],
  expectedStart: '08:00',
  expectedBreakStart: '12:00',
  expectedBreakEnd: '13:00',
  expectedEnd: '17:00',
};
const unique = () => randomUUID().slice(0, 8);
const newPerson = (extra: Partial<NewPerson> = {}): NewPerson => ({
  name: 'Pessoa Nova',
  username: `nova.${unique()}`,
  registration: `N${unique()}`,
  jobTitle: 'Analista',
  department: 'Tecnologia',
  admissionDate: '2026-01-05',
  trackingStartDate: '2026-01-05',
  tracksTime: true,
  roles: [],
  managerId: null,
  schedule: SCHEDULE,
  ...extra,
});
const PROFILE: ProfileInput = {
  name: 'Nome Completo',
  registration: '',
  jobTitle: 'Gerente',
  department: 'Loja',
  admissionDate: '2025-02-03',
  trackingStartDate: '2026-10-16',
};
const profile = (extra: Partial<ProfileInput> = {}) => ({
  ...PROFILE,
  registration: `P${unique()}`,
  ...extra,
});
const auditText = async () =>
  (
    await api.db.query<{ text: string }>(
      "select coalesce(detail::text, '') as text from audit_logs",
    )
  )
    .map((l) => l.text)
    .join('\n');

it('só o RH chega ao cadastro, e perder o papel vale na hora', async () => {
  const [collaborator, manager, hr] = [
    await person(),
    await person(['manager']),
    await person(['hr']),
  ];
  await api.http().get('/management/hr/setup').expect(401);
  const target = `staff/${collaborator.id}`;
  for (const s of [collaborator, manager]) {
    for (const path of ['setup', 'company', 'calendar?year=2027'])
      expect((await get(s, path)).body.code, path).toBe('FORBIDDEN');
    for (const path of ['calendar', 'calendar/remove', 'calendar/national'])
      expect((await post(s, path)).body.code, path).toBe('FORBIDDEN');
    for (const path of ['company', 'staff', `${target}/profile`, `${target}/schedule`])
      expect((await post(s, path)).body.code, path).toBe('FORBIDDEN');
    for (const path of [`${target}/password`, `${target}/status`])
      expect((await post(s, path, { status: 'inactive' })).body.code, path).toBe('FORBIDDEN');
  }
  await get(hr, 'company').expect(200);
  await setAccess(api.db, hr.id, { roles: [] }, { by: 'cli' });
  await get(hr, 'company').expect(403);
  await post(hr, 'staff', newPerson()).expect(403);
});

describe('primeira configuração', () => {
  it('a primeira pessoa do RH cadastra a empresa, a si mesma e a equipe', async () => {
    const own = await startApi();
    try {
      await createFirstHr(
        own.db,
        { name: 'Primeira RH', username: 'primeira.rh' },
        'inicial-123',
        '2026-12-28',
      );
      await expect(
        createFirstHr(own.db, { name: 'Outra', username: 'outra.rh' }, 'inicial-123', '2026-12-28'),
      ).rejects.toThrow('já é do RH');
      const device = { id: randomUUID(), name: 'PC', platform: 'win32', appVersion: '1' };
      const { body } = await own
        .http()
        .post('/auth/password')
        .send({
          username: 'primeira.rh',
          password: 'inicial-123',
          newPassword: 'definitiva-1',
          device,
        })
        .expect(200);
      const call = (method: 'get' | 'post', path: string, data?: object) =>
        own
          .http()
          [method](`/management/hr/${path}`)
          .set('Authorization', `Bearer ${body.accessToken}`)
          .send(data);
      const setup = async () => setupSchema.parse((await call('get', 'setup').expect(200)).body);

      expect(await setup()).toEqual({
        company: false,
        ownProfile: false,
        ownSchedule: false,
        holidays: false,
        people: false,
      });
      expect((await call('get', 'company')).body).toMatchObject({ configured: false });
      await call('post', 'company', {
        name: 'Empresa Exemplo Ltda',
        document: '11222333000181',
        address: 'Rua do Exemplo, 100',
        closingDay: 15,
      }).expect(200);
      const id = body.user.id;
      await call('post', `staff/${id}/profile`, profile()).expect(200);
      await call('post', `staff/${id}/schedule`, SCHEDULE).expect(200);
      await call('post', 'staff', newPerson({ managerId: id })).expect(200);
      await call('post', 'calendar/national', { year: new Date().getFullYear() + 1 }).expect(200);
      expect(await setup()).toEqual({
        company: true,
        ownProfile: true,
        ownSchedule: true,
        holidays: true,
        people: true,
      });
      expect(companyDetailsSchema.parse((await call('get', 'company')).body)).toMatchObject({
        configured: true,
        signedCards: 0,
        company: { document: '11.222.333/0001-81' },
      });
    } finally {
      await own.close();
    }
  });

  it('empresa: CNPJ errado é recusado e a mudança fica com o nome de quem fez', async () => {
    const hr = await person(['hr']);
    const company = { name: 'Empresa Exemplo', address: 'Rua do Exemplo, 100', closingDay: 15 };
    const wrong = await post(hr, 'company', { ...company, document: '11.222.333/0001-82' });
    expect([wrong.status, wrong.body.message]).toEqual([400, 'CNPJ inválido.']);
    await post(hr, 'company', { ...company, document: '11.222.333/0001-81' }).expect(200);
    const [log] = await api.db.query<{ actor: string; actor_id: string }>(
      "select actor, actor_id from audit_logs where action = 'company.set' order by id desc limit 1",
    );
    expect(log).toEqual({ actor: 'Pessoa Teste', actor_id: hr.id });
  });
});

describe('pessoas', () => {
  it('a conta nasce completa, e a senha devolvida só serve para o primeiro acesso', async () => {
    const hr = await person(['hr']);
    const manager = await person(['manager']);
    const input = newPerson({ roles: ['manager'], managerId: manager.id });
    const created = initialPasswordSchema.parse((await post(hr, 'staff', input).expect(200)).body);
    expect(created.username).toBe(input.username);

    const login = await api.login(input.username, randomUUID(), created.password).expect(403);
    expect(login.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const entered = await api
      .http()
      .post('/auth/password')
      .send({
        ...created,
        newPassword: 'definitiva-1',
        device: { id: randomUUID(), name: 'PC', platform: 'win32', appVersion: '1' },
      })
      .expect(200);
    const pulled = await api
      .http()
      .get('/sync/pull')
      .set('Authorization', `Bearer ${entered.body.accessToken}`)
      .expect(200);
    expect(pulled.body.config).toMatchObject({
      roles: ['manager'],
      tracksTime: true,
      schedules: [
        { ...SCHEDULE, code: '01', timezone: 'America/Maceio', toleranceDailyMinutes: 10 },
      ],
    });
    expect(await byUsername(hr, input.username)).toMatchObject({
      registration: input.registration,
      managerId: manager.id,
      schedule: SCHEDULE,
      hasRecords: false,
      signedCards: 0,
    });
    expect(await auditText()).not.toContain(created.password);
  });

  it('usuário e matrícula não se repetem; quem saiu libera a matrícula', async () => {
    const hr = await person(['hr']);
    const first = newPerson({ name: 'Primeira Pessoa' });
    await post(hr, 'staff', first).expect(200);
    const sameUser = await post(hr, 'staff', newPerson({ username: first.username }));
    expect([sameUser.status, sameUser.body.message]).toEqual([
      400,
      `Já existe um colaborador com o usuário ${first.username}.`,
    ]);
    const again = newPerson({ registration: first.registration });
    const sameRegistration = await post(hr, 'staff', again);
    expect([sameRegistration.status, sameRegistration.body.message]).toEqual([
      400,
      `A matrícula ${first.registration} já é de Primeira Pessoa.`,
    ]);
    const { id } = (await byUsername(hr, first.username))!;
    await post(hr, `staff/${id}/status`, { status: 'inactive' }).expect(200);
    await post(hr, 'staff', again).expect(200);
  });

  it('se uma parte falha, nada fica pela metade', async () => {
    const hr = await person(['hr']);
    const notManager = await person();
    for (const managerId of [randomUUID(), notManager.id]) {
      const input = newPerson({ managerId });
      expect((await post(hr, 'staff', input)).status).toBeGreaterThanOrEqual(400);
      expect(await byUsername(hr, input.username)).toBeUndefined();
    }
  });

  it('quem só gerencia não recebe jornada, nem depois', async () => {
    const hr = await person(['hr']);
    const input = newPerson({ tracksTime: false, roles: ['manager'] });
    await post(hr, 'staff', input).expect(200);
    const created = (await byUsername(hr, input.username))!;
    expect(created).toMatchObject({ tracksTime: false, schedule: null });
    const refused = await post(hr, `staff/${created.id}/schedule`, SCHEDULE);
    expect(refused.body.message).toContain('não bate ponto');
  });

  it('perfil muda sempre; o começo do controle, só sem registros', async () => {
    const hr = await person(['hr']);
    const s = await person();
    await post(hr, `staff/${s.id}/profile`, profile({ trackingStartDate: '2026-11-01' })).expect(
      200,
    );
    expect((await s.pull()).config.user).toMatchObject({
      name: 'Nome Completo',
      trackingStartDate: '2026-11-01',
    });
    await s.push(s.entry('clock_in', '2026-11-10T08:00'));
    await post(hr, `staff/${s.id}/profile`, profile({ trackingStartDate: '2026-11-01' })).expect(
      200,
    );
    const refused = await post(hr, `staff/${s.id}/profile`, profile());
    expect([refused.status, refused.body.message]).toEqual([
      409,
      expect.stringContaining('não muda mais'),
    ]);
    expect(await staffOf(hr, s.id)).toMatchObject({ hasRecords: true });
    await post(hr, `staff/${randomUUID()}/profile`, profile()).expect(404);
  });

  it('senha nova derruba a sessão, e desativar fecha a porta', async () => {
    const hr = await person(['hr']);
    const s = await person();
    const { password } = (await post(hr, `staff/${s.id}/password`).expect(200)).body;
    await api.http().get('/sync/pull').set('Authorization', s.bearer).expect(401);
    const login = await api.login(s.username, s.deviceId, password).expect(403);
    expect(login.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(await auditText()).not.toContain(password);

    await post(hr, `staff/${s.id}/status`, { status: 'inactive' }).expect(200);
    expect((await api.login(s.username, s.deviceId, password).expect(403)).body.code).toBe(
      'USER_INACTIVE',
    );
    await post(hr, `staff/${s.id}/status`, { status: 'active' }).expect(200);
    expect(await api.auditOf(s.id)).toEqual(
      expect.arrayContaining(['user.reset_password', 'user.inactive', 'user.active']),
    );
  });
});

it('jornada nova herda fuso e tolerância, e o código identifica o horário', async () => {
  const hr = await person(['hr']);
  const s = await person();
  await api.db.query(
    "update work_schedules set timezone = 'America/Manaus', tolerance_daily_minutes = 7 where user_id = $1",
    [s.id],
  );
  const change = (schedule: ScheduleInput) =>
    post(hr, `staff/${s.id}/schedule`, schedule).expect(200);
  await change({
    ...SCHEDULE,
    effectiveFrom: '2026-06-01',
    expectedEnd: '18:00',
    workDays: [5, 1],
  });
  await change({ ...SCHEDULE, effectiveFrom: '2026-08-01' });
  await change({ ...SCHEDULE, effectiveFrom: '2099-01-01', expectedStart: '07:00' });
  const { schedules } = (await s.pull()).config;
  expect(schedules.map((x) => [x.code, x.effectiveFrom])).toEqual([
    ['01', '2026-01-01'],
    ['02', '2026-06-01'],
    ['01', '2026-08-01'],
    ['03', '2099-01-01'],
  ]);
  expect(schedules[1]).toMatchObject({
    workDays: [1, 5],
    timezone: 'America/Manaus',
    toleranceDailyMinutes: 7,
  });
  expect((await staffOf(hr, s.id)).schedule).toMatchObject({ effectiveFrom: '2026-08-01' });

  // Só com jornadas futuras, aparece a que começa antes.
  await api.db.query('delete from work_schedules where user_id = $1', [s.id]);
  await change({ ...SCHEDULE, effectiveFrom: '2099-06-01' });
  await change({ ...SCHEDULE, effectiveFrom: '2099-01-01' });
  expect((await staffOf(hr, s.id)).schedule!.effectiveFrom).toBe('2099-01-01');

  const wrong = await post(hr, `staff/${s.id}/schedule`, { ...SCHEDULE, expectedEnd: '07:00' });
  expect([wrong.status, wrong.body.message]).toEqual([400, expect.stringContaining('em ordem')]);
});

it('o RH completa o próprio cadastro só até o primeiro registro; senha e situação, nunca', async () => {
  const hr = await person(['hr']);
  await post(hr, `staff/${hr.id}/profile`, profile()).expect(200);
  await post(hr, `staff/${hr.id}/schedule`, SCHEDULE).expect(200);
  const own = async (path: string, body: object) =>
    (await post(hr, `staff/${hr.id}/${path}`, body)).body.code;
  expect(await own('password', {})).toBe('OWN_RECORD');
  expect(await own('status', { status: 'inactive' })).toBe('OWN_RECORD');
  expect(await own('access', { roles: [], managerId: null })).toBe('OWN_RECORD');

  await hr.push(hr.entry('clock_in', '2026-11-10T08:00'));
  expect(await own('profile', profile())).toBe('OWN_RECORD');
  expect(await own('schedule', SCHEDULE)).toBe('OWN_RECORD');
  await get(hr, 'setup').expect(200);
});

it('para quem não bate ponto, a jornada não fica pendente', async () => {
  const hr = await person(['hr']);
  await setTimeTracking(api.db, hr.username, null);
  await api.db.query('delete from work_schedules where user_id = $1', [hr.id]);
  expect((await get(hr, 'setup')).body).toMatchObject({ ownSchedule: true });
});

describe('calendário', () => {
  const calendar = async (hr: Session, year: number) =>
    calendarSchema.parse((await get(hr, `calendar?year=${year}`).expect(200)).body).items;
  const vacation = (userId: string, extra: Partial<NewAbsence> = {}): NewAbsence => ({
    ...{ userId, from: '2031-12-20', to: '2032-01-08', kind: 'leave', label: 'Férias', minutes: null },
    ...extra,
  });

  it('férias aparecem inteiras nos dois anos, chegam à pessoa e saem de uma vez', async () => {
    const hr = await person(['hr']);
    const target = await person();
    await post(hr, 'calendar', vacation(target.id)).expect(200);
    for (const year of [2031, 2032])
      expect((await calendar(hr, year)).filter((i) => i.userId === target.id)).toEqual([
        { ...vacation(target.id), name: 'Pessoa Teste', self: false },
      ]);
    const pull = () => api.http().get('/sync/pull').set('Authorization', target.bearer).expect(200);
    const mine = async () =>
      (await pull()).body.config.exceptions.filter((e: { label: string }) => e.label === 'Férias');
    expect(await mine()).toHaveLength(20);

    const overlap = await post(
      hr,
      'calendar',
      vacation(target.id, { from: '2032-01-08', to: '2032-01-12', label: 'Atestado médico' }),
    );
    expect(overlap.status).toBe(409);
    expect(overlap.body.message).toContain('08/01/2032 já está como "Férias"');
    expect(await mine()).toHaveLength(20);

    const days = { userId: target.id, from: '2031-12-20', to: '2032-01-08' };
    await post(hr, 'calendar/remove', days).expect(200);
    expect(await mine()).toEqual([]);
    await post(hr, 'calendar/remove', days).expect(404);
    const logs = await api.db.query<{ action: string; actor_id: string }>(
      "select action, actor_id from audit_logs where user_id = $1 and action like 'exception.%' order by id",
      [target.id],
    );
    expect(logs).toEqual([
      { action: 'exception.add', actor_id: hr.id },
      { action: 'exception.remove', actor_id: hr.id },
    ]);
  });

  it('abono de horas e folga compensada chegam à parte, sem esconder o feriado', async () => {
    const hr = await person(['hr']);
    const target = await person();
    const day = { from: '2034-04-21', to: '2034-04-21', minutes: null };
    await post(hr, 'calendar', {
      ...day,
      userId: null,
      kind: 'holiday',
      label: 'Tiradentes',
    }).expect(200);
    const partial = {
      ...day,
      userId: target.id,
      kind: 'partial' as const,
      label: 'Atestado médico',
      minutes: 240,
    };
    await post(hr, 'calendar', partial).expect(200);
    await post(hr, 'calendar', {
      ...day,
      from: '2034-04-24',
      to: '2034-04-24',
      userId: null,
      kind: 'compensation',
      label: 'Folga compensada',
    }).expect(200);

    const { config } = (
      await api.http().get('/sync/pull').set('Authorization', target.bearer).expect(200)
    ).body;
    const of2034 = (list: { date: string }[]) => list.filter((e) => e.date.startsWith('2034'));
    expect(of2034(config.exceptions)).toMatchObject([{ kind: 'holiday' }]);
    expect(of2034(config.allowances)).toMatchObject([
      { kind: 'partial', minutes: 240 },
      { kind: 'compensation', minutes: null },
    ]);
    expect((await calendar(hr, 2034)).find((i) => i.kind === 'partial')?.minutes).toBe(240);
    const status = async (extra: object) =>
      (await post(hr, 'calendar', { ...partial, from: '2034-05-02', to: '2034-05-02', ...extra }))
        .status;
    expect(await status({ minutes: null })).toBe(400);
    expect(await status({ userId: null })).toBe(400);
    expect(await status({ to: '2034-05-03' })).toBe(400);
  });

  it('feriados nacionais completam o ano sem trocar o que já existe', async () => {
    const hr = await person(['hr']);
    const own = { userId: null, from: '2033-04-21', to: '2033-04-21' };
    await post(hr, 'calendar', { ...own, kind: 'day_off', label: 'Folga da empresa' }).expect(200);
    for (let i = 0; i < 2; i++) await post(hr, 'calendar/national', { year: 2033 }).expect(200);
    const items = await calendar(hr, 2033);
    expect(items).toHaveLength(10);
    expect(items.find((i) => i.from === '2033-04-21')).toMatchObject({ label: 'Folga da empresa' });
    expect(items[0]).toMatchObject({ from: '2033-01-01', kind: 'holiday', userId: null });
  });

  it('recusa o que não faz sentido, e o próprio afastamento', async () => {
    const hr = await person(['hr']);
    const target = await person();
    const status = async (absence: NewAbsence) => (await post(hr, 'calendar', absence)).status;
    expect(await status(vacation(target.id, { to: '2031-12-19' }))).toBe(400);
    expect(await status(vacation(target.id, { to: '2033-12-20' }))).toBe(400);
    expect(await status(vacation(target.id, { kind: 'holiday' }))).toBe(400);
    expect(await status(vacation(target.id, { userId: null }))).toBe(400);
    expect(await status(vacation(randomUUID()))).toBe(404);
    expect((await post(hr, 'calendar', vacation(hr.id))).body.code).toBe('OWN_RECORD');
    expect((await post(hr, 'calendar/remove', vacation(hr.id))).body.code).toBe('OWN_RECORD');
    await setTimeTracking(api.db, (await usernameOf(target.id))!, null);
    expect(await status(vacation(target.id))).toBe(409);
  });
});

const usernameOf = async (id: string) =>
  (await api.db.query<{ username: string }>('select username from users where id = $1', [id]))[0]
    ?.username;

it('as atualizações vão para onde estão publicadas, e só os arquivos do aplicativo', async () => {
  for (const file of [
    'latest.yml',
    'Meu-Ponto-Setup-0.2.0.exe',
    'Meu-Ponto-Setup-0.2.0.exe.blockmap',
  ])
    expect((await api.http().get(`/updates/${file}`).expect(302)).headers.location).toBe(
      `https://versoes.exemplo.com/ultima/${file}`,
    );
  for (const file of ['outro.exe', '..%2f..%2fsegredo', 'latest.yml%0d%0aX: y'])
    await api.http().get(`/updates/${file}`).expect(404);
});
