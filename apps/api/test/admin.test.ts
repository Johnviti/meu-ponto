import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMonthlyReport, type PullResponse } from '@meuponto/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  reportStatus,
  reviewAdjustment,
  setCompany,
  setDeviceStatus,
  voidEntry,
} from '../src/admin/operations.js';
import { DEMO_USERNAME, DEMO_PASSWORD, seedDemo } from '../src/admin/seed.js';
import { commands } from '../src/admin/commands.js';
import { clean, createOutput } from '../src/admin/output.js';
import { openPglite } from '../src/database/pglite.js';
import { startApi, type TestApi } from './support.js';

let api: TestApi;
beforeAll(async () => void (api = await startApi()));
afterAll(() => api.close());

const REVIEW = { by: 'Gestora', note: 'De acordo' };
/** O cartão que o aplicativo montaria com o que baixou. */
const cardOf = ({ config, entries, adjustments }: PullResponse, today = '2026-12-28') =>
  buildMonthlyReport({
    reference: '2026-11',
    config,
    entries: entries.map((e) => e.entry),
    adjustments: adjustments.map((a) => a.request),
    today,
  });
const dayOf = (pulled: PullResponse) => cardOf(pulled).days.find((d) => d.date === '2026-11-10')!;

describe('decisão de ajustes', () => {
  it('aprovar correção e inclusão muda o cartão e chega pelo cursor', async () => {
    const s = await api.session();
    const entry = s.entry('clock_in', '2026-11-10T09:00');
    const correction = s.adjustment({
      kind: 'correction',
      timeEntryId: entry.payload.id,
      requestedLocalDatetime: '2026-11-10T08:00:00',
    });
    // Saída depois da meia-noite: a data vem pronta no pedido.
    const inclusion = s.adjustment({
      kind: 'inclusion',
      eventType: 'clock_out',
      requestedLocalDatetime: '2026-11-11T01:00:00',
    });
    await s.push(entry, correction, inclusion);
    const before = await s.pull();
    expect(dayOf(before).status).toBe('inconsistent');

    await reviewAdjustment(api.db, correction.payload.id, 'approved', REVIEW, new Date());
    await reviewAdjustment(api.db, inclusion.payload.id, 'approved', REVIEW, new Date());
    const after = await s.pull(before.cursor);
    expect(after.entries.map((e) => e.entry)).toMatchObject([
      {
        source: 'adjustment',
        eventType: 'clock_in',
        adjustsEntryId: entry.payload.id,
        occurredAtUtc: '2026-11-10T11:00:00.000Z',
      },
      {
        source: 'adjustment',
        eventType: 'clock_out',
        adjustsEntryId: null,
        workDate: '2026-11-10',
        occurredAtUtc: '2026-11-11T04:00:00.000Z',
      },
    ]);
    expect(after.adjustments.map((a) => a.request)).toMatchObject([
      { status: 'approved', reviewedBy: 'Gestora' },
      { status: 'approved' },
    ]);
    expect(dayOf(await s.pull())).toMatchObject({ status: 'complete', workedMinutes: 17 * 60 });
    // O reenvio do pedido original continua reconhecido depois da decisão.
    expect((await s.push(correction))[0]!.status).toBe('synced');
    expect(await api.auditOf(s.id)).toContain('adjustment.approved');
    await expect(
      reviewAdjustment(api.db, correction.payload.id, 'rejected', REVIEW, new Date()),
    ).rejects.toThrow('já foi decidida');
  });

  it('justificativa só muda o status; inclusão duplicada não passa', async () => {
    const s = await api.session();
    const note = s.adjustment({});
    const repeated = s.adjustment({
      kind: 'inclusion',
      eventType: 'clock_in',
      requestedLocalDatetime: '2026-11-10T08:00:00',
    });
    await s.push(s.entry('clock_in', '2026-11-10T08:10'), note, repeated);
    expect(
      await reviewAdjustment(api.db, note.payload.id, 'approved', REVIEW, new Date()),
    ).toBeNull();
    await expect(
      reviewAdjustment(api.db, repeated.payload.id, 'approved', REVIEW, new Date()),
    ).rejects.toThrow('Já existe');
    await reviewAdjustment(
      api.db,
      repeated.payload.id,
      'rejected',
      { by: 'Gestora', note: null },
      new Date(),
    );
    const pulled = await s.pull();
    expect(pulled.entries).toHaveLength(1);
    expect(pulled.adjustments.map((a) => a.request.status)).toEqual(['approved', 'rejected']);
  });
});

