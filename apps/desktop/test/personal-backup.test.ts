import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANA, BIA, Harness, payloads } from './helpers';

let h: Harness;
const folder = (userId: string) => join(h.backupDir, 'pessoas', userId);
const files = (userId: string) => readdirSync(folder(userId)).sort();
const read = (userId: string, name = files(userId).at(-1)!) =>
  readFileSync(join(folder(userId), name), 'utf8');
/** Some tudo do banco: arquivo, WAL e cópias do computador. Só restam as pastas das pessoas. */
const loseDatabase = () => {
  for (const suffix of ['', '-wal', '-shm']) rmSync(h.dbPath + suffix, { force: true });
  for (const name of readdirSync(h.backupDir))
    if (name.endsWith('.db')) rmSync(join(h.backupDir, name));
};

beforeEach(async () => {
  h = new Harness();
  h.open();
  await h.login();
});
afterEach(() => vi.restoreAllMocks());

describe('cópia de cada pessoa', () => {
  it('é regravada a cada marcação e a cada pedido de ajuste, já sem internet', async () => {
    h.offline();
    h.clock.goTo('2026-12-14T08:00');
    h.core.journey.punch('clock_in');
    expect(h.core.localBackup.state()).toMatchObject({ unsentCount: 1, failed: false });
    h.core.adjustments.create({
      kind: 'justification',
      workDate: '2026-12-11',
      reason: 'Consulta médica',
    });
    expect(h.core.localBackup.state()).toMatchObject({ recordCount: 2, unsentCount: 2 });
    expect(files(ANA)).toEqual(['ponto-2026-12-14.json']);
    expect(read(ANA)).toContain('Consulta médica');
  });

  it('registra que os itens foram enviados e não guarda senha nem token', async () => {
    h.offline();
    h.core.journey.punch('clock_in');
    h.backOnline();
    await h.core.sync.syncNow();
    expect(h.core.localBackup.state()).toMatchObject({ recordCount: 1, unsentCount: 0 });
    expect(read(ANA)).not.toMatch(/token|verifier|senha/i);
  });

  it('cada um tem a sua pasta, só com o que é seu', async () => {
    await h.workDay('2026-12-14');
    await h.login('bia');
    h.clock.goTo('2026-12-14T18:00');
    h.core.journey.punch('clock_in');
    await h.idle();
    expect(readdirSync(join(h.backupDir, 'pessoas')).sort()).toEqual([ANA, BIA]);
    expect(read(BIA)).not.toContain(ANA);
    expect(h.core.localBackup.state()).toMatchObject({ recordCount: 1 });
  });

  it('guarda 7 dias', async () => {
    for (let i = 0; i < 9; i++) {
      h.core.backup();
      h.clock.advance(86_400_000);
    }
    expect(files(ANA)).toHaveLength(7);
    expect(files(ANA).at(-1)).toBe('ponto-2026-12-22.json');
  });

  it('uma falha ao copiar não derruba a marcação, e a cópia sai na próxima vez', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.offline();
    rmSync(join(h.backupDir, 'pessoas'), { recursive: true, force: true });
    writeFileSync(join(h.backupDir, 'pessoas'), 'um arquivo no lugar da pasta');
    h.core.journey.punch('clock_in');
    expect(h.core.store.entries(ANA)).toHaveLength(1);
    expect(h.core.localBackup.state().failed).toBe(true);
    rmSync(join(h.backupDir, 'pessoas'));
    h.clock.goTo('2026-12-14T12:00');
    h.core.journey.punch('break_start');
    expect(h.core.localBackup.state()).toMatchObject({ failed: false, unsentCount: 2 });
  });
});

describe('recuperação pela cópia pessoal', () => {
  it('banco perdido sem nenhuma cópia dele: o que não foi enviado chega ao servidor', async () => {
    h.offline();
    await h.workDay('2026-12-14');
    h.core.adjustments.create({
      kind: 'justification',
      workDate: '2026-12-11',
      reason: 'Consulta médica',
    });
    const before = h.core.store.entries(ANA);
    h.close();
    loseDatabase();
    h.open();
    expect(h.core.recovery).toMatchObject({ damagedPath: null, recoveredCount: 5 });
    expect(h.core.store.entries(ANA)).toEqual(before);
    h.backOnline();
    await h.login();
    expect(payloads.entries(h.server)).toHaveLength(4);
    // Mesmo computador para o servidor, que recusaria registros de outro.
    expect(payloads.entries(h.server)[0]!.deviceId).toBe(h.core.session.deviceId);
    expect(payloads.adjustments(h.server)).toHaveLength(1);
    expect(h.core.sync.state()).toMatchObject({ pendingCount: 0, problemCount: 0 });
  });

  it('banco corrompido: junta a cópia do dia com o que foi marcado depois dela', async () => {
    h.core.journey.punch('clock_in');
    await h.idle();
    h.core.backup();
    h.offline();
    h.clock.goTo('2026-12-14T12:00');
    h.core.journey.punch('break_start');
    await h.idle();
    h.close();
    for (const suffix of ['-wal', '-shm']) rmSync(h.dbPath + suffix, { force: true });
    writeFileSync(h.dbPath, Buffer.alloc(8192, 'lixo'));
    h.open();
    expect(h.core.recovery).toMatchObject({ recoveredCount: 1 });
    expect(h.core.recovery!.restoredFrom).toContain('meu-ponto-2026-12-14.db');
    expect(h.core.journey.dashboard().actions).toEqual(['break_end']);
    h.backOnline();
    await h.core.sync.syncNow();
    expect(payloads.entries(h.server).map((e) => e.eventType)).toEqual(['clock_in', 'break_start']);
  });

  it('uma cópia truncada é ignorada e vale a anterior', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.offline();
    h.core.journey.punch('clock_in');
    h.close();
    loseDatabase();
    writeFileSync(join(folder(ANA), 'ponto-2026-12-15.json'), read(ANA).slice(0, 200));
    writeFileSync(
      join(folder(ANA), 'ponto-2026-12-16.json'),
      read(ANA, 'ponto-2026-12-14.json').replace('07:58', '07:00'),
    );
    mkdirSync(join(h.backupDir, 'pessoas', '..estranha'), { recursive: true });
    h.open();
    expect(h.core.store.entries(ANA).map((e) => e.localDatetime.slice(11, 16))).toEqual(['07:58']);
  });

  it('com o banco inteiro, abrir de novo não recupera nem duplica nada', async () => {
    h.offline();
    h.core.journey.punch('clock_in');
    h.reopen();
    expect(h.core.recovery).toBeNull();
    expect(h.core.store.entries(ANA)).toHaveLength(1);
    expect(h.core.sync.state().pendingCount).toBe(1);
  });
});
