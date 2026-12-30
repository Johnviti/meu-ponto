import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Database } from '../electron/core/database';
import { migrations } from '../electron/core/migrations';
import { ANA, Harness, payloads } from './helpers';

async function withPunch() {
  const h = new Harness();
  h.open();
  await h.login();
  h.offline();
  h.core.journey.punch('clock_in');
  return h;
}

const next = {
  version: migrations.length + 1,
  name: '900_teste.sql',
  sql: 'ALTER TABLE accounts ADD COLUMN extra TEXT;',
};

describe('migrações', () => {
  it('preserva marcações, fila, sessão e dispositivo, com cópia antes de migrar', async () => {
    const h = await withPunch();
    const before = {
      entries: h.core.store.entries(ANA),
      items: h.core.sync.items(),
      session: h.core.session.view(),
      device: h.core.session.deviceId,
    };
    h.reopen({ migrations: [...migrations, next] });
    expect(h.core.store.db.version).toBe(next.version);
    expect({
      entries: h.core.store.entries(ANA),
      items: h.core.sync.items(),
      session: h.core.session.view(),
      device: h.core.session.deviceId,
    }).toEqual(before);
    const [copy] = readdirSync(h.backupDir).filter((n) => n.startsWith('antes-da-migracao'));
    const backup = new Database(`${h.backupDir}/${copy}`);
    expect([backup.version, backup.all('SELECT id FROM time_entries')]).toEqual([
      migrations.length,
      [{ id: before.entries[0]!.id }],
    ]);
    backup.close();
  });

  it('migração com erro não deixa rastro', async () => {
    const h = await withPunch();
    h.close();
    const broken = {
      version: migrations.length + 2,
      name: '901_quebra.sql',
      sql: 'CREATE TABLE a (x); SELECT nada;',
    };
    expect(() => h.open({ migrations: [...migrations, next, broken] })).toThrow();
    h.open();
    expect(h.core.store.db.version).toBe(migrations.length);
    expect(h.core.store.entries(ANA)).toHaveLength(1);
  });

  it('não abre dados de uma versão mais nova', async () => {
    const h = await withPunch();
    h.reopen({ migrations: [...migrations, next] });
    h.close();
    expect(() => h.open()).toThrow('versão mais nova');
  });
});

describe('migração 002 (anulação)', () => {
  it('leva dados da versão 1 e protege is_void', async () => {
    const h = new Harness('2026-12-16T09:00');
    mkdirSync(dirname(h.dbPath), { recursive: true });
    const v1 = new Database(h.dbPath);
    const [first] = migrations;
    v1.exec(`${first!.sql}; PRAGMA user_version = 1;
      INSERT INTO accounts (user_id, api_url) VALUES ('${ANA}', 'https://api.exemplo.com');
      INSERT INTO time_entries VALUES ('e1', '${ANA}', 'd', 'clock_in', '2026-12-15', 'u', '2026-12-15T08:00:00', 'z', -180,
        'manual', NULL, 0, NULL, 'c', 'gravado', 'motivo');
      INSERT INTO adjustment_requests VALUES ('a1', '${ANA}', 'd', 'correction', '2026-12-15', 'e1', 'clock_in',
        '2026-12-15T07:30:00', 'Cheguei antes', 'approved', 'Gestor', 'r', 'nota', 'c', 'gravado', NULL);
      INSERT INTO sync_queue (id, user_id, kind, status, created_at) VALUES ('a1', '${ANA}', 'adjustment_request', 'retry', 'c');`);
    const before = {
      entry: v1.get('SELECT * FROM time_entries'),
      adjustment: v1.get('SELECT * FROM adjustment_requests'),
      queue: v1.get('SELECT * FROM sync_queue'),
    };
    v1.close();

    const { db } = h.open().store;
    expect(db.get('SELECT * FROM time_entries')).toEqual({ ...before.entry, is_void: 0 });
    expect(db.get('SELECT * FROM adjustment_requests')).toEqual({
      ...before.adjustment,
      excused: null,
    });
    expect(db.get('SELECT * FROM sync_queue')).toEqual(before.queue);
    expect(() => db.exec('UPDATE time_entries SET is_void = 1')).toThrow('não podem ser alteradas');
    expect(() => db.exec("UPDATE time_entries SET work_date = 'x'")).toThrow(
      'não podem ser alteradas',
    );
    expect(() => db.exec('DELETE FROM time_entries')).toThrow('não podem ser apagadas');
    expect(() => db.exec('DELETE FROM adjustment_requests')).toThrow('não podem ser apagadas');
    expect(
      db.all("SELECT name FROM sqlite_master WHERE name = 'adjustment_requests_user_day'"),
    ).toHaveLength(1);
  });
});

describe('cópias de segurança', () => {
  it('faz uma por dia e guarda 7', async () => {
    const h = await withPunch();
    for (let i = 0; i < 9; i++) {
      h.core.backup();
      h.core.backup();
      h.clock.advance(86_400_000);
    }
    const names = readdirSync(h.backupDir).filter((name) => name.endsWith('.db'));
    expect(names).toHaveLength(7);
    expect(names.sort().at(-1)).toBe('meu-ponto-2026-12-22.db');
  });

  it('banco corrompido: preserva o arquivo, restaura a cópia e volta a sincronizar', async () => {
    const h = await withPunch();
    h.core.backup();
    h.close();
    writeFileSync(h.dbPath, Buffer.alloc(8192, 'lixo'));
    h.open();
    expect(h.core.recovery?.damagedPath).toMatch(/meu-ponto-danificado-.*\.db$/);
    expect(existsSync(h.core.recovery!.damagedPath!)).toBe(true);
    expect(h.core.recovery?.restoredFrom).toContain('meu-ponto-2026-12-14.db');
    expect(h.core.store.entries(ANA)).toHaveLength(1);
    h.backOnline();
    await h.core.sync.syncNow();
    expect(payloads.entries(h.server)).toHaveLength(1);
    expect(h.reopen().recovery).toBeNull();
  });

  it('ignora cópia também danificada e, sem nenhuma boa, começa vazio avisando', async () => {
    const h = await withPunch();
    h.close();
    writeFileSync(`${h.backupDir}/meu-ponto-2026-12-13.db`, 'lixo'.repeat(3000));
    writeFileSync(h.dbPath, 'lixo'.repeat(3000));
    h.open();
    expect(h.core.recovery).toMatchObject({ restoredFrom: null });
    expect(h.core.session.view()).toBeNull();
    await expect(h.login()).rejects.toMatchObject({ code: 'OFFLINE' });
  });

  it('arquivo sumido é restaurado da cópia', async () => {
    const h = await withPunch();
    h.core.backup();
    h.close();
    writeFileSync(h.dbPath, '');
    h.open();
    expect(h.core.recovery).toMatchObject({ damagedPath: null });
    expect(h.core.store.entries(ANA)).toHaveLength(1);
  });
});
