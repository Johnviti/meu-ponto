import { randomUUID } from 'node:crypto';
import {
  cardsSchema,
  managedAdjustmentsSchema,
  overviewSchema,
  personCardSchema,
  staffSchema,
  suspiciousEntriesSchema,
  type Role,
} from '@meuponto/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setAccess, setTimeTracking, setUserStatus } from '../src/admin/operations.js';
import {
  DEMO_USERNAME,
  DEMO_MANAGER_USERNAME,
  DEMO_PASSWORD,
  seedDemo,
} from '../src/admin/seed.js';
import { startApi, type TestApi } from './support.js';

let api: TestApi;
type Session = Awaited<ReturnType<TestApi['session']>>;
beforeAll(async () => void (api = await startApi()));
afterAll(() => api.close());

const CLI = { by: 'cli' };
const get = (s: Session, path: string) =>
  api.http().get(`/management/${path}`).set('Authorization', s.bearer);
const post = (s: Session, path: string, body: object) =>
  api.http().post(`/management/${path}`).set('Authorization', s.bearer).send(body);

async function person(roles: Role[] = [], managerId: string | null = null): Promise<Session> {
  const s = await api.session();
  await setAccess(api.db, s.id, { roles, managerId }, CLI);
  return s;
}

/** Gestor com uma pessoa na equipe, alguém de fora e o RH. */
async function company() {
  const manager = await person(['manager']);
  const member = await person([], manager.id);
  const outsider = await person();
  const hr = await person(['hr']);
  return { manager, member, outsider, hr };
}

/** Marcação das 09:00 com pedido para 08:00. */
async function correction(s: Session, date = '2026-11-10') {
  const entry = s.entry('clock_in', `${date}T09:00`);
  const request = s.adjustment({
    kind: 'correction',
    workDate: date,
    timeEntryId: entry.payload.id,
    requestedLocalDatetime: `${date}T08:00:00`,
  });
  await s.push(entry, request);
  return request.payload.id;
}

describe('acesso por papel', () => {
  it('sem token, sem papel ou com o papel errado, nada responde', async () => {
    const { manager, member, hr } = await company();
    await api.http().get('/management/team/overview').expect(401);
    for (const path of [
      'team/overview',
      'team/adjustments?list=pending',
      'team/cards?reference=2026-11',
      `team/people/${member.id}/card`,
      'hr/overview',
      'hr/staff',
      'hr/suspicious?reference=2026-11',
    ])
      expect((await get(member, path)).body.code, path).toBe('FORBIDDEN');
    expect((await get(manager, 'hr/overview')).status).toBe(403);
    expect((await get(manager, 'hr/staff')).status).toBe(403);
    expect((await get(hr, 'team/overview')).status).toBe(403);
    expect((await get(hr, 'outra/overview')).status).toBe(404);
    expect((await post(manager, `hr/staff/${member.id}/access`, {})).status).toBe(403);
    expect((await post(manager, `hr/entries/${randomUUID()}/void`, {})).status).toBe(403);
  });

  it('o aplicativo recebe os papéis no pull, e tirar o papel vale na hora', async () => {
    const { manager, member } = await company();
    expect((await manager.pull()).config.roles).toEqual(['manager']);
    expect((await member.pull()).config.roles).toEqual([]);
    await get(manager, 'team/overview').expect(200);
    await setAccess(api.db, member.id, { managerId: null }, CLI);
    await setAccess(api.db, manager.id, { roles: [] }, CLI);
    await get(manager, 'team/overview').expect(403);
  });

  it('a mesma pessoa pode ser gestora e RH, com alcance diferente em cada visão', async () => {
    const both = await person(['manager', 'hr']);
    const member = await person([], both.id);
    const team = overviewSchema.parse((await get(both, 'team/overview').expect(200)).body);
    expect(team.people.map((p) => p.id)).toEqual([member.id]);
    const all = overviewSchema.parse((await get(both, 'hr/overview').expect(200)).body);
    expect(all.people.length).toBeGreaterThan(1);
    expect(all.people.find((p) => p.id === both.id)!.self).toBe(true);
    expect(all.people.find((p) => p.id === member.id)!.managerName).toBe('Pessoa Teste');
  });
});