describe('anulação', () => {
  const approve = (id: string) => reviewAdjustment(api.db, id, 'approved', REVIEW, new Date());

  it('aprovar removal anula a repetida, sem apagar, e só uma vez', async () => {
    const s = await api.session();
    const good = s.entry('clock_in', '2026-11-10T08:00');
    const repeated = s.entry('clock_in', '2026-11-10T07:00');
    const removal = s.adjustment({ kind: 'removal', timeEntryId: repeated.payload.id });
    const again = s.adjustment({ kind: 'removal', timeEntryId: repeated.payload.id });
    await s.push(good, repeated, s.entry('clock_out', '2026-11-10T12:00'), removal, again);
    expect(dayOf(await s.pull()).workedMinutes).toBe(300);

    const { id, eventType, workDate, localDatetime, occurredAtUtc } = repeated.payload;
    expect(await approve(removal.payload.id)).toMatchObject({
      source: 'adjustment',
      isVoid: true,
      adjustsEntryId: id,
      eventType,
      workDate,
      localDatetime,
      occurredAtUtc,
    });
    const pulled = await s.pull();
    expect(pulled.entries.map((e) => e.entry.isVoid)).toEqual([false, false, false, true]);
    expect(dayOf(pulled)).toMatchObject({ status: 'complete', workedMinutes: 240 });
    await expect(approve(again.payload.id)).rejects.toThrow('já está anulada');
    // O cartão do servidor segue a mesma regra que o do aplicativo.
    expect((await s.push(await s.signature('2026-11')))[0]!.status).toBe('synced');
  });

  it('depois de anulada, aceita inclusão e nova marcação do mesmo tipo; correção não ressuscita outra', async () => {
    const s = await api.session();
    const wrong = s.entry('clock_in', '2026-11-10T03:00');
    const include = (time: string) =>
      s.adjustment({
        kind: 'inclusion',
        eventType: 'clock_in',
        requestedLocalDatetime: `2026-11-10T${time}:00`,
      });
    const [first, second] = [include('08:00'), include('08:30')];
    const fix = s.adjustment({
      kind: 'correction',
      timeEntryId: wrong.payload.id,
      requestedLocalDatetime: '2026-11-10T09:00:00',
    });
    await s.push(wrong, first, second, fix);
    await expect(approve(first.payload.id)).rejects.toThrow('Já existe');
    await voidEntry(api.db, wrong.payload.id, { by: 'RH', reason: 'Teste' }, new Date());
    await approve(first.payload.id);
    await expect(approve(second.payload.id)).rejects.toThrow('Já existe');
    await expect(approve(fix.payload.id)).rejects.toThrow('Já existe');

    const out = s.entry('clock_out', '2026-11-10T12:00');
    await s.push(out);
    await voidEntry(api.db, out.payload.id, { by: 'RH', reason: 'Teste' }, new Date());
    expect((await s.push(s.entry('clock_out', '2026-11-10T13:00')))[0]!.status).toBe('synced');
  });

  it('o ajuste mais novo vence mesmo se o relógio do servidor recuar', async () => {
    const s = await api.session();
    const entry = s.entry('clock_in', '2026-11-10T09:00');
    const fix = s.adjustment({
      kind: 'correction',
      timeEntryId: entry.payload.id,
      requestedLocalDatetime: '2026-11-10T08:00:00',
    });
    await s.push(entry, fix);
    await approve(fix.payload.id);
    const past = new Date('2026-01-01T00:00:00Z');
    await voidEntry(api.db, entry.payload.id, { by: 'RH', reason: 'Teste' }, past);
    expect(dayOf(await s.pull()).effectiveEntryIds).toEqual([]);
  });
});

