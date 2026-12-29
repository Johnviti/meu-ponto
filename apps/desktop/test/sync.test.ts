import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ANA, BIA, entryOf, Harness, PASSWORD, payloads } from './helpers';
import { normalizeApiUrl } from '../electron/core/server-url';
import { settingsUpdateSchema } from '../electron/core/settings';

async function ready(local?: string) {
  const h = new Harness(local);
  h.open();
  await h.login();
  return h;
}

describe('sincronização', () => {
  it('trabalha offline o dia todo e envia depois, em ordem e sem duplicar', async () => {
    const h = await ready();
    h.offline();
    await h.workDay('2026-12-14');
    expect(h.core.sync.state()).toMatchObject({ online: false, pendingCount: 4 });
    await expect(h.core.sync.syncNow()).rejects.toMatchObject({ code: 'OFFLINE' });
    h.reopen();
    expect(h.core.sync.state().pendingCount).toBe(4);

    h.backOnline();
    await h.core.sync.syncNow();
    await h.core.sync.syncNow();
    expect(payloads.entries(h.server).map((e) => e.eventType)).toEqual([
      'clock_in',
      'break_start',
      'break_end',
      'clock_out',
    ]);
    expect(h.core.sync.state()).toMatchObject({
      online: true,
      pendingCount: 0,
      problemCount: 0,
      lastError: null,
    });
    expect(h.core.sync.items()).toEqual([]);
    expect(h.core.store.entries(ANA)).toHaveLength(4);
  });

  it('resposta perdida: reenvia o mesmo UUID e não duplica', async () => {
    const h = await ready();
    h.server.loseNextPush = true;
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(h.core.sync.items()).toMatchObject([
      { status: 'retry', attempts: 1, lastError: 'Sem conexão com o servidor.' },
    ]);
    expect(payloads.entries(h.server)).toHaveLength(1);
    await h.core.sync.syncNow();
    expect(payloads.entries(h.server)).toHaveLength(1);
    expect(h.core.store.entries(ANA)).toHaveLength(1);
    expect(h.core.sync.items()).toEqual([]);
  });

  it('item preso em "syncing" volta para a fila ao abrir', async () => {
    const h = await ready();
    h.offline();
    h.core.journey.punch('clock_in');
    h.core.store.db.exec("UPDATE sync_queue SET status = 'syncing'");
    expect(h.reopen().sync.items()).toMatchObject([{ status: 'pending' }]);
  });

  it('periódico respeita a espera; manual não', async () => {
    const h = await ready();
    h.server.online = false;
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(h.core.sync.state()).toMatchObject({ online: false, pendingCount: 1 });
    h.server.online = true;
    const before = h.server.requests.length;
    await h.core.sync.request(false);
    expect(h.server.requests).toHaveLength(before);
    h.clock.advance(31_000);
    await h.core.sync.request(false);
    expect(h.core.sync.state()).toMatchObject({ online: true, pendingCount: 0 });
  });

  it('pedidos durante uma execução viram só mais uma', async () => {
    const h = await ready();
    const before = h.server.requests.length;
    await Promise.all([h.core.sync.request(), h.core.sync.request(), h.core.sync.request()]);
    expect(h.server.requests.length - before).toBe(2);
  });

  it('401 renova o token uma vez, com voo único, e guarda o novo', async () => {
    const h = await ready();
    h.server.expireAccessTokens();
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(h.server.requests.filter((r) => r.url.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(payloads.entries(h.server)).toHaveLength(1);
    h.reopen();
    await h.core.sync.syncNow();
    expect(h.server.requests.filter((r) => r.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('refresh recusado: pede novo login, mas continua marcando; entrar de novo envia tudo', async () => {
    const h = await ready();
    h.server.expireAccessTokens();
    h.server.refuseRefresh = true;
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(h.core.session.view()).toMatchObject({ needsReauth: true });
    h.clock.goTo('2026-12-14T12:00');
    h.core.journey.punch('break_start');
    await expect(h.core.sync.syncNow()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    h.reopen();
    expect(h.core.session.view()).toMatchObject({ needsReauth: true });
    expect(h.core.sync.state().pendingCount).toBe(2);

    await h.login();
    expect(h.core.session.view()).toMatchObject({ needsReauth: false });
    expect(payloads.entries(h.server)).toHaveLength(2);
  });

  it('lote parcial: conflito e recusa ficam visíveis e não travam os demais', async () => {
    const h = await ready();
    h.offline();
    await h.workDay('2026-12-14');
    const [first, second] = h.core.sync.items();
    h.server.verdicts.set(first!.id, {
      status: 'conflict',
      reason: 'Já existe entrada neste dia.',
    });
    h.server.verdicts.set(second!.id, { status: 'rejected', reason: 'Dados inválidos.' });
    h.backOnline();
    await h.core.sync.syncNow();
    expect(h.core.sync.items()).toMatchObject([
      { id: first!.id, status: 'conflict', lastError: 'Já existe entrada neste dia.' },
      { id: second!.id, status: 'rejected', lastError: 'Dados inválidos.' },
    ]);
    expect(h.core.sync.state()).toMatchObject({ pendingCount: 0, problemCount: 2 });
    expect(payloads.entries(h.server)).toHaveLength(3);
    expect(h.core.store.entries(ANA)).toHaveLength(4);
  });

  it('conflito por repetição deixa de ser problema quando o RH anula a outra marcação', async () => {
    const h = await ready();
    h.offline();
    h.core.journey.punch('clock_in');
    const [mine] = h.core.store.entries(ANA);
    h.server.verdicts.set(mine!.id, { status: 'conflict', reason: 'Já existe entrada neste dia.' });
    h.backOnline();
    const other = entryOf(ANA, '2026-12-14T07:30');
    h.server.add({ kind: 'time_entry', payload: other });
    await h.core.sync.syncNow();
    expect(h.core.sync.state().problemCount).toBe(1);
    expect(h.core.history.period('2026-12').syncStatus[mine!.id]).toBe('conflict');

    const voiding = {
      ...other,
      id: randomUUID(),
      source: 'adjustment' as const,
      adjustsEntryId: other.id,
      isVoid: true,
    };
    h.server.add({ kind: 'time_entry', payload: voiding });
    await h.core.sync.syncNow();
    expect(h.core.sync.state().problemCount).toBe(0);
    expect(h.core.sync.items()).toEqual([]);
    expect(h.core.history.period('2026-12').syncStatus[mine!.id]).toBe('synced');
  });

  it('servidor recusa o lote inteiro: envia um a um', async () => {
    const h = await ready();
    h.offline();
    await h.workDay('2026-12-14');
    h.backOnline();
    h.server.maxOperations = 1;
    await h.core.sync.syncNow();
    expect(payloads.entries(h.server)).toHaveLength(4);
    expect(h.core.sync.state().pendingCount).toBe(0);
  });

  it('baixa em páginas o histórico de outro computador antes de concluir o login', async () => {
    const h = new Harness();
    for (let day = 1; day <= 11; day++)
      h.server.add({
        kind: 'time_entry',
        payload: entryOf(ANA, `2026-12-${String(day).padStart(2, '0')}T08:00`),
      });
    h.server.pageSize = 3;
    h.open();
    await h.core.session.login({ username: ' ANA ', password: PASSWORD });
    expect(h.core.store.entries(ANA)).toHaveLength(11);
  });

  it('id igual com conteúdo diferente no servidor vira conflito e preserva o local', async () => {
    const h = await ready();
    h.offline();
    h.core.journey.punch('clock_in');
    const [local] = h.core.store.entries(ANA);
    h.backOnline();
    h.server.add({
      kind: 'time_entry',
      payload: { ...local!, localDatetime: '2026-12-14T09:00:00' },
    });
    await h.core.sync.syncNow();
    expect(h.core.sync.items()).toMatchObject([{ status: 'conflict' }]);
    expect(h.core.store.entries(ANA)).toEqual([local]);
  });
});

describe('sessão', () => {
  it('primeiro acesso exige internet; senha errada não abre sessão', async () => {
    const h = new Harness();
    h.open();
    h.offline();
    await expect(h.login()).rejects.toMatchObject({ code: 'OFFLINE' });
    h.backOnline();
    await expect(
      h.core.session.login({ username: 'ana', password: 'errada' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(h.core.session.view()).toBeNull();
    expect(() => h.core.journey.punch('clock_in')).toThrow('Entre para continuar');
  });

  it('não abre sessão se o primeiro pull falhar', async () => {
    const h = new Harness();
    h.open({
      fetch: (url, init) =>
        url.includes('/sync/pull') ? Promise.reject(new TypeError()) : h.server.fetch(url, init),
    });
    await expect(h.login()).rejects.toMatchObject({ code: 'OFFLINE' });
    expect(h.core.session.view()).toBeNull();
  });

  it('isola colaboradores do mesmo computador e não envia a fila alheia', async () => {
    const h = await ready();
    h.offline();
    h.core.journey.punch('clock_in');
    h.core.session.logout();
    h.backOnline();
    await h.login('bia');
    expect(h.core.journey.dashboard().today.entries).toEqual([]);
    expect(h.core.sync.items()).toEqual([]);
    h.clock.goTo('2026-12-14T08:10');
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(payloads.entries(h.server).map((e) => e.userId)).toEqual([BIA]);

    h.core.session.logout();
    await h.login('ana');
    expect(payloads.entries(h.server).map((e) => e.userId)).toEqual([BIA, ANA]);
    expect(h.core.store.entries(ANA)).toHaveLength(1);
  });

  it('um instalador com outro servidor não leva o token junto', async () => {
    const h = await ready();
    h.apiUrl = 'https://outro.exemplo.com/';
    h.reopen();
    expect(h.core.session.view()).toMatchObject({ needsReauth: true });
    h.core.journey.punch('clock_in');
    await h.idle();
    await h.core.sync.request();
    const leaked = h.server.requests.filter(
      (r) => r.url.startsWith('https://outro') && r.authorization,
    );
    expect(leaked).toEqual([]);
    expect(h.core.sync.state().pendingCount).toBe(1);
  });

  it('quem usa o aplicativo não muda o servidor', async () => {
    const h = await ready();
    expect(settingsUpdateSchema.safeParse({ apiUrl: 'https://outro.exemplo.com' }).success).toBe(
      false,
    );
    // Gravado por uma versão anterior: é ignorado, sem perder as outras preferências.
    h.core.store.setPreference('apiUrl', 'https://outro.exemplo.com');
    h.core.settings.update({ reminderMinutes: 15 });
    h.reopen();
    expect(h.core.settings.get()).toMatchObject({ reminderMinutes: 15 });
    expect(h.core.settings.get()).not.toHaveProperty('apiUrl');
    await h.core.sync.request();
    expect(h.server.requests.some((r) => r.url.includes('outro'))).toBe(false);
  });

  it('o endereço do instalador precisa ser https', () => {
    expect(() => normalizeApiUrl('http://outro.exemplo.com')).toThrow('https://');
    expect(normalizeApiUrl('https://outro.exemplo.com/')).toBe('https://outro.exemplo.com');
  });

  it('sem cofre do sistema os tokens não vão para o disco', async () => {
    const h = new Harness();
    h.vaultAvailable = false;
    h.open();
    await h.login();
    expect(h.core.session.view()).toMatchObject({ needsReauth: false });
    expect(h.core.store.getSession()!.tokens).toBeNull();
    expect(h.reopen().session.view()).toMatchObject({ needsReauth: true });
  });
});

describe('servidor que dorme', () => {
  const wakes = (h: Harness) => h.server.requests.filter((r) => r.url.endsWith('/health'));

  it('é acordado antes do login, sem token e sem repetir em seguida', async () => {
    const h = new Harness();
    h.open();
    await h.core.wake();
    await h.core.wake();
    expect(wakes(h)).toHaveLength(1);
    expect(wakes(h)[0]!.authorization).toBeNull();
    h.clock.advance(10 * 60_000);
    await h.core.wake();
    expect(wakes(h)).toHaveLength(2);
  });

  it('sem internet a tentativa falha em silêncio', async () => {
    const h = new Harness();
    h.open();
    h.offline();
    await expect(h.core.wake()).resolves.toBeUndefined();
  });
});

describe('queda e volta da internet', () => {
  const states = (h: Harness) => {
    const seen: { internet: boolean; online: boolean }[] = [];
    h.core.listeners.syncState = ({ internet, online }) => seen.push({ internet, online });
    return seen;
  };

  it('cai sem o Windows perceber: avisa; na volta envia na hora, apesar do recuo', async () => {
    const h = await ready();
    const seen = states(h);
    await h.core.connection.check();
    expect(seen).toEqual([]);
    h.dropRoute();
    await h.core.connection.check();
    expect(seen).toEqual([{ internet: false, online: false }]);

    h.core.journey.punch('clock_in');
    await h.idle();
    expect(h.core.sync.state()).toMatchObject({ internet: false, pendingCount: 1 });
    await expect(h.core.sync.syncNow()).rejects.toMatchObject({ code: 'OFFLINE' });

    h.restoreRoute();
    await h.core.connection.check();
    expect(seen.at(-1)).toEqual({ internet: true, online: true });
    await h.idle();
    expect(h.core.sync.state()).toMatchObject({ online: true, pendingCount: 0, lastError: null });
    expect(payloads.entries(h.server)).toHaveLength(1);
  });

  it('a falha de uma sincronização confere a internet antes de culpar o servidor', async () => {
    const h = await ready();
    const seen = states(h);
    h.dropRoute();
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(h.core.sync.state()).toMatchObject({ internet: false, online: false });
    expect(seen).not.toContainEqual({ internet: true, online: false });

    // Várias falhas depois, o recuo passaria de minutos.
    h.routeUp = true;
    await h.core.connection.check();
    for (let i = 0; i < 5; i++) {
      await h.idle();
      await h.core.sync.request();
    }
    expect(h.core.sync.state()).toMatchObject({ internet: true, online: false, pendingCount: 1 });
    h.routeUp = false;
    await h.core.connection.check();
    h.restoreRoute();
    await h.core.connection.check();
    await h.idle();
    expect(h.core.sync.state()).toMatchObject({ online: true, pendingCount: 0 });
  });

  it('na volta, cancela a requisição pendurada e reenvia sem duplicar', async () => {
    const h = await ready();
    h.server.hangPushes = true;
    h.core.journey.punch('clock_in');
    await new Promise((r) => setTimeout(r, 5));
    expect(h.core.sync.items()).toMatchObject([{ status: 'syncing' }]);
    const seen = states(h);
    h.dropRoute();
    await h.core.connection.check();
    expect(seen).toEqual([{ internet: false, online: false }]);
    expect(h.core.sync.state().running).toBe(true);

    h.server.hangPushes = false;
    h.restoreRoute();
    await h.core.connection.check();
    await h.idle();
    expect(h.server.pushes()).toHaveLength(2);
    expect(payloads.entries(h.server)).toHaveLength(1);
    expect(h.core.sync.state()).toMatchObject({ online: true, pendingCount: 0, problemCount: 0 });
    // A chamada cancelada não passa por servidor fora do ar.
    expect(seen).not.toContainEqual({ internet: true, online: false });
  });

  it('depois da suspensão sincroniza de novo, já ou quando a rede voltar', async () => {
    const h = await ready();
    const pulls = () => h.server.requests.filter((r) => r.url.includes('/sync/pull')).length;
    let before = pulls();
    await h.core.connection.recheck();
    await h.idle();
    expect(pulls()).toBe(before + 1);

    h.offline();
    const seen = states(h);
    await h.core.connection.recheck();
    expect(seen).toEqual([{ internet: false, online: false }]);
    before = pulls();
    h.backOnline();
    await h.core.connection.check();
    await h.idle();
    expect(pulls()).toBe(before + 1);
  });

  it('com o servidor fora do ar, tenta ao menos a cada minuto se há alguém usando', async () => {
    const h = await ready();
    h.server.online = false;
    h.core.journey.punch('clock_in');
    for (let i = 0; i < 6; i++) {
      await h.idle();
      await h.core.sync.request();
    }
    expect(h.core.sync.state()).toMatchObject({ internet: true, online: false });
    h.server.online = true;
    h.clock.advance(60_000);
    await h.core.sync.request(false);
    expect(h.core.sync.state().online).toBe(false);
    h.attended = true;
    await h.core.sync.request(false);
    expect(h.core.sync.state()).toMatchObject({ online: true, pendingCount: 0 });
  });
});
