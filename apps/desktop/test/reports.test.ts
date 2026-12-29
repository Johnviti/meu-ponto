import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { reportCsv } from '../electron/core/csv';
import { ANA, entryOf, Harness, PASSWORD, payloads } from './helpers';

/** Período 2026-12 (16/11 a 15/12) encerrado, com o dia 14/12 trabalhado. */
async function closedPeriod() {
  const h = new Harness('2026-12-14T07:58');
  h.open();
  await h.login();
  await h.workDay('2026-12-14');
  h.clock.goTo('2026-12-16T09:00');
  return h;
}

const sign = (h: Harness, password = PASSWORD, hash = h.core.reports.get('2026-12').hash) =>
  h.core.reports.sign({ reference: '2026-12', hash, password });

describe('cartão e assinatura', () => {
  it('lista do período atual até a implantação', async () => {
    const h = await closedPeriod();
    expect(h.core.reports.list().map((i) => [i.period.reference, i.status])).toEqual([
      ['2027-01', 'open'],
      ['2026-12', 'awaiting_signature'],
    ]);
    expect(h.core.journey.dashboard().reportsToSign).toHaveLength(1);
    expect(() => h.core.reports.get('2026-11')).toThrow('Não há cartão');
    expect(() => h.core.reports.get('2027-02')).toThrow('Não há cartão');
  });

  it('assina offline, uma vez só, e envia depois das marcações anteriores', async () => {
    const h = await closedPeriod();
    h.offline();
    h.core.journey.punch('clock_in');
    const detail = h.core.reports.get('2026-12');
    const clicks = await Promise.allSettled([sign(h), sign(h)]);
    expect(clicks.filter((c) => c.status === 'fulfilled')).toMatchObject([
      { value: { status: 'signed', signatureSyncStatus: 'pending' } },
    ]);
    expect(clicks.filter((c) => c.status === 'rejected')).toMatchObject([
      { reason: { code: 'ALREADY_SIGNED' } },
    ]);
    h.reopen();
    expect(h.core.reports.get('2026-12')).toMatchObject({
      status: 'signed',
      signature: { reportHash: detail.hash },
    });

    const sent = h.server.pushes().length;
    h.backOnline();
    await h.core.sync.syncNow();
    expect(
      h.server
        .pushes()
        .slice(sent)
        .map((b) => b.map((o) => o.kind)),
    ).toEqual([['time_entry'], ['report_signature']]);
    expect(h.core.reports.get('2026-12').signatureSyncStatus).toBe('synced');
    expect(payloads.signatures(h.server)[0]!.reportSnapshot).toContain('"reference":"2026-12"');
  });

  it('não envia a assinatura enquanto algo anterior estiver na fila', async () => {
    const h = await closedPeriod();
    h.offline();
    h.core.adjustments.create({
      kind: 'justification',
      workDate: '2026-12-10',
      reason: 'Consulta médica',
    });
    await sign(h);
    h.backOnline();
    // O servidor recusa a solicitação sozinha com 400: ela fica em nova tentativa.
    const { fetch } = h.server;
    h.reopen({
      fetch: async (url, init) => {
        if (url.endsWith('/sync/push') && String(init.body).includes('adjustment_request'))
          return new Response(JSON.stringify({ code: 'X', message: 'Falhou.' }), { status: 400 });
        return fetch(url, init);
      },
    });
    await h.core.sync.request();
    expect(h.core.sync.items().map((i) => [i.kind, i.status])).toEqual([
      ['adjustment_request', 'retry'],
      ['report_signature', 'pending'],
    ]);
    expect(payloads.signatures(h.server)).toHaveLength(0);
  });

  it('senha errada não assina e bloqueia após 5 tentativas', async () => {
    const h = await closedPeriod();
    for (let i = 0; i < 5; i++)
      await expect(sign(h, 'errada')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(sign(h)).rejects.toThrow('Aguarde');
    h.reopen();
    await expect(sign(h)).rejects.toThrow('Aguarde');
    h.clock.advance(5 * 60_000 + 1);
    expect((await sign(h)).status).toBe('signed');
  });

  it('recusa período aberto e cartão que mudou desde a visualização', async () => {
    const h = await closedPeriod();
    const open = h.core.reports.get('2027-01');
    await expect(
      h.core.reports.sign({ reference: '2027-01', hash: open.hash, password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'PERIOD_OPEN' });
    const { hash } = h.core.reports.get('2026-12');
    h.core.adjustments.create({
      kind: 'justification',
      workDate: '2026-12-10',
      reason: 'Consulta médica',
    });
    await expect(sign(h, PASSWORD, hash)).rejects.toMatchObject({ code: 'REPORT_CHANGED' });
  });

  it('jornada que passa da meia-noite no último dia mantém o período aberto', async () => {
    const h = new Harness('2026-12-15T20:00');
    h.open();
    await h.login();
    h.core.journey.punch('clock_in');
    h.clock.goTo('2026-12-16T01:00');
    expect(h.core.reports.get('2026-12').status).toBe('open');
    expect(h.core.journey.dashboard()).toMatchObject({
      workDate: '2026-12-15',
      today: { status: 'in_progress', workedMinutes: 300 },
      reportsToSign: [],
      daysToFix: [],
    });
    h.core.journey.punch('clock_out');
    expect(h.core.reports.get('2026-12').status).toBe('awaiting_signature');
  });

  it('ajuste aprovado no servidor deixa a assinatura desatualizada e permite assinar de novo', async () => {
    const h = await closedPeriod();
    const [start] = h.core.store.entries(ANA);
    const request = h.core.adjustments.create({
      kind: 'correction',
      timeEntryId: start!.id,
      requestedTime: '07:30',
      reason: 'Comecei mais cedo',
    });
    expect(h.core.reports.get('2026-12').warnings).toHaveLength(2);
    await sign(h);
    await h.idle();

    h.server.add({
      kind: 'adjustment_request',
      payload: {
        ...request,
        status: 'approved',
        reviewedBy: 'Gestor',
        reviewedAt: '2026-12-16T13:00:00.000Z',
      },
    });
    h.server.add({
      kind: 'time_entry',
      payload: entryOf(ANA, '2026-12-14T07:30', {
        source: 'adjustment',
        adjustsEntryId: start!.id,
      }),
    });
    await h.core.sync.syncNow();
    const after = h.core.reports.get('2026-12');
    expect(after).toMatchObject({ status: 'outdated', warnings: [] });
    const day = after.report.days.find((d) => d.date === '2026-12-14')!;
    expect([day.workedMinutes, day.entries.length, day.adjustments[0]!.status]).toEqual([
      510,
      5,
      'approved',
    ]);
    expect(h.core.journey.dashboard().reportsToSign).toMatchObject([{ status: 'outdated' }]);
    expect((await sign(h)).status).toBe('signed');
    expect(h.core.store.db.all('SELECT id FROM report_signatures')).toHaveLength(2);
  });

  it('assinatura recusada pelo servidor deixa de valer', async () => {
    const h = await closedPeriod();
    h.offline();
    const { signature } = await sign(h);
    h.server.verdicts.set(signature!.id, { status: 'rejected', reason: 'Período desconhecido.' });
    h.backOnline();
    await h.core.sync.syncNow();
    expect(h.core.reports.get('2026-12').status).toBe('awaiting_signature');
    expect(h.core.sync.items()).toMatchObject([{ kind: 'report_signature', status: 'rejected' }]);
  });
});

describe('ordem e cache das assinaturas', () => {
  const justify = (h: Harness, workDate: string) =>
    h.core.adjustments.create({ kind: 'justification', workDate, reason: 'Consulta médica' });

  it('vale a última gravada, mesmo com o relógio adiantado na anterior', async () => {
    const h = await closedPeriod();
    h.clock.tamper(3 * 86_400_000);
    await sign(h);
    await h.idle();
    h.clock.tamper(-3 * 86_400_000);
    justify(h, '2026-12-10');
    expect(h.core.reports.get('2026-12').status).toBe('outdated');
    const { signature, status } = await sign(h);
    expect(status).toBe('signed');
    await h.idle();
    expect(h.core.reports.get('2026-12')).toMatchObject({
      status: 'signed',
      signature: { id: signature!.id },
    });

    const other = new Harness('2026-12-16T09:00');
    other.open({ fetch: h.server.fetch });
    await other.login();
    expect(other.core.reports.get('2026-12')).toMatchObject({
      status: 'signed',
      signature: { id: signature!.id },
    });
  });

  it('assinatura local ainda não enviada é mais nova que a baixada de outro computador', async () => {
    const h = await closedPeriod();
    h.offline();
    const { signature } = await sign(h);
    h.server.add({
      kind: 'report_signature',
      payload: {
        ...signature!,
        id: randomUUID(),
        signedAtUtc: '2026-12-30T12:00:00.000Z',
        reportHash: 'a'.repeat(64),
      },
    });
    h.server.online = true;
    h.networkUp = true;
    await h.core.sync.pull(h.core.session.current()!);
    expect(h.core.reports.get('2026-12')).toMatchObject({
      status: 'signed',
      signature: { id: signature!.id },
    });
  });

  it('solicitação feita depois não ultrapassa a assinatura; marcação nova não espera', async () => {
    const h = await closedPeriod();
    h.offline();
    await sign(h);
    justify(h, '2026-12-10');
    h.core.journey.punch('clock_in');
    const { fetch } = h.server;
    let refuse = true;
    h.reopen({
      fetch: async (url, init) =>
        refuse && url.endsWith('/sync/push') && String(init.body).includes('report_signature')
          ? new Response(JSON.stringify({ code: 'X', message: 'Falhou.' }), { status: 400 })
          : fetch(url, init),
    });
    h.backOnline();
    const from = h.server.stored().length;
    const sent = () =>
      h.server
        .stored()
        .slice(from)
        .map((s) => s.operation.kind);
    await h.core.sync.request();
    expect(sent()).toEqual(['time_entry']);
    refuse = false;
    await h.core.sync.syncNow();
    expect(sent()).toEqual(['time_entry', 'report_signature', 'adjustment_request']);
    expect(h.core.sync.state()).toMatchObject({ pendingCount: 0, problemCount: 0 });
  });

  it('relógio que avança e volta não deixa assinar período aberto', async () => {
    const h = new Harness('2026-12-14T09:00');
    h.open();
    await h.login();
    h.clock.tamper(3 * 86_400_000);
    const { hash, status } = h.core.reports.get('2026-12');
    expect(status).toBe('awaiting_signature');
    h.clock.tamper(-3 * 86_400_000);
    expect(h.core.reports.get('2026-12').status).toBe('open');
    await expect(sign(h, PASSWORD, hash)).rejects.toMatchObject({ code: 'PERIOD_OPEN' });
  });

  it('assinatura contestada ou recusada deixa de ser problema quando outra a supera', async () => {
    const h = await closedPeriod();
    const verdicts = [
      ['rejected', '2026-12-10'],
      ['conflict', '2026-12-09'],
    ] as const;
    for (const [status, workDate] of verdicts) {
      h.offline();
      const { signature } = await sign(h);
      h.server.verdicts.set(signature!.id, { status, reason: 'O cartão difere.' });
      h.backOnline();
      await h.core.sync.syncNow();
      expect(h.core.sync.state().problemCount).toBe(1);
      expect(h.core.sync.items()).toMatchObject([{ id: signature!.id, status }]);
      justify(h, workDate);
      await h.idle();
      expect(h.core.sync.state().problemCount).toBe(1);
    }
    expect((await sign(h)).status).toBe('signed');
    await h.idle();
    expect(h.core.sync.state()).toMatchObject({ pendingCount: 0, problemCount: 0 });
    expect(h.core.sync.items()).toEqual([]);

    const other = new Harness('2026-12-16T09:00');
    other.open({ fetch: h.server.fetch });
    await other.login();
    expect(other.core.sync.state().problemCount).toBe(0);
  });
});

describe('conflito de assinatura', () => {
  it('mostra o motivo que chega só pelo pull, também de outro computador', async () => {
    const h = await closedPeriod();
    const { signature } = await sign(h);
    await h.idle();
    expect(h.core.sync.items()).toEqual([]);
    h.server.stored('report_signature')[0]!.conflictReason = 'O cartão difere.';
    // Outro computador: banco vazio, mesma conta.
    const other = new Harness('2026-12-16T09:00');
    other.open({ fetch: h.server.fetch });
    await other.login();
    expect(other.core.sync.items()).toMatchObject([
      { id: signature!.id, status: 'conflict', lastError: 'O cartão difere.' },
    ]);
    expect(other.core.sync.state().problemCount).toBe(1);

    h.core.store.db.exec('UPDATE accounts SET cursor = NULL');
    await h.core.sync.syncNow();
    expect(h.core.sync.items()).toMatchObject([
      {
        id: signature!.id,
        kind: 'report_signature',
        status: 'conflict',
        lastError: 'O cartão difere.',
      },
    ]);
    expect(h.core.reports.get('2026-12').signatureSyncStatus).toBe('conflict');
  });
});

describe('CSV', () => {
  it('usa BOM e ";", e neutraliza fórmulas', async () => {
    const h = await closedPeriod();
    h.core.adjustments.create({
      kind: 'justification',
      workDate: '2026-12-10',
      reason: '=HYPERLINK("http://x";"y")',
    });
    const csv = h.core.history.csv('2026-12');
    expect(csv.startsWith('\uFEFFData;Situação;')).toBe(true);
    expect(csv).toContain('14/12/2026;Completo;08:00;12:00;13:00;17:00;08:00;08:00;00:00;;\r\n');
    expect(csv).toContain(`"'=HYPERLINK(""http://x"";""y"")"`);
    const { report } = h.core.history.period('2026-12');
    report.days[0]!.exception = {
      id: randomUUID(),
      date: report.days[0]!.date,
      kind: 'holiday',
      label: 'A;B',
    };
    expect(reportCsv(report)).toContain('"Ausência (A;B)"');
  });
});

describe('lembretes', () => {
  it('avisa antes de cada marcação pendente, uma vez por dia, mesmo reiniciando', async () => {
    const h = new Harness('2026-12-14T07:44');
    h.open();
    await h.login();
    expect(h.core.takeReminders()).toEqual([]);
    h.clock.goTo('2026-12-14T07:45');
    expect(h.core.takeReminders()).toMatchObject([{ title: 'Entrada em 15 min', route: '/' }]);
    expect(h.core.takeReminders()).toEqual([]);
    expect(h.reopen().takeReminders()).toEqual([]);
    h.clock.goTo('2026-12-14T08:20');
    expect(h.core.takeReminders()).toMatchObject([{ title: 'Marcação pendente' }]);
    h.core.journey.punch('clock_in');
    await h.idle();
    h.clock.goTo('2026-12-14T12:03');
    expect(h.core.takeReminders()).toMatchObject([{ title: 'Hora do almoço' }]);
    h.core.journey.punch('break_start');
    h.clock.goTo('2026-12-14T13:00');
    h.core.journey.punch('break_end');
    await h.idle();
    // Entrou 20 minutos depois e almoçou em 57: a saída prevista acompanha.
    h.clock.goTo('2026-12-14T17:01');
    expect(h.core.takeReminders()).toEqual([]);
    h.clock.goTo('2026-12-14T17:02');
    expect(h.core.takeReminders()).toMatchObject([{ title: 'Saída em 15 min' }]);
    expect(h.core.store.entries(ANA)).toHaveLength(3);
  });

  it('sem almoço marcado, lembra do almoço e só no fim do dia da saída', async () => {
    const h = new Harness('2026-12-14T08:00');
    h.open();
    await h.login();
    h.core.journey.punch('clock_in');
    await h.idle();
    h.clock.goTo('2026-12-14T14:20');
    expect(h.core.takeReminders()).toMatchObject([
      {
        title: 'Marcação pendente',
        body: 'Almoço previsto para 12:00. Ele começa a contar quando você marcar.',
      },
    ]);
    h.clock.goTo('2026-12-14T16:44');
    expect(h.core.takeReminders()).toEqual([]);
    h.clock.goTo('2026-12-14T16:45');
    expect(h.core.takeReminders()).toMatchObject([
      {
        title: 'Saída em 15 min',
        body: 'Saída prevista para 17:00. Você ainda não registrou o almoço.',
      },
    ]);
    h.clock.goTo('2026-12-14T17:20');
    expect(h.core.takeReminders()).toMatchObject([
      { body: 'Saída prevista para 17:00. Falta registrar a saída e o almoço.' },
    ]);
  });

  it('almoço e saída vencidos juntos viram um aviso só', async () => {
    const h = new Harness('2026-12-14T06:00');
    h.open();
    await h.login();
    h.core.journey.punch('clock_in');
    await h.idle();
    // Entrou às 6h: a saída prevista (15:00) cai dentro do aviso de almoço esquecido.
    h.clock.goTo('2026-12-14T14:50');
    expect(h.core.takeReminders()).toMatchObject([
      { title: 'Saída em 10 min', body: expect.stringContaining('não registrou o almoço') },
    ]);
  });

  it('fica em silêncio no fim de semana e com notificações desligadas', async () => {
    const h = new Harness('2026-12-12T07:58');
    h.open();
    await h.login();
    expect(h.core.takeReminders()).toEqual([]);
    h.clock.goTo('2026-12-14T07:58');
    h.core.settings.update({ notificationsEnabled: false });
    expect(h.core.takeReminders()).toEqual([]);
  });

  it('depois de uma hora sem conseguir enviar, pede para conectar à internet', async () => {
    const h = new Harness('2026-12-14T08:00');
    h.open();
    await h.login();
    h.offline();
    h.core.journey.punch('clock_in');
    h.clock.goTo('2026-12-14T08:59');
    expect(h.core.takeReminders()).toEqual([]);
    h.clock.goTo('2026-12-14T09:01');
    const [reminder] = h.core.takeReminders();
    expect(reminder).toMatchObject({ key: 'sync', route: '/sincronizacao' });
    expect(reminder!.body).toContain('só neste computador. Conecte-se à internet');
  });

  it('avisa do cartão a assinar e de pendência antiga, com a rota certa', async () => {
    const h = await closedPeriod();
    h.offline();
    h.core.journey.punch('clock_in');
    expect(h.core.takeReminders().map((r) => r.route)).toEqual(['/cartoes/2026-12']);
    h.clock.goTo('2026-12-17T10:00');
    expect(
      h.core
        .takeReminders()
        .map((r) => r.route)
        .sort(),
    ).toEqual(['/', '/cartoes/2026-12', '/historico', '/sincronizacao']);
  });
});