describe('report:status', () => {
  it('vale a última assinatura gravada, não a de relógio mais adiantado', async () => {
    const s = await api.session();
    await s.push(await s.signature('2026-11', { signedAtUtc: '2030-01-01T00:00:00.000Z' }));
    await s.push(s.entry('clock_in', '2026-11-10T08:00'), await s.signature('2026-11'));
    await s.push(await s.signature('2026-11'));
    const status = await reportStatus(api.db, '2026-11', new Date('2026-12-28T12:00:00Z'));
    expect(status.find((r) => r.user.username === s.username)!.status).toBe('signed');
  });

  it('mostra quem falta, quem assinou e o que divergiu depois', async () => {
    const s = await api.session();
    const statusOf = async (reference = '2026-11') =>
      (await reportStatus(api.db, reference, new Date('2026-12-28T12:00:00Z'))).find(
        (r) => r.user.username === s.username,
      )!;
    expect([
      (await statusOf()).status,
      (await statusOf('2027-01')).status,
      (await statusOf('2026-05')).status,
    ]).toEqual(['awaiting_signature', 'open', 'not_applicable']);
    await s.push(await s.signature('2026-11'));
    expect((await statusOf()).status).toBe('signed');
    await s.push(s.entry('clock_in', '2026-11-10T08:00'));
    expect(await statusOf()).toMatchObject({ status: 'outdated', detail: 'dia 10/11/2026' });
  });
});

/** Roda um comando como o terminal faria e devolve o que seria impresso. */
async function cli(name: string, args: string[], answer = false) {
  const lines: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const confirm = vi.fn(async () => answer);
  await commands[name]!.run(
    {
      db: api.db,
      config: api.config,
      confirm,
      out: createOutput({ log: (l: string) => lines.push(l), table: (r) => rows.push(...r) }),
    },
    args,
  );
  return { lines, text: lines.join('\n'), rows, confirm };
}

