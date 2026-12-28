import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { managementInputs } from '../electron/core/management';
import { ANA, Harness } from './helpers';

const PENDING = { body: { team: 2, hr: null } };
const REFUSED = {
  status: 403,
  body: { code: 'FORBIDDEN', message: 'Você não tem acesso a esta área.' },
};

let h: Harness;
beforeEach(async () => {
  h = new Harness();
  h.server.configs[ANA]!.roles = ['manager'];
  h.open();
  await h.login();
});

describe('papéis', () => {
  it('chegam na sincronização, valem sem internet e somem quando retirados', async () => {
    expect(h.core.session.view()?.roles).toEqual(['manager']);
    h.offline();
    h.reopen();
    expect(h.core.session.view()?.roles).toEqual(['manager']);
    h.backOnline();
    h.server.configs[ANA]!.roles = [];
    await h.core.sync.request();
    expect(h.core.session.view()?.roles).toEqual([]);
  });
});

describe('visões de gestor e RH', () => {
  it('consultam o servidor com a sessão, renovando o acesso vencido', async () => {
    h.server.management['GET pending'] = PENDING;
    expect(await h.core.management.pending()).toEqual(PENDING.body);
    h.server.expireAccessTokens();
    expect(await h.core.management.pending()).toEqual(PENDING.body);
    expect(h.server.requests.at(-1)!.authorization).toMatch(/^Bearer a-/);
  });

  it('enviam a decisão no corpo, sem dados pessoais no endereço', async () => {
    const id = randomUUID();
    h.server.management[`POST team/adjustments/${id}/decision`] = { body: { ok: true } };
    const input = managementInputs.decide.parse({
      scope: 'team',
      id,
      answer: { decision: 'rejected', note: 'O horário não confere.' },
    });
    expect(await h.core.management.decide(input)).toBeNull();
    const sent = h.server.requests.find((r) => r.url.includes('/management/'))!;
    expect(sent.url).toBe(`https://api.exemplo.com/management/team/adjustments/${id}/decision`);
    expect(sent.body).toEqual({ decision: 'rejected', note: 'O horário não confere.' });
  });

  it('não deixam nada gravado no computador', async () => {
    h.server.management['GET hr/staff'] = {
      body: {
        people: [
          {
            id: randomUUID(),
            name: 'Zuleica Sigilosa',
            registration: '9',
            jobTitle: '',
            department: '',
            username: 'zuleica',
            status: 'active',
            roles: [],
            managerId: null,
            tracksTime: true,
            admissionDate: '2026-01-05',
            trackingStartDate: '2026-01-05',
            schedule: null,
            hasRecords: false,
            signedCards: 0,
            lastSyncAt: null,
            self: false,
          },
        ],
      },
    };
    expect((await h.core.management.staff()).people[0]!.name).toBe('Zuleica Sigilosa');
    h.close();
    expect(readFileSync(h.dbPath).includes('Zuleica')).toBe(false);
    h.open();
  });

  it('explicam cada falha, e marcar o ponto continua funcionando', async () => {
    h.server.online = false;
    await expect(h.core.management.pending()).rejects.toMatchObject({ code: 'OFFLINE' });
    h.core.journey.punch('clock_in');
    await h.idle();
    h.server.online = true;

    h.server.management['GET pending'] = {
      status: 409,
      body: { code: 'NOT_POSSIBLE', message: 'Esta solicitação já foi decidida.' },
    };
    await expect(h.core.management.pending()).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'Esta solicitação já foi decidida.',
    });

    h.server.expireAccessTokens();
    h.server.refuseRefresh = true;
    await expect(h.core.management.pending()).rejects.toMatchObject({ code: 'REAUTH' });
    expect(h.core.session.view()).toMatchObject({ needsReauth: true });

    h.core.session.logout();
    await expect(h.core.management.pending()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('papel retirado: recusa e atualiza o menu na hora', async () => {
    h.server.management['GET team/overview'] = REFUSED;
    h.server.configs[ANA]!.roles = [];
    await expect(h.core.management.overview({ scope: 'team' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await h.core.sync.request();
    expect(h.core.session.view()?.roles).toEqual([]);
  });

  it('quem sai durante a espera não recebe a resposta', async () => {
    h.server.management['GET pending'] = PENDING;
    const waiting = h.core.management.pending();
    h.core.session.logout();
    await expect(waiting).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});

describe('cadastro pelo RH', () => {
  const SCHEDULE = {
    effectiveFrom: '2026-12-16',
    workDays: [1, 2, 3, 4, 5],
    expectedStart: '08:00',
    expectedBreakStart: '12:00',
    expectedBreakEnd: '13:00',
    expectedEnd: '17:00',
  };

  it('mudar a própria jornada chega a este computador sem esperar a próxima sincronização', async () => {
    h.server.management[`POST hr/staff/${ANA}/schedule`] = { body: { ok: true } };
    const config = h.server.configs[ANA]!;
    config.schedules = [{ ...config.schedules[0]!, expectedStart: '09:00' }];
    await h.core.management.setSchedule({ userId: ANA, schedule: SCHEDULE });
    await h.idle();
    expect(h.core.store.getConfig(ANA)!.schedules[0]!.expectedStart).toBe('09:00');
  });

  it('a senha inicial volta para a tela e não fica no computador', async () => {
    const password = 'k7mpx-3wqrt';
    h.server.management[`POST hr/staff/${ANA}/password`] = { body: { username: 'ana', password } };
    expect(await h.core.management.resetPassword({ userId: ANA })).toEqual({
      username: 'ana',
      password,
    });
    h.close();
    expect(readFileSync(h.dbPath).includes(password)).toBe(false);
    h.open();
  });

  it('horários fora de ordem e CNPJ errado nem saem do aplicativo', () => {
    const schedule = { ...SCHEDULE, expectedEnd: '07:00' };
    expect(managementInputs.setSchedule.safeParse({ userId: ANA, schedule }).success).toBe(false);
    const company = { name: 'Empresa', address: 'Rua, 100', closingDay: 15 };
    const parse = (document: string) =>
      managementInputs.saveCompany.safeParse({ ...company, document });
    expect(parse('11.222.333/0001-82').success).toBe(false);
    expect(parse('11222333000181').data?.document).toBe('11.222.333/0001-81');
  });
});

it('a entrada das telas é conferida antes de virar endereço', () => {
  const { card, decide, cards } = managementInputs;
  expect(card.safeParse({ scope: 'team', userId: '../hr/staff' }).success).toBe(false);
  expect(cards.safeParse({ scope: 'all', reference: '2026-11' }).success).toBe(false);
  expect(cards.safeParse({ scope: 'team', reference: '2026-11&x=1' }).success).toBe(false);
  expect(
    decide.safeParse({ scope: 'team', id: randomUUID(), answer: { decision: 'rejected' } }).success,
  ).toBe(false);
});
