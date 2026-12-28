import { randomBytes, randomInt, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const COST = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 32;

const derive = (
  password: string,
  salt: Buffer,
  { N, r, p }: Required<Pick<ScryptOptions, 'N' | 'r' | 'p'>>,
) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, { N, r, p, maxmem: 256 * N * r }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );

/** scrypt$N$r$p$salt$hash: o custo vai junto para poder subir sem invalidar senhas antigas. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join(
    '$',
  );
}

/** Sem letras e números que se confundem quando alguém lê ou dita. */
const READABLE = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Senha inicial, ex.: "k7mpx-3wqrt". */
export const generatePassword = (): string =>
  Array.from({ length: 10 }, () => READABLE[randomInt(READABLE.length)])
    .join('')
    .replace(/^.{5}/, '$&-');

const DUMMY = [
  'scrypt',
  COST.N,
  COST.r,
  COST.p,
  randomBytes(16).toString('base64'),
  randomBytes(KEY_LENGTH).toString('base64'),
].join('$');

/** Sem hash (usuário inexistente) faz o mesmo trabalho, para o tempo não revelar quem tem cadastro. */
export async function verifyPassword(
  password: string,
  stored: string | undefined,
): Promise<boolean> {
  const [, N, r, p, salt, hash] = (stored ?? DUMMY).split('$');
  const expected = Buffer.from(hash!, 'base64');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected) && stored !== undefined;
}