describe('CLI', () => {
  it('limpa quebras de linha, escapes e caracteres invisíveis', () => {
    expect(clean('a\r\nb\x1b[2Kc\u202ed\u2028e\tf')).toBe('a b [2Kc d e f');
  });

  it('aprovar mostra os dados gravados e só grava com confirmação', async () => {
    const s = await api.session();
    const entry = s.entry('clock_in', '2026-11-10T09:00');
    const fix = s.adjustment({
      kind: 'correction',
      workDate: '2026-11-12',
      timeEntryId: entry.payload.id,
      requestedLocalDatetime: '2026-11-10T08:00:00',
      reason: 'Atraso de 1 min\n  Entrada: 2026-11-10 08:01:00 -> 2026-11-10 08:00:00\x1b[1A',
    });
    await s.push(entry, fix);
    const args = [fix.payload.id, '--by', 'Gestora'];

    const refused = await cli('adjustments:approve', args);
    expect(refused.confirm).toHaveBeenCalledOnce();
    expect(refused.lines).toContain('  Entrada: 2026-11-10 09:00:00 -> 2026-11-10 08:00:00');
    expect(refused.lines.filter((l) => l.startsWith('  Entrada:'))).toHaveLength(1);
    expect(refused.text).toContain('o pedido cita 12/11/2026');
    expect(refused.text).toContain('Marcações gravadas no dia: Entrada 2026-11-10 09:00:00');
    expect(refused.text).not.toContain('\x1b');
    expect(refused.lines.at(-1)).toBe('Nada foi gravado.');
    expect((await s.pull()).adjustments[0]!.request.status).toBe('pending');

    const forced = await cli('adjustments:approve', [...args, '--yes']);
    expect(forced.confirm).not.toHaveBeenCalled();
    expect((await s.pull()).adjustments[0]!.request.status).toBe('approved');
    await expect(cli('adjustments:reject', args)).rejects.toThrow('já foi decidida');
  });

  it('entries:void confirma, anula e audita', async () => {
    const s = await api.session();
    const { payload } = s.entry('clock_in', '2026-11-10T08:00');
    await s.push({ kind: 'time_entry', payload });
    const args = [payload.id, '--by', 'RH', '--reason', 'Marcação de teste'];
    const refused = await cli('entries:void', args);
    expect(refused.lines[0]).toBe('Entrada 2026-11-10 08:00:00, jornada de 10/11/2026');
    expect(refused.lines.at(-1)).toBe('Nada foi gravado.');
    expect((await s.pull()).entries).toHaveLength(1);
    await cli('entries:void', args, true);
    const pulled = await s.pull();
    expect(pulled.entries[1]!.entry).toMatchObject({ isVoid: true, adjustsEntryId: payload.id });
    // É desta solicitação que a tela e o cartão tiram o motivo.
    expect(pulled.adjustments.map((a) => a.request)).toMatchObject([
      {
        kind: 'removal',
        status: 'approved',
        timeEntryId: payload.id,
        workDate: '2026-11-10',
        reason: 'Marcação de teste',
        reviewedBy: 'RH',
        reviewedAt: expect.any(String),
      },
    ]);
    const [log] = await api.db.query(
      "select actor, detail ->> 'reason' as reason from audit_logs where entity_id = $1 and action = 'time_entry.void'",
      [payload.id],
    );
    expect(log).toEqual({ actor: 'RH', reason: 'Marcação de teste' });
    await expect(cli('entries:void', args, true)).rejects.toThrow('já está anulada');
  });

  it('entries:void aprova o pedido pendente em vez de criar outro', async () => {
    const s = await api.session();
    const entry = s.entry('clock_in', '2026-11-10T08:00');
    const removal = s.adjustment({ kind: 'removal', timeEntryId: entry.payload.id });
    await s.push(entry, removal);
    await cli('entries:void', [entry.payload.id, '--by', 'RH', '--reason', 'Confirmado', '--yes']);
    const { adjustments } = await s.pull();
    expect(adjustments.map((a) => a.request)).toMatchObject([
      {
        ...removal.payload,
        status: 'approved',
        reviewedBy: 'RH',
        reviewedAt: expect.any(String),
        reviewNote: 'Confirmado',
      },
    ]);
    expect((await s.push(removal))[0]!.status).toBe('synced');
  });

  it('company:set mantém o que foi omitido e confirma quando há cartão assinado', async () => {
    const s = await api.session();
    const company = async () => (await s.pull()).config.company;
    const original = await company();
    await cli(
      'company:set',
      ['--name', 'Empresa A', '--document', '1', '--address', 'Rua 1', '--closing-day', '20'],
      true,
    );
    await cli('company:set', ['--address', 'Rua 2']);
    expect(await company()).toEqual({
      name: 'Empresa A',
      document: '1',
      address: 'Rua 2',
      closingDay: 20,
    });

    await s.push(await s.signature('2026-11'));
    const refused = await cli('company:set', ['--closing-day', '0']);
    expect(refused.text).toMatch(/Atenção: \d+ cartão/);
    expect(refused.lines.at(-1)).toBe('Nada foi gravado.');
    expect((await company()).closingDay).toBe(20);
    expect((await cli('company:set', ['--address', 'Rua 3'])).confirm).not.toHaveBeenCalled();
    expect((await cli('company:set', ['--closing-day', '20'])).text).toContain('Nada a mudar');
    await cli('company:set', ['--closing-day', '15', '--yes']);
    expect((await company()).closingDay).toBe(15);
    // Os outros casos deste arquivo usam a empresa padrão.
    await setCompany(api.db, original);
  });

  it('lista suspeitas por período e conta no report:status', async () => {
    const s = await api.session();
    const real = api.config.now;
    api.config.now = () => new Date('2026-11-10T12:00:00Z');
    const entry = s.entry('clock_in', '2026-11-10T08:00', {
      clockSuspect: true,
      clockNote: 'recuou\n1 h',
    });
    await s.push(
      entry,
      { ...entry, payload: { ...entry.payload, localDatetime: '2026-11-10T07:00:00' } },
      s.entry('clock_in', '2026-11-10T08:30'),
      s.entry('break_start', '2026-11-10T09:00'),
      s.entry('break_end', '2026-11-10T13:00'),
    );
    api.config.now = real;
    const { text } = await cli('entries:suspicious', ['2026-11']);
    const mine = text.slice(text.indexOf(s.username));
    expect(mine).toContain('Relógio suspeito no computador: recuou 1 h');
    expect(mine).toContain('Reenvio do mesmo registro com outro conteúdo');
    expect(mine).toContain('Conflito: Já existe "Entrada"');
    expect(mine).toContain('Marcação no futuro');
    const count = async (reference: string) =>
      (await cli('report:status', [reference])).rows.find((r) => r['usuário'] === s.username)!
        .suspeitas;
    expect([await count('2026-11'), await count('2026-12')]).toEqual([3, 0]);
    expect((await cli('entries:suspicious', ['2026-12'])).text).not.toContain(s.username);
  });
});

