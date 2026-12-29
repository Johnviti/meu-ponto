import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { Migration } from './migrations';

const DAILY = /^meu-ponto-\d{4}-\d{2}-\d{2}\.db$/;
const BEFORE_MIGRATION = /^antes-da-migracao-.*\.db$/;
const DAILY_KEPT = 7;
const BEFORE_MIGRATION_KEPT = 3;

type Row = Record<string, unknown>;

export class Database {
  private readonly statements = new Map<string, StatementSync>();
  private readonly raw: DatabaseSync;

  constructor(readonly path: string) {
    this.raw = new DatabaseSync(path);
    try {
      this.raw.exec(
        'PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;',
      );
    } catch (error) {
      this.raw.close();
      throw error;
    }
  }

  private prepare(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) this.statements.set(sql, (statement = this.raw.prepare(sql)));
    return statement;
  }

  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.prepare(sql).run(...params).changes);
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.prepare(sql).get(...params) as T | undefined;
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...params) as T[];
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /** Síncrona de propósito: nada mais roda no processo principal entre o BEGIN e o COMMIT. */
  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.raw.isTransaction) this.raw.exec('ROLLBACK');
      throw error;
    }
  }

  get version(): number {
    return this.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
  }

  isHealthy(): boolean {
    const rows = this.all<{ quick_check: string }>('PRAGMA quick_check');
    return rows.length === 1 && rows[0]!.quick_check === 'ok';
  }

  /** Cópia íntegra com o banco em uso. O arquivo só ganha o nome final quando está completo. */
  backupTo(path: string): void {
    const partial = `${path}.parcial`;
    rmSync(partial, { force: true });
    this.run('VACUUM INTO ?', partial);
    renameSync(partial, path);
  }

  close(): void {
    this.statements.clear();
    this.raw.close();
  }
}

export interface RecoveryNotice {
  /** Arquivo danificado, preservado. null quando o banco havia sumido. */
  damagedPath: string | null;
  /** null quando não havia cópia de segurança utilizável. */
  restoredFrom: string | null;
}

export interface OpenOptions {
  path: string;
  backupDir: string;
  migrations: readonly Migration[];
  now: () => number;
}

export function openDatabase(options: OpenOptions): {
  db: Database;
  recovery: RecoveryNotice | null;
} {
  const { path, backupDir } = options;
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(backupDir, { recursive: true });

  let recovery: RecoveryNotice | null = null;
  const missing = !existsSync(path) || statSync(path).size === 0;
  let db: Database | null = null;
  if (missing) {
    if (listBackups(backupDir).length > 0) recovery = restore(options, null);
  } else if (!(db = tryOpen(path))) {
    recovery = restore(options, setAside(path, options.now()));
  }

  db ??= new Database(path);
  try {
    migrate(db, options);
  } catch (error) {
    db.close();
    throw error;
  }
  return { db, recovery };
}

/** null quando o arquivo está corrompido. Outros erros (permissão, disco) sobem: não são motivo para trocar o banco. */
function tryOpen(path: string): Database | null {
  let db: Database | null = null;
  try {
    db = new Database(path);
    if (db.isHealthy()) return db;
  } catch (error) {
    const SQLITE_CORRUPT = 11;
    const SQLITE_NOTADB = 26;
    const code = ((error as { errcode?: number }).errcode ?? 0) & 0xff;
    if (code !== SQLITE_CORRUPT && code !== SQLITE_NOTADB) {
      db?.close();
      throw error;
    }
  }
  db?.close();
  return null;
}

const stamp = (now: number) => new Date(now).toISOString().replace(/[:.]/g, '-');

function setAside(path: string, now: number): string {
  const damaged = path.replace(/\.db$/, `-danificado-${stamp(now)}.db`);
  renameSync(path, damaged);
  // Um -wal antigo ao lado do banco restaurado seria aplicado sobre ele.
  for (const suffix of ['-wal', '-shm'])
    if (existsSync(path + suffix)) renameSync(path + suffix, damaged + suffix);
  return damaged;
}

function restore({ path, backupDir }: OpenOptions, damagedPath: string | null): RecoveryNotice {
  for (const suffix of ['-wal', '-shm']) rmSync(path + suffix, { force: true });
  for (const backup of listBackups(backupDir)) {
    rmSync(path, { force: true });
    copyFileSync(backup, path);
    const db = tryOpen(path);
    if (db) {
      db.close();
      return { damagedPath, restoredFrom: backup };
    }
    for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
  }
  return { damagedPath, restoredFrom: null };
}

/** Do mais recente ao mais antigo. */
function listBackups(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => DAILY.test(name) || BEFORE_MIGRATION.test(name))
    .map((name) => join(dir, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

function prune(dir: string, pattern: RegExp, keep: number): void {
  const names = readdirSync(dir)
    .filter((name) => pattern.test(name))
    .sort()
    .reverse();
  for (const name of names.slice(keep)) rmSync(join(dir, name), { force: true });
}

export function dailyBackup(db: Database, dir: string, now: number): void {
  const path = join(dir, `meu-ponto-${new Date(now).toISOString().slice(0, 10)}.db`);
  if (existsSync(path)) return;
  db.backupTo(path);
  prune(dir, DAILY, DAILY_KEPT);
}

function migrate(db: Database, { migrations, backupDir, now }: OpenOptions): void {
  const current = db.version;
  const latest = migrations.at(-1)?.version ?? 0;
  if (current > latest)
    throw new Error(
      'Os dados foram gravados por uma versão mais nova do Meu Ponto Certo. Atualize o app.',
    );
  const pending = migrations.filter((m) => m.version > current);
  if (pending.length === 0) return;
  if (current > 0) {
    db.backupTo(join(backupDir, `antes-da-migracao-${stamp(now())}-v${current}.db`));
    prune(backupDir, BEFORE_MIGRATION, BEFORE_MIGRATION_KEPT);
  }
  // Tudo ou nada: se uma falhar, o banco volta à versão anterior.
  db.transaction(() => {
    for (const migration of pending) db.exec(migration.sql);
    db.exec(`PRAGMA user_version = ${latest}`);
  });
}
