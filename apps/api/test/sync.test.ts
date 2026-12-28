import { randomUUID } from 'node:crypto';
import { pullResponseSchema } from '@meuponto/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addExceptions } from '../src/admin/operations.js';
import { suspiciousEntries } from '../src/admin/queries.js';
import { insertEntry } from '../src/sync/records.js';
import { startApi, TIMEZONE, type TestApi } from './support.js';

let api: TestApi;
beforeAll(async () => void (api = await startApi()));
afterAll(() => api.close());

describe('push', () => {
  it('é idempotente, inclusive com envios simultâneos do mesmo UUID', async () => {
    const s = await api.session();
    const op = s.entry('clock_in', '2026-11-10T08:00');
    const [a, b] = await Promise.all([s.push(op), s.push(op)]);
    // Mesmo instante e mesmo id escritos de outro jeito continuam sendo o mesmo conteúdo.
    const rewritten = {
      ...op,
      payload: {
        ...op.payload,
        id: op.payload.id.toUpperCase(),
        occurredAtUtc: '2026-11-10T11:00:00Z',
      },
    };
    const [c] = await s.push(rewritten);
    expect(a![0]).toEqual({
      id: op.payload.id,
      status: 'synced',
      reason: null,
      recordedAtServer: expect.any(String),
    });
    expect(b).toEqual(a);
    expect(c).toEqual({ ...a[0], id: rewritten.payload.id });
    expect((await s.pull()).entries).toEqual([
      { entry: op.payload, recordedAtServer: a[0]!.recordedAtServer, conflictReason: null },
    ]);
  });

  it('mesmo UUID com outro conteúdo é conflito e preserva o original', async () => {
    const s = await api.session();
    const op = s.entry('clock_in', '2026-11-10T08:00');
    const other = s.entry('clock_in', '2026-11-10T07:00', { id: op.payload.id });
    const [, changed] = await s.push(op, other);
    expect(changed).toMatchObject({ status: 'conflict', recordedAtServer: null });
    expect((await s.pull()).entries.map((e) => e.entry)).toEqual([op.payload]);
    expect(await api.auditOf(s.id)).toContain('sync.content_mismatch');
  });

  it('mesmo tipo no mesmo dia, de outro computador, é gravado como conflito', async () => {
    const first = await api.session();
    const second = await api.session(first);
    await first.push(first.entry('clock_in', '2026-11-10T08:00'));
    const op = second.entry('clock_in', '2026-11-10T08:05');
    const [result] = await second.push(op);
    expect(result).toMatchObject({
      status: 'conflict',
      reason: expect.stringContaining('outro computador'),
    });
    expect(await second.push(op)).toEqual([result]);
    const { entries } = await first.pull();
    expect(entries.map((e) => e.conflictReason)).toEqual([null, result!.reason]);
  });

  it('item inválido é rejeitado sozinho, na ordem', async () => {
    const s = await api.session();
    const good = s.entry('clock_in', '2026-11-10T08:00');
    const results = await s.push(
      null,
      { kind: 'time_entry', payload: { ...good.payload, id: 'abc' } },
      s.entry('clock_in', '2026-11-10T08:00', { deviceId: randomUUID() }),
      s.entry('clock_in', '2026-11-10T08:00', { userId: randomUUID() }),
      s.entry('clock_in', '2026-11-10T08:00', { source: 'adjustment' }),
      s.entry('clock_in', '2026-11-10T08:00', { adjustsEntryId: randomUUID() }),
      s.entry('clock_in', '2026-11-10T08:00', { isVoid: true }),
      s.entry('clock_in', '2026-11-10T08:00', { localDatetime: '2026-02-31T08:00:00' }),
      s.entry('clock_in', '2026-11-10T08:00', { clockNote: 'a\0b' }),
      s.adjustment({
        kind: 'correction',
        timeEntryId: randomUUID(),
        requestedLocalDatetime: '2026-11-10T08:00:00',
      }),
      s.adjustment({ kind: 'inclusion' }),
      s.entry('clock_in', '2026-11-10T08:00', { workDate: '0000-01-01' }),
      good,
    );
    expect(results.map((r) => r.status)).toEqual([...Array(12).fill('rejected'), 'synced']);
    expect(results[1]!.id).toBe('abc');
    expect(results[10]!.reason).toContain('Inclusão exige');
    expect((await s.pull()).entries).toHaveLength(1);
  });

  it('aceita relógio suspeito e anota só na auditoria', async () => {
    const s = await api.session();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const op = s.entry('clock_in', '2026-11-10T08:00', { occurredAtUtc: future });
    expect((await s.push(op))[0]!.status).toBe('synced');
    expect((await s.pull()).entries[0]!.entry).toEqual(op.payload);
    const [log] = await api.db.query<{ detail: { warnings: string[] } }>(
      "select detail from audit_logs where user_id = $1 and action = 'time_entry.clock_warning'",
      [s.id],
    );
    expect(log!.detail.warnings).toHaveLength(2);
  });

  it('avisa sobre envio com mais de 24 h e sobre fuso trocado, sem recusar', async () => {
    const s = await api.session();
    const real = api.config.now;
    api.config.now = () => new Date('2026-11-12T12:00:00Z');
    const late = s.entry('clock_in', '2026-11-10T08:00');
    const recent = s.entry('clock_in', '2026-11-11T09:01');
    // Coerente entre si, mas mostra 08:00 para algo marcado às 09:00 em Maceió.
    const shifted = s.entry('clock_in', '2026-11-12T08:00', {
      occurredAtUtc: '2026-11-12T12:00:00.000Z',
      timezone: 'America/Manaus',
      utcOffset: -240,
    });
    const results = await s.push(late, recent, shifted);
    api.config.now = real;
    expect(results.map((r) => r.status)).toEqual(['synced', 'synced', 'synced']);
    const found = (await suspiciousEntries(api.db)).filter((e) => e.userId === s.id);
    expect(found.map((e) => [e.id, e.reasons])).toEqual([
      [late.payload.id, ['Recebida 2 dias depois do horário marcado.']],
      [shifted.payload.id, ['O fuso da marcação é diferente do fuso da jornada.']],
    ]);
  });

  it('solicitação entra sempre pendente', async () => {
    const s = await api.session();
    const op = s.adjustment({
      status: 'approved',
      reviewedBy: 'eu',
      reviewedAt: '2026-11-11T12:00:00Z',
      reviewNote: 'ok',
    });
    expect((await s.push(op, op)).map((r) => r.status)).toEqual(['synced', 'synced']);
    expect((await s.pull()).adjustments[0]!.request).toMatchObject({
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
    });
  });

  it('isola usuários: nem lê, nem reaproveita id, nem corrige marcação alheia', async () => {
    const a = await api.session();
    const b = await api.session();
    const op = a.entry('clock_in', '2026-11-10T08:00');
    await a.push(op);
    const results = await b.push(
      op,
      b.entry('clock_in', '2026-11-10T08:00', { id: op.payload.id }),
      b.adjustment({
        kind: 'correction',
        timeEntryId: op.payload.id,
        requestedLocalDatetime: '2026-11-10T07:00:00',
      }),
    );
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
    const pulled = await b.pull();
    expect([pulled.entries, pulled.adjustments]).toEqual([[], []]);
    expect(pulled.config.user.id).toBe(b.id);
  });
});