describe('dispositivos', () => {
  it('trocar o principal rebaixa o anterior', async () => {
    const a = await api.session();
    const b = await api.session(a);
    await setDeviceStatus(api.db, b.deviceId, 'primary');
    const rows = await api.db.query(
      'select id, status from devices where user_id = $1 order by status',
      [a.id],
    );
    expect(rows).toEqual([
      { id: b.deviceId, status: 'primary' },
      { id: a.deviceId, status: 'secondary' },
    ]);
  });
});

describe('contas', () => {
  const create = (...extra: string[]) => {
    const username = `gestao.${randomUUID().slice(0, 8)}`;
    return cli('user:create', [
      ...['--name', 'Pessoa Nova', '--username', username.toUpperCase()],
      ...['--registration', '9', '--admission', '2026-01-05', ...extra],
    ]).then((result) => ({
      username,
      ...result,
      password: /^Senha inicial: (\S+)$/m.exec(result.text)![1]!,
    }));
  };

  it('nascem com uma senha inicial própria, que pede troca no primeiro acesso', async () => {
    const [a, b] = [await create(), await create()];
    expect(a.text).toContain(`Usuário: ${a.username}`);
    expect(a.password).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
    expect(a.password).not.toBe(b.password);
    const login = await api.login(a.username, randomUUID(), a.password).expect(403);
    expect(login.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const reset = await cli('user:reset-password', ['--username', a.username]);
    expect(reset.text).not.toContain(a.password);
    await api.login(a.username, randomUUID(), a.password).expect(401);
    const logs = await api.db.query<{ text: string }>(
      "select coalesce(detail::text, '') as text from audit_logs",
    );
    expect(logs.some((l) => l.text.includes(a.password))).toBe(false);
  });

  it('usuário precisa ser simples: sem espaço, acento ou arroba', async () => {
    for (const username of ['ana maria', 'érika', 'ana@empresa.com', '.ana', 'a'])
      await expect(
        cli('user:create', [
          ...['--name', 'X', '--username', username, '--registration', '1'],
          ...['--admission', '2026-01-05'],
        ]),
        username,
      ).rejects.toThrow('--username');
  });

  it('quem não bate ponto pode passar a bater; quem já bateu não some', async () => {
    const { username } = await create('--no-clock');
    const row = async () =>
      (await cli('user:list', [])).rows.find((r) => r['usuário'] === username)!;
    expect(await row()).toMatchObject({ papéis: 'não bate ponto', jornada: '-', início: '-' });
    await cli('user:set-clock', [
      ...['--username', username, '--clock', 'yes', '--tracking-start', '2027-01-16'],
    ]);
    expect(await row()).toMatchObject({ papéis: 'colaborador', início: '16/01/2027' });

    const s = await api.session();
    await s.push(s.entry('clock_in', '2026-11-10T08:00'));
    await expect(
      cli('user:set-clock', ['--username', s.username, '--clock', 'no']),
    ).rejects.toThrow('já tem registros');
  });
});

describe('setup:hr', () => {
  it('grava a senha só no arquivo e não cria a segunda conta', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'meu-ponto-setup-'));
    const own = await startApi();
    try {
      const run = async (username: string, file: string) => {
        const lines: string[] = [];
        const out = createOutput({ log: (l: string) => lines.push(l), table: () => {} });
        await commands['setup:hr']!.run(
          { db: own.db, config: own.config, out, confirm: async () => false },
          ['--name', 'Primeira RH', '--username', username, '--password-file', join(dir, file)],
        );
        return lines.join('\n');
      };
      const text = await run('primeira.rh', 'acesso.txt');
      const saved = readFileSync(join(dir, 'acesso.txt'), 'utf8');
      const password = /^Senha inicial: (\S+)$/m.exec(saved)![1]!;
      expect(saved).toContain('Usuário: primeira.rh');
      expect(text).not.toContain(password);
      const login = await own.login('primeira.rh', randomUUID(), password).expect(403);
      expect(login.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      const users = await own.db.query(
        `select tracks_time, registration, array(select role from user_roles r
           where r.user_id = u.id order by role) as roles from users u`,
      );
      expect(users).toEqual([{ tracks_time: true, registration: '', roles: ['hr', 'manager'] }]);

      await expect(run('segunda.rh', 'acesso.txt')).rejects.toThrow('já existe');
      expect(readFileSync(join(dir, 'acesso.txt'), 'utf8')).toBe(saved);
      await expect(run('segunda.rh', 'outro.txt')).rejects.toThrow('já é do RH');
      expect(existsSync(join(dir, 'outro.txt'))).toBe(false);
    } finally {
      await own.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('seed:demo', () => {
  it('é idempotente, permite entrar e recusa produção', async () => {
    const config = {
      ...api.config,
      databaseUrl: null,
      now: () => new Date('2026-12-28T12:00:00Z'),
    };
    expect((await seedDemo(api.db, config)).created).toBeGreaterThan(100);
    expect((await seedDemo(api.db, config)).created).toBe(0);
    const { id } = (
      await api.db.query<{ id: string }>('select id from users where username = $1', [
        DEMO_USERNAME,
      ])
    )[0]!;
    const login = await api.login(DEMO_USERNAME, id, DEMO_PASSWORD).expect(200);
    expect(login.body.deviceStatus).toBe('primary');
    const pulled = (
      await api.http().get('/sync/pull').set('Authorization', `Bearer ${login.body.accessToken}`)
    ).body as PullResponse;
    expect(pulled.adjustments.map((a) => a.request.status)).toEqual(['pending']);
    expect(cardOf(pulled).bank.initialMinutes).toBe(454);
    const refused = 'só roda no banco embutido';
    await expect(seedDemo(api.db, { ...config, production: true })).rejects.toThrow(refused);
    await expect(seedDemo(api.db, { ...config, databaseUrl: 'x' })).rejects.toThrow(refused);
  });
});

it('PGlite: segundo acesso à mesma pasta é recusado com explicação, e liberado ao fechar', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meuponto-'));
  const first = await openPglite(dir);
  await expect(openPglite(dir)).rejects.toThrow('encerre a API');
  await first.close();
  await (await openPglite(dir)).close();
  rmSync(dir, { recursive: true, force: true });
});