describe('alcance do gestor', () => {
  it('alcança quem responde aos gestores abaixo dele, sem subir nem fechar ciclo', async () => {
    const top = await person(['manager']);
    const middle = await person(['manager'], top.id);
    const bottom = await person([], middle.id);
    const request = await correction(bottom);
    const team = async (s: Session) =>
      overviewSchema
        .parse((await get(s, 'team/overview').expect(200)).body)
        .people.map((p) => p.id)
        .sort();
    expect(await team(top)).toEqual([middle.id, bottom.id].sort());
    expect(await team(middle)).toEqual([bottom.id]);
    expect((await get(top, 'pending').expect(200)).body.team).toBe(1);
    await get(top, `team/people/${bottom.id}/card`).expect(200);
    await get(middle, `team/people/${top.id}/card`).expect(404);
    await expect(setAccess(api.db, top.id, { managerId: middle.id }, CLI)).rejects.toThrow(
      /é da equipe de/,
    );
    await post(top, `team/adjustments/${request}/decision`, { decision: 'approved' }).expect(200);
  });

  it('vê só a própria equipe em todas as consultas', async () => {
    const { manager, member, outsider } = await company();
    await correction(member);
    const other = await correction(outsider);

    const cards = cardsSchema.parse((await get(manager, 'team/cards?reference=2026-11')).body);
    expect(cards.people.map((p) => p.id)).toEqual([member.id]);
    const { items } = managedAdjustmentsSchema.parse(
      (await get(manager, 'team/adjustments?list=pending')).body,
    );
    expect(items.map((i) => i.person.id)).toEqual([member.id]);
    await get(manager, `team/people/${member.id}/card`).expect(200);
    await get(manager, `team/people/${outsider.id}/card`).expect(404);
    await get(manager, `team/people/${manager.id}/card`).expect(404);

    // Conhecer o id não basta; e a resposta é a mesma de um id que não existe.
    const refused = await post(manager, `team/adjustments/${other}/decision`, {
      decision: 'approved',
    });
    expect([refused.status, refused.body.code]).toEqual([404, 'NOT_FOUND']);
    const missing = await post(manager, `team/adjustments/${randomUUID()}/decision`, {
      decision: 'approved',
    });
    expect([missing.status, missing.body.code]).toEqual([404, 'NOT_FOUND']);
    expect((await outsider.pull()).adjustments[0]!.request.status).toBe('pending');
  });

  it('quem sai da equipe ou é desativado some para o gestor', async () => {
    const { manager, member } = await company();
    const id = await correction(member);
    await setUserStatus(api.db, member.username, 'inactive');
    const { items } = (await get(manager, 'team/adjustments?list=pending')).body;
    expect(items).toEqual([]);
    expect((await get(manager, 'pending')).body).toEqual({ team: 0, hr: null });
    await post(manager, `team/adjustments/${id}/decision`, { decision: 'approved' }).expect(404);
  });
});

