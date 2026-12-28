import { describe, expect, it } from 'vitest';
import { Harness } from './helpers';

const INITIAL = 'k7mpx-3wqrt';
const OWN = 'minha-senha-nova';

function firstAccess() {
  const h = new Harness();
  h.server.passwords['ana'] = INITIAL;
  h.server.temporary.add('ana');
  h.open();
  return h;
}
const create = (h: Harness) =>
  h.core.session.changePassword({ username: 'ana', password: INITIAL, newPassword: OWN });

describe('primeiro acesso', () => {
  it('a senha inicial não abre sessão', async () => {
    const h = firstAccess();
    await expect(
      h.core.session.login({ username: 'ana', password: INITIAL }),
    ).rejects.toMatchObject({ code: 'PASSWORD_CHANGE' });
    expect(h.core.session.view()).toBeNull();
    expect(h.core.store.accountIds()).toEqual([]);
  });

  it('criar a senha já entra, e é a nova que assina sem internet', async () => {
    const h = firstAccess();
    expect(await create(h)).toMatchObject({ user: { username: 'ana' }, needsReauth: false });
    await h.idle();
    await h.workDay('2026-12-14');
    h.clock.goTo('2026-12-16T09:00');
    h.offline();
    const { hash } = h.core.reports.get('2026-12');
    const sign = (password: string) =>
      h.core.reports.sign({ reference: '2026-12', hash, password });
    await expect(sign(INITIAL)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await sign(OWN)).status).toBe('signed');
  });

  it('resposta perdida: explica que a senha nova pode já valer', async () => {
    const h = firstAccess();
    h.server.loseNextPasswordChange = true;
    await expect(create(h)).rejects.toMatchObject({
      code: 'OFFLINE',
      message: expect.stringContaining('tente entrar com a senha nova'),
    });
    expect(h.core.session.view()).toBeNull();
    await expect(create(h)).rejects.toThrow('A senha inicial não vale mais');
    await h.core.session.login({ username: 'ana', password: OWN });
    expect(h.core.session.view()).toMatchObject({ user: { username: 'ana' } });
  });

  it('senha curta nem chega ao servidor', async () => {
    const h = firstAccess();
    const before = h.server.requests.length;
    expect(() =>
      h.core.session.changePassword({ username: 'ana', password: INITIAL, newPassword: 'curta' }),
    ).toThrow();
    expect(h.server.requests).toHaveLength(before);
  });
});

it('o usuário vale com maiúsculas e espaços em volta', async () => {
  const h = firstAccess();
  await h.core.session.changePassword({
    username: ' Ana ',
    password: INITIAL,
    newPassword: OWN,
  });
  h.core.session.logout();
  await h.core.session.login({ username: ' ANA ', password: OWN });
  expect(h.core.session.view()).toMatchObject({ user: { username: 'ana' } });
});
