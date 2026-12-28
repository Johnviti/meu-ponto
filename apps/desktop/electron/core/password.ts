import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Clock } from './clock';
import { AppFailure } from './errors';
import type { Store } from './store';

const derive = promisify<string, Buffer, number, object, Buffer>(scrypt);
const KEY_LENGTH = 32;
const COST = { N: 2 ** 15, r: 8, p: 1 };
const MAX_MEMORY = 64 * 1024 * 1024;

const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60_000;

export async function createVerifier(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, KEY_LENGTH, { ...COST, maxmem: MAX_MEMORY });
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join(
    '$',
  );
}

async function matches(password: string, verifier: string): Promise<boolean> {
  const [, N, r, p, salt, key] = verifier.split('$');
  const expected = Buffer.from(key!, 'base64');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: MAX_MEMORY,
  });
  return timingSafeEqual(actual, expected);
}

/** Confere a senha neste computador, sem rede. Lança se estiver errada ou bloqueada. */
export async function checkPassword(
  store: Store,
  clock: Clock,
  userId: string,
  password: string,
): Promise<void> {
  const account = store.getAccount(userId);
  if (!account?.passwordVerifier)
    throw new AppFailure('UNAUTHENTICATED', 'Entre novamente com internet para poder assinar.');

  const now = clock.now();
  const wait = account.lockedUntil ? Date.parse(account.lockedUntil) - now : 0;
  // Espera maior que o próprio bloqueio só acontece se o relógio voltou; não prende o colaborador.
  if (wait > 0 && wait <= LOCK_MS)
    throw new AppFailure(
      'INVALID_CREDENTIALS',
      `Muitas tentativas. Aguarde ${Math.ceil(wait / 60_000)} min e tente de novo.`,
    );

  // Conta a tentativa antes de conferir: pedidos simultâneos não furam o limite.
  const failed = account.failedAttempts + 1;
  const lock = failed >= MAX_ATTEMPTS;
  store.setPasswordAttempts(
    userId,
    lock ? 0 : failed,
    lock ? new Date(now + LOCK_MS).toISOString() : null,
  );
  if (!(await matches(password, account.passwordVerifier)))
    throw new AppFailure(
      'INVALID_CREDENTIALS',
      lock ? 'Muitas tentativas. Aguarde 5 min e tente de novo.' : 'Senha incorreta.',
    );
  store.setPasswordAttempts(userId, 0, null);
}