describe('decisão de solicitações', () => {
  it('aprovar muda o cartão, chega ao colaborador com o nome de quem decidiu e fica na auditoria', async () => {
    const { manager, member } = await company();
    const id = await correction(member);
    const [item] = managedAdjustmentsSchema.parse(
      (await get(manager, 'team/adjustments?list=pending')).body,
    ).items;
    expect(item).toMatchObject({
      request: { id, requestedLocalDatetime: '2026-11-10T08:00:00' },
      target: { localDatetime: '2026-11-10T09:00:00' },
      canDecide: true,
    });
    expect(item!.day).toEqual([item!.target]);
    expect((await get(manager, 'pending')).body).toEqual({ team: 1, hr: null });

    await post(manager, `team/adjustments/${id}/decision`, { decision: 'approved' }).expect(200);
    const pulled = await member.pull();
    expect(pulled.adjustments[0]!.request).toMatchObject({
      status: 'approved',
      reviewedBy: 'Pessoa Teste',
    });
    expect(pulled.entries.map((e) => e.entry.localDatetime.slice(11, 16)).sort()).toEqual([
      '08:00',
      '09:00',
    ]);
    const [log] = await api.db.query<{ actor_id: string }>(
      "select actor_id from audit_logs where entity_id = $1 and action = 'adjustment.approved'",
      [id],
    );
    expect(log!.actor_id).toBe(manager.id);

    const again = await post(manager, `team/adjustments/${id}/decision`, { decision: 'approved' });
    expect([again.status, again.body]).toEqual([
      409,
      { code: 'NOT_POSSIBLE', message: 'Esta solicitação já foi decidida.' },
    ]);
    const decided = (await get(manager, 'team/adjustments?list=decided')).body;
    expect(decided.items[0]).toMatchObject({ request: { id }, canDecide: false });
  });

  it('recusar exige explicação, que o colaborador recebe', async () => {
    const { manager, member } = await company();
    const id = await correction(member);
    const silent = await post(manager, `team/adjustments/${id}/decision`, { decision: 'rejected' });
    expect(silent.status).toBe(400);
    expect(silent.body.message).toMatch(/motivo da recusa/);
    await post(manager, `team/adjustments/${id}/decision`, {
      decision: 'rejected',
      note: 'O horário não confere com o acesso.',
    }).expect(200);
    const { request } = (await member.pull()).adjustments[0]!;
    expect(request).toMatchObject({
      status: 'rejected',
      reviewNote: 'O horário não confere com o acesso.',
    });
  });

  it('ao aprovar uma justificativa, o gestor diz se abona ou desconta', async () => {
    const { manager, member } = await company();
    const justify = async (date: string) => {
      const request = member.adjustment({ kind: 'justification', workDate: date });
      await member.push(request);
      return request.payload.id;
    };
    const [excused, debit] = [await justify('2026-11-10'), await justify('2026-11-11')];
    const decide = (id: string, answer: object) =>
      post(manager, `team/adjustments/${id}/decision`, answer).expect(200);
    await decide(excused, { decision: 'approved', excused: true });
    await decide(debit, { decision: 'approved', excused: false });
    const found = (await member.pull()).adjustments.map((a) => [a.request.id, a.request.excused]);
    expect(Object.fromEntries(found)).toEqual({ [excused]: true, [debit]: false });
  });

  it('só o RH decide o próprio pedido, e o nome dele fica registrado', async () => {
    const hr = await person(['hr', 'manager']);
    const id = await correction(hr);
    const { items } = (await get(hr, 'hr/adjustments?list=pending')).body;
    expect(items.find((i: { request: { id: string } }) => i.request.id === id).canDecide).toBe(
      true,
    );
    // Na visão de gestor o próprio pedido continua fora de alcance.
    const refused = await post(hr, `team/adjustments/${id}/decision`, { decision: 'approved' });
    expect([refused.status, refused.body.code]).toEqual([403, 'OWN_RECORD']);
    expect((await hr.pull()).adjustments[0]!.request.status).toBe('pending');
    await post(hr, `hr/adjustments/${id}/decision`, { decision: 'approved' }).expect(200);
    expect((await hr.pull()).adjustments[0]!.request).toMatchObject({
      status: 'approved',
      reviewedBy: 'Pessoa Teste',
    });
  });

  it('gestor e RH ao mesmo tempo: só a primeira decisão vale', async () => {
    const { manager, member, hr } = await company();
    const id = await correction(member);
    const answers = await Promise.all([
      post(manager, `team/adjustments/${id}/decision`, { decision: 'approved' }),
      post(hr, `hr/adjustments/${id}/decision`, { decision: 'approved' }),
    ]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await member.pull()).entries).toHaveLength(2);
  });
});

