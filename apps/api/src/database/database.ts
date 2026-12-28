import type { AppConfig } from '../config.js';
import { openPglite } from './pglite.js';
import { openPostgres } from './postgres.js';

export const DATABASE = Symbol('DATABASE');

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Vários comandos, sem parâmetros (migrations). */
  exec(sql: string): Promise<void>;
}

export interface Database extends Queryable {
  /**
   * Dentro de fn use só o tx recebido: o PGlite tem uma única conexão, e chamar o Database
   * ali esperaria a própria transação terminar.
   */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export const openDatabase = (
  config: Pick<AppConfig, 'databaseUrl' | 'dataDir'>,
): Promise<Database> =>
  config.databaseUrl ? openPostgres(config.databaseUrl) : openPglite(config.dataDir);

/**
 * Serializa as gravações do usuário até o fim da transação. Sem isto, uma transação com change_seq
 * menor poderia confirmar depois de o cliente já ter avançado o cursor, e a linha seria pulada.
 */
export async function lockUser(tx: Queryable, userId: string): Promise<void> {
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1::text, 0))', [userId]);
}

/** SQLSTATE 22 (dado inválido) e 23 (restrição): culpa do conteúdo, repetir não resolve. */
export const isDataError = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && /^2[23]...$/.test(String(error.code));