describe('pull', () => {
  it('pagina pelo cursor sem repetir nem pular', async () => {
    const s = await api.session();
    const ops = Array.from({ length: 503 }, (_, i) =>
      s.entry('clock_in', `2026-11-10T08:${String(i % 60).padStart(2, '0')}`),
    );
    await api.db.transaction(async (tx) => {
      for (const { payload } of ops) await insertEntry(tx, payload);
    });
    await s.push(s.adjustment({}));
    const first = pullResponseSchema.parse(await s.pull());
    expect([first.entries.length, first.adjustments.length, first.hasMore]).toEqual([500, 0, true]);
    const second = await s.pull(first.cursor);
    expect([second.entries.length, second.adjustments.length, second.hasMore]).toEqual([
      3,
      1,
      false,
    ]);
    expect(new Set([...first.entries, ...second.entries].map((e) => e.entry.id)).size).toBe(503);
    const empty = await s.pull(second.cursor);
    expect([empty.entries, empty.cursor, empty.hasMore]).toEqual([[], second.cursor, false]);
    expect(empty.config.schedules[0]!.timezone).toBe(TIMEZONE);
    // Cursor de um banco que não existe mais: recomeça.
    expect((await s.pull('999999999')).entries).toHaveLength(500);
    await api.http().get('/sync/pull?cursor=abc').set('Authorization', s.bearer).expect(400);
  });

  it('exceção do usuário vence a geral, só para ele', async () => {
    const a = await api.session();
    const b = await api.session();
    await addExceptions(api.db, null, [{ date: '2026-11-20', kind: 'holiday', label: 'Feriado' }]);
    await addExceptions(api.db, a.id, [{ date: '2026-11-20', kind: 'leave', label: 'Férias' }]);
    const label = async (s: typeof a) =>
      (await s.pull()).config.exceptions.filter((e) => e.date === '2026-11-20').map((e) => e.label);
    expect(await label(a)).toEqual(['Férias']);
    expect(await label(b)).toEqual(['Feriado']);
  });
});