describe('RH', () => {
  it('acompanha os cartões e abre o de qualquer pessoa', async () => {
    const { member, hr } = await company();
    const statusOf = async () =>
      cardsSchema
        .parse((await get(hr, 'hr/cards?reference=2026-11').expect(200)).body)
        .people.find((p) => p.id === member.id)!;
    expect((await statusOf()).status).toBe('awaiting_signature');
    const signature = await member.signature('2026-11');
    await member.push(signature);
    expect(await statusOf()).toMatchObject({
      status: 'signed',
      signedAt: signature.payload.signedAtUtc,
    });
    const card = personCardSchema.parse(
      (await get(hr, `hr/people/${member.id}/card?reference=2026-11`).expect(200)).body,
    );
    expect(card).toMatchObject({
      status: 'signed',
      person: { id: member.id },
      signature: { id: signature.payload.id },
      firstReference: '2026-11',
    });
    expect(card.report.days).toHaveLength(31);
    for (const reference of ['2026-10', '2030-01', 'abc'])
      expect(
        (await get(hr, `hr/people/${member.id}/card?reference=${reference}`)).status,
        reference,
      ).toBe(reference === 'abc' ? 400 : 404);
    await member.push(member.entry('clock_in', '2026-11-10T08:00'));
    expect(await statusOf()).toMatchObject({ status: 'outdated', detail: 'dia 10/11/2026' });
  });

  it('anula com motivo uma marcação suspeita, de outra pessoa ou a própria', async () => {
    const { member, hr } = await company();
    const own = hr.entry('clock_in', '2026-11-10T08:00', { clockSuspect: true });
    await hr.push(own);
    const entry = member.entry('clock_in', '2026-11-10T08:00', { clockSuspect: true });
    await member.push(entry);
    const list = async () =>
      suspiciousEntriesSchema.parse((await get(hr, 'hr/suspicious?reference=2026-11')).body).items;
    const find = async (id: string) => (await list()).find((i) => i.id === id)!;
    expect(await find(entry.payload.id)).toMatchObject({ valid: true, canVoid: true });
    expect(await find(own.payload.id)).toMatchObject({ valid: true, canVoid: true });

    await post(hr, `hr/entries/${entry.payload.id}/void`, { reason: 'x' }).expect(400);
    await post(hr, `hr/entries/${own.payload.id}/void`, { reason: 'Era engano' }).expect(200);
    await post(hr, `hr/entries/${entry.payload.id}/void`, { reason: 'Era engano' }).expect(200);
    expect(await find(entry.payload.id)).toMatchObject({ valid: false, canVoid: false });
    await post(hr, `hr/entries/${entry.payload.id}/void`, { reason: 'Era engano' }).expect(409);
  });

  it('acerta direto o dia de outra pessoa ou o próprio, guardando o original', async () => {
    const { manager, member, outsider, hr } = await company();
    const inclusion = (eventType: string, requestedTime: string, workDate = '2026-11-10') => ({
      ...{ kind: 'inclusion', reason: 'Esqueceu de marcar' },
      ...{ workDate, eventType, requestedTime },
    });
    const adjust = (id: string, body: object) => post(hr, `hr/people/${id}/adjustments`, body);

    for (const s of [member, hr]) {
      const start = s.entry('clock_in', '2026-11-10T09:00');
      await s.push(start);
      await adjust(s.id, inclusion('clock_out', '17:00')).expect(200);
      await adjust(s.id, {
        ...{ kind: 'correction', timeEntryId: start.payload.id },
        ...{ requestedTime: '08:00', reason: 'Computador demorou a ligar' },
      }).expect(200);
      const { entries, adjustments } = await s.pull();
      expect(entries.map((e) => e.entry.localDatetime.slice(11, 16)).sort()).toEqual([
        '08:00',
        '09:00',
        '17:00',
      ]);
      expect(adjustments).toHaveLength(2);
      for (const { request } of adjustments)
        expect(request).toMatchObject({
          ...{ status: 'approved', reviewedBy: 'Pessoa Teste' },
          reviewNote: 'Ajuste lançado pelo RH.',
        });
      const logs = await api.db.query<{ actor_id: string }>(
        "select actor_id from audit_logs where user_id = $1 and action = 'adjustment.direct'",
        [s.id],
      );
      expect(logs.map((l) => l.actor_id)).toEqual([hr.id, hr.id]);
    }

    const message = async (r: ReturnType<typeof adjust>) => {
      const { status, body } = await r;
      return `${status} ${body.message}`;
    };
    expect(await message(adjust(member.id, inclusion('clock_in', '07:00')))).toMatch(/409 .*Já/);
    expect(await message(adjust(member.id, inclusion('clock_in', '08:00', '2030-01-02')))).toMatch(
      /409 .*futuro/,
    );
    // Não alcança a marcação de uma pessoa pelo cadastro de outra.
    const [mine] = (await member.pull()).entries;
    expect(
      await message(
        adjust(outsider.id, { kind: 'removal', timeEntryId: mine!.entry.id, reason: 'Trocado' }),
      ),
    ).toMatch(/409 Marcação não encontrada/);
    // O pedido em aberto é decidido, não atropelado.
    const waiting = await correction(outsider);
    const { request } = (await outsider.pull()).adjustments.find((a) => a.request.id === waiting)!;
    expect(
      await message(
        adjust(outsider.id, {
          ...{ kind: 'correction', timeEntryId: request.timeEntryId },
          ...{ requestedTime: '08:30', reason: 'Outro horário' },
        }),
      ),
    ).toMatch(/409 .*em aberto.*Solicitações/);

    const body = inclusion('break_start', '12:00');
    await post(manager, `hr/people/${member.id}/adjustments`, body).expect(403);
    await post(manager, `team/people/${member.id}/adjustments`, body).expect(404);
  });

  it('define papéis e gestor, sem deixar equipe órfã nem mexer no próprio acesso', async () => {
    const { manager, member, outsider, hr } = await company();
    const access = (id: string, roles: Role[], managerId: string | null) =>
      post(hr, `hr/staff/${id}/access`, { roles, managerId });

    await access(outsider.id, [], manager.id).expect(200);
    const staff = staffSchema.parse((await get(hr, 'hr/staff').expect(200)).body).people;
    expect(staff.find((p) => p.id === outsider.id)).toMatchObject({ managerId: manager.id });
    expect(JSON.stringify(staff)).not.toMatch(/password|scrypt/);

    const message = async (r: ReturnType<typeof access>) => {
      const { status, body } = await r;
      return `${status} ${body.message}`;
    };
    expect(await message(access(outsider.id, [], member.id))).toMatch(/409 .*papel de gestor/);
    expect(await message(access(manager.id, [], null))).toMatch(/409 .*gestor de 2 pessoa/);
    expect(await message(access(manager.id, ['manager'], manager.id))).toMatch(/409 .*si mesmo/);
    expect(await message(access(hr.id, ['hr', 'manager'], null))).toMatch(/403 .*próprio acesso/);

    await access(member.id, ['manager'], manager.id).expect(200);
    expect(await message(access(manager.id, ['manager'], member.id))).toMatch(
      /409 .*é da equipe de/,
    );
    const [log] = await api.db.query<{ actor_id: string; detail: { after: { roles: Role[] } } }>(
      "select * from audit_logs where user_id = $1 and action = 'user.access' order by id desc",
      [member.id],
    );
    expect(log).toMatchObject({ actor_id: hr.id, detail: { after: { roles: ['manager'] } } });
  });
});

