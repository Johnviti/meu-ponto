import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  production: boolean;
  port: number;
  host: string;
  /** null: PGlite. */
  databaseUrl: string | null;
  /** Pasta do PGlite; null: em memória. */
  dataDir: string | null;
  jwtSecret: string;
  devicePolicy: 'warn' | 'block';
  /** Quantos proxies confiáveis há na frente; sem isto o limite de login enxergaria só o IP do proxy. */
  trustProxy: number;
  /**
   * Cabeçalho em que a hospedagem grava o IP do cliente (ex.: cf-connecting-ip). Só use se ela
   * substituir o valor que vier de fora. null: usa trustProxy.
   */
  clientIpHeader: string | null;
  /** Tentativas de login por minuto. */
  loginLimit: { perAccount: number; perIp: number };
  /** Pasta https com os arquivos da última versão do aplicativo. */
  updatesUrl: string;
  now: () => Date;
}

const DEFAULT_UPDATES_URL = 'https://github.com/Johnviti/meu-ponto/releases/latest/download';

/** Erro de configuração ou de operação: só a mensagem interessa a quem está no terminal. */
export class SetupError extends Error {}
/** O dado informado não serve: na API é 400, e não um conflito com o estado atual. */
export class InputError extends SetupError {}
/** Não existe, ou quem pediu não pode saber que existe. */
export class NotFoundError extends SetupError {}

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export function loadRootEnv(): void {
  const file = fromHere('../../../.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

/** A CLI não emite tokens: dispensa o segredo, que assim não precisa sair do servidor. */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  { signsTokens = true } = {},
): AppConfig {
  const production = env.NODE_ENV === 'production';
  const databaseUrl = env.DATABASE_URL || null;
  if (production && !databaseUrl)
    throw new SetupError('Em produção é obrigatório definir DATABASE_URL.');
  // Um PostgreSQL pode ser o de produção mesmo sem NODE_ENV; o segredo não pode ser improvisado.
  if (signsTokens && databaseUrl && (env.JWT_SECRET ?? '').length < 32)
    throw new SetupError(
      'Com DATABASE_URL é obrigatório definir JWT_SECRET, com 32 ou mais caracteres.',
    );
  const devicePolicy = env.DEVICE_POLICY || 'warn';
  if (devicePolicy !== 'warn' && devicePolicy !== 'block')
    throw new SetupError('DEVICE_POLICY deve ser "warn" ou "block".');

  const localDir = env.MEUPONTO_DATA_DIR || fromHere('../.pglite');
  return {
    production,
    port: integer(env, 'PORT', 3333),
    // A API fala só HTTP: abrir para a rede é uma decisão explícita de quem opera.
    host: env.HOST || '127.0.0.1',
    databaseUrl,
    dataDir: databaseUrl ? null : localDir,
    jwtSecret: env.JWT_SECRET || (signsTokens ? devSecret(localDir) : ''),
    devicePolicy,
    trustProxy: integer(env, 'TRUST_PROXY', 0),
    clientIpHeader: env.CLIENT_IP_HEADER?.trim().toLowerCase() || null,
    loginLimit: { perAccount: 5, perIp: 30 },
    updatesUrl: env.UPDATES_URL?.replace(/\/+$/, '') || DEFAULT_UPDATES_URL,
    now: () => new Date(),
  };
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[name] || fallback);
  if (!Number.isInteger(value) || value < 0 || value > 65_535)
    throw new SetupError(`${name} inválido.`);
  return value;
}

/** Persistido junto do banco de desenvolvimento para as sessões sobreviverem ao reinício da API. */
function devSecret(dataDir: string): string {
  const file = join(dataDir, 'jwt-secret');
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const secret = randomBytes(48).toString('hex');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
