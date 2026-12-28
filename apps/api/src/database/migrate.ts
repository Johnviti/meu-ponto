import { readdirSync, readFileSync } from 'node:fs';
import type { Database } from './database.js';

const DIRECTORY = new URL('../../../../database/remote/migrations/', import.meta.url);

/** Tudo em uma transação: ou o banco fica na versão nova, ou não muda. */
export async function migrate(db: Database): Promise<string[]> {
  const files = readdirSync(DIRECTORY)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort();
  return db.transaction(async (tx) => {
    // Duas instâncias subindo juntas: a segunda espera e encontra tudo aplicado.
    await tx.query("select pg_advisory_xact_lock(hashtextextended('meuponto:migrations', 0))");
    await tx.exec(
      'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())',
    );
    const applied = new Set(
      (await tx.query<{ name: string }>('select name from schema_migrations')).map((r) => r.name),
    );
    const pending = files.filter((f) => !applied.has(f));
    for (const file of pending) {
      await tx.exec(readFileSync(new URL(file, DIRECTORY), 'utf8'));
      await tx.query('insert into schema_migrations (name) values ($1)', [file]);
    }
    return pending;
  });
}