it('a demonstração traz equipe, pedidos e cartões para as duas visões', async () => {
  // 22h em Maceió: as marcações de hoje já aconteceram.
  const config = { ...api.config, now: () => new Date('2026-12-29T01:00:00Z') };
  await seedDemo(api.db, config);
  const id = async (username: string) =>
    (await api.db.query<{ id: string }>('select id from users where username = $1', [username]))[0]!
      .id;
  const login = await api.login(DEMO_MANAGER_USERNAME, randomUUID(), DEMO_PASSWORD).expect(200);
  const manager = { bearer: `Bearer ${login.body.accessToken}` } as Session;
  const { items } = managedAdjustmentsSchema.parse(
    (await get(manager, 'team/adjustments?list=pending')).body,
  );
  expect(items.map((i) => i.request.kind).sort()).toEqual([
    'correction',
    'inclusion',
    'justification',
  ]);
  const cards = cardsSchema.parse((await get(manager, 'team/cards?reference=2026-11')).body);
  expect(new Set(cards.people.map((p) => p.status))).toEqual(
    new Set(['signed', 'awaiting_signature']),
  );
  const people = overviewSchema.parse((await get(manager, 'team/overview')).body).people;
  expect(people).toHaveLength(3);
  expect(people.find((p) => p.name.startsWith('Caio'))!.pendingAdjustments).toBe(1);
  expect(people.map((p) => p.id)).toContain(await id(DEMO_USERNAME));
});

