import { Logger } from '@nestjs/common';
import pg from 'pg';
import type { Database, Queryable } from './database.js';
import { typeParsers } from './types.js';

const wrap = (client: pg.Pool | pg.PoolClient): Queryable => ({
  query: async <T>(sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows as T[],
  exec: async (sql) => void (await client.query(sql)),
});

export async function openPostgres(connectionString: string): Promise<Database> {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 10_000,
    types: {
      getTypeParser: ((oid: number, format?: 'text') =>
        typeParsers[oid] ?? pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
    },
  });
  // Sem ouvinte, a queda de uma conexão ociosa derrubaria o processo.
  pool.on('error', (error) =>
    new Logger('Postgres').warn(`Conexão ociosa perdida: ${error.message}`),
  );
  return {
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      // O pool só ouve erros de conexões ociosas; sem isto, uma queda no meio da transação sai como
      // 'error' não tratado e derruba o processo.
      const onError = (error: Error) => (broken = error);
      client.on('error', onError);
      try {
        await client.query('begin');
        const result = await fn(wrap(client));
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback').catch((e: Error) => (broken = e));
        throw error;
      } finally {
        client.release(broken);
        // Com erro o cliente foi descartado e ainda pode emitir outro 'error' ao fechar: segue ouvido.
        if (!broken) client.off('error', onError);
      }
    },
    close: () => pool.end(),
  };
}
