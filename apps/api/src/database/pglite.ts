import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { SetupError } from '../config.js';
import type { Database, Queryable } from './database.js';
import { typeParsers } from './types.js';

const wrap = (db: PGlite | Transaction): Queryable => ({
  query: async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows,
  exec: async (sql) => void (await db.exec(sql)),
});

/**
 * O PGlite não impede dois processos na mesma pasta, e isso corrompe os dados. Uma transação
 * exclusiva do SQLite serve de trava do sistema operacional: some sozinha se o processo morrer,
 * o que um arquivo com o PID não garante.
 */
function lockDirectory(dir: string): () => void {
  mkdirSync(dir, { recursive: true });
  const lock = new DatabaseSync(join(dir, 'lock.db'));
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch {
    lock.close();
    throw new SetupError(
      `O banco de desenvolvimento em ${dir} está em uso por outro processo.\n` +
        'O PGlite aceita um processo por vez: encerre a API (Ctrl+C) antes de usar a CLI, ou vice-versa.\n' +
        'Para usar os dois ao mesmo tempo, configure DATABASE_URL com um PostgreSQL.',
    );
  }
  return () => lock.close();
}

export async function openPglite(dir: string | null): Promise<Database> {
  const unlock = dir ? lockDirectory(dir) : () => {};
  try {
    const db = await PGlite.create({
      ...(dir ? { dataDir: join(dir, 'data') } : {}),
      parsers: typeParsers,
    });
    return {
      ...wrap(db),
      transaction: (fn) => db.transaction((tx) => fn(wrap(tx))),
      async close() {
        if (!db.closed) await db.close();
        unlock();
      },
    };
  } catch (error) {
    unlock();
    throw error;
  }
}