it('gestor que não bate ponto decide pela equipe, mas não aparece nas listas de ponto', async () => {
  const { manager, member, hr } = await company();
  await setTimeTracking(api.db, manager.username, null);
  const pulled = await manager.pull();
  expect(pulled.config).toMatchObject({ tracksTime: false, roles: ['manager'] });
  expect((await member.pull()).config.tracksTime).toBe(true);

  const request = await correction(member);
  await post(manager, `team/adjustments/${request}/decision`, { decision: 'approved' }).expect(200);

  const ids = (list: { id: string }[]) => list.map((p) => p.id);
  const overview = overviewSchema.parse((await get(hr, 'hr/overview')).body);
  expect(ids(overview.people)).not.toContain(manager.id);
  const cards = cardsSchema.parse((await get(hr, 'hr/cards?reference=2026-11')).body);
  expect(ids(cards.people)).not.toContain(manager.id);
  expect((await get(hr, `hr/people/${manager.id}/card`)).status).toBe(404);
  const staff = staffSchema.parse((await get(hr, 'hr/staff')).body);
  expect(staff.people.find((p) => p.id === manager.id)).toMatchObject({ tracksTime: false });

  const [result] = await manager.push(manager.entry('clock_in', '2026-11-10T08:00'));
  expect(result).toMatchObject({ status: 'rejected', reason: 'Esta conta não bate ponto.' });
});

it('a visão geral mostra a situação de cada um agora', async () => {
  const { now } = api.config;
  try {
    const manager = await person(['manager']);
    const [working, lunch, finished, missing, away, night] = await Promise.all(
      Array.from({ length: 6 }, () => person([], manager.id)),
    );
    // Terça-feira, 14:30 em Maceió; o login acima usa o relógio de verdade.
    const at = (local: string) => (api.config.now = () => new Date(`${local}:00-03:00`));
    at('2026-12-15T14:30');
    const day = '2026-12-15';
    await working!.push(working!.entry('clock_in', `${day}T08:00`));
    await lunch!.push(
      lunch!.entry('clock_in', `${day}T08:00`),
      lunch!.entry('break_start', `${day}T13:50`),
    );
    await finished!.push(
      finished!.entry('clock_in', `${day}T07:00`),
      finished!.entry('clock_out', `${day}T11:00`),
    );
    await api.db.query(
      "insert into day_exceptions (id, user_id, date, kind, label) values ($1, $2, $3, 'leave', 'Férias')",
      [randomUUID(), away!.id, day],
    );
    const today = async () => {
      const { people } = overviewSchema.parse((await get(manager, 'team/overview')).body);
      return (s: Session) => people.find((p) => p.id === s.id)!.today;
    };
    const of = await today();
    expect(of(working!)).toMatchObject({ situation: 'working', late: false });
    expect(of(lunch!)).toMatchObject({ situation: 'on_break' });
    expect(of(lunch!).marks.map((m) => m.eventType)).toEqual(['clock_in', 'break_start']);
    expect(of(finished!)).toMatchObject({ situation: 'finished' });
    expect(of(missing!)).toMatchObject({
      situation: 'not_started',
      late: true,
      expectedStart: '08:00',
    });
    expect(of(away!)).toMatchObject({ situation: 'off', late: false, exception: 'Férias' });

    at('2026-12-16T00:40');
    await night!.push(night!.entry('clock_in', `${day}T19:00`));
    const later = await today();
    expect(later(night!)).toMatchObject({ date: day, situation: 'working' });
    // Antes do horário previsto ninguém está atrasado.
    expect(later(missing!)).toMatchObject({ situation: 'not_started', late: false });
  } finally {
    api.config.now = now;
  }
});