describe('imutabilidade', () => {
  it('o banco recusa alterar ou apagar marcação', async () => {
    const s = await api.session();
    const op = s.entry('clock_in', '2026-11-10T08:00');
    await s.push(op);
    const id = [op.payload.id];
    await expect(
      api.db.query(
        "update time_entries set local_datetime = '2026-11-10T07:00:00' where id = $1",
        id,
      ),
    ).rejects.toThrow('imutável');
    await expect(api.db.query('delete from time_entries where id = $1', id)).rejects.toThrow(
      'imutável',
    );
    await expect(api.db.exec('truncate time_entries cascade')).rejects.toThrow('imutável');
    await expect(
      api.db.query('update time_entries set is_void = true where id = $1', id),
    ).rejects.toThrow('imutável');
    await api.db.query("update time_entries set conflict_reason = 'x' where id = $1", id);
  });
});

describe('assinatura', () => {
  const day = (s: Awaited<ReturnType<TestApi['session']>>) => [
    s.entry('clock_in', '2026-11-10T08:00'),
    s.entry('clock_out', '2026-11-10T17:00'),
  ];

  it('aceita quando o cartão confere', async () => {
    const s = await api.session();
    await s.push(...day(s));
    const op = await s.signature('2026-11');
    expect((await s.push(op, op)).map((r) => r.status)).toEqual(['synced', 'synced']);
    expect((await s.pull()).signatures[0]!.signature).toEqual(op.payload);
  });

  it('grava como conflito, apontando o dia, quando os dados divergem', async () => {
    const s = await api.session();
    const op = await s.signature('2026-11');
    const results = await s.push(...day(s), op);
    expect(results[2]).toMatchObject({
      status: 'conflict',
      reason: expect.stringContaining('10/11/2026'),
    });
    expect((await s.pull()).signatures).toHaveLength(1);
  });

  it('período que não bate com o fechamento vira conflito', async () => {
    const s = await api.session();
    const [r] = await s.push(await s.signature('2026-11', { periodStart: '2026-11-01' }));
    expect(r).toMatchObject({
      status: 'conflict',
      reason: expect.stringContaining('16/10/2026 a 15/11/2026'),
    });
  });

  it('rejeita período aberto e hash que não é do texto', async () => {
    const s = await api.session();
    const real = api.config.now;
    api.config.now = () => new Date('2026-11-16T02:59:00Z'); // 15/11 23:59 em Maceió
    const open = await s.signature('2026-11');
    expect((await s.push(open))[0]).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('não encerrou'),
    });
    api.config.now = () => new Date('2026-11-16T03:00:00Z');
    expect((await s.push(await s.signature('2026-11')))[0]!.status).toBe('synced');
    api.config.now = real;
    const [forged] = await s.push(await s.signature('2026-11', { reportSnapshot: '{}' }));
    expect(forged!.status).toBe('rejected');
    const [altered] = await s.push(await s.signature('2026-11', { statement: 'Discordo.' }));
    expect(altered).toMatchObject({
      status: 'rejected',
      reason: expect.stringContaining('declaração'),
    });
  });
});
