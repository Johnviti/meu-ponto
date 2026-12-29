import { describe, expect, it } from 'vitest';
import type { TimeEntry } from '@meuponto/shared';
import { randomUUID } from 'node:crypto';
import { ANA, entryOf, Harness, payloads } from './helpers';

async function ready(local?: string) {
  const h = new Harness(local);
  h.open();
  await h.login();
  return h;
}

describe('marcação', () => {
  it('grava marcação e fila juntas, sem rede, e sobrevive a reabrir', async () => {
    const h = await ready();
    h.offline();
    h.clock.goTo('2026-12-14T08:01');
    const dashboard = h.core.journey.punch('clock_in');
    expect(dashboard).toMatchObject({
      workDate: '2026-12-14',
      journeyState: 'working',
      actions: ['break_start', 'clock_out'],
      expected: { start: '08:00', breakStart: '12:00', breakEnd: '13:00', end: '17:01' },
    });
    const [entry] = h.core.store.entries(ANA);
    expect(entry).toMatchObject({
      localDatetime: '2026-12-14T08:01:00',
      occurredAtUtc: '2026-12-14T11:01:00.000Z',
      timezone: 'America/Maceio',
      utcOffset: -180,
      clockSuspect: false,
    });
    expect(dashboard.period.syncStatus[entry!.id]).toBe('pending');

    const core = h.reopen();
    expect(core.store.entries(ANA)).toEqual([entry]);
    expect(core.sync.items()).toMatchObject([
      { id: entry!.id, status: 'pending', description: 'Entrada — 14/12/2026 08:01' },
    ]);
    expect(core.journey.dashboard().journeyState).toBe('working');
  });

  it('se a fila falhar, a marcação não fica gravada sozinha', async () => {
    const h = await ready();
    h.core.store.db.exec(
      "CREATE TRIGGER quebra BEFORE INSERT ON sync_queue BEGIN SELECT RAISE(ABORT, 'disco cheio'); END",
    );
    expect(() => h.core.journey.punch('clock_in')).toThrow('disco cheio');
    expect(h.core.store.entries(ANA)).toHaveLength(0);
  });

  it('duplo clique não gera duas marcações nem aciona o botão seguinte', async () => {
    const h = await ready();
    h.core.journey.punch('clock_in');
    h.clock.advance(200);
    expect(h.core.journey.punch('clock_in').journeyState).toBe('working');
    expect(() => h.core.journey.punch('break_start')).toThrow('Aguarde');
    expect(h.core.store.entries(ANA)).toHaveLength(1);
    h.clock.advance(5_000);
    expect(() => h.core.journey.punch('clock_in')).toThrow('Agora só é possível registrar');
    expect(h.core.store.entries(ANA)).toHaveLength(1);
  });

  it('saída depois da meia-noite fica na jornada de ontem', async () => {
    const h = await ready('2026-12-14T18:00');
    h.core.journey.punch('clock_in');
    h.clock.goTo('2026-12-15T01:00');
    expect(h.core.journey.dashboard()).toMatchObject({
      workDate: '2026-12-14',
      journeyState: 'working',
    });
    // Encerrada a jornada de ontem, a tela já passa para o dia de hoje.
    expect(h.core.journey.punch('clock_out')).toMatchObject({
      workDate: '2026-12-15',
      journeyState: 'not_started',
    });
    expect(h.core.store.entries(ANA).map((e) => e.workDate)).toEqual(['2026-12-14', '2026-12-14']);
  });

  it('previsão de saída acompanha entrada e almoço reais', async () => {
    const h = await ready();
    h.clock.goTo('2026-12-14T08:30');
    h.core.journey.punch('clock_in');
    h.clock.goTo('2026-12-14T12:10');
    expect(h.core.journey.punch('break_start').expected).toMatchObject({
      breakEnd: '13:10',
      end: '17:30',
    });
    h.clock.goTo('2026-12-14T12:55');
    expect(h.core.journey.punch('break_end').expected.end).toBe('17:15');
  });

  it('quem perde o horário do almoço começa a contá-lo quando marcar', async () => {
    const h = await ready();
    h.clock.goTo('2026-12-14T08:00');
    h.core.journey.punch('clock_in');
    h.clock.goTo('2026-12-14T14:20');
    expect(h.core.journey.dashboard().actions[0]).toBe('break_start');
    expect(h.core.journey.punch('break_start')).toMatchObject({
      journeyState: 'on_break',
      actions: ['break_end'],
      expected: { breakEnd: '15:20', end: '17:00' },
    });
    h.clock.goTo('2026-12-14T15:20');
    expect(h.core.journey.punch('break_end')).toMatchObject({
      actions: ['clock_out'],
      expected: { end: '17:00' },
    });
    h.clock.goTo('2026-12-14T17:00');
    expect(h.core.journey.punch('clock_out').today).toMatchObject({
      status: 'complete',
      workedMinutes: 480,
      breakMinutes: 60,
      balanceMinutes: 0,
      occurrences: [],
    });
  });

  it('sinaliza relógio alterado sem mudar o horário', async () => {
    const h = await ready();
    h.clock.tamper(-30 * 60_000);
    h.core.journey.punch('clock_in');
    const [entry] = h.core.store.entries(ANA);
    expect(entry).toMatchObject({ localDatetime: '2026-12-14T07:28:00', clockSuspect: true });
    expect(entry!.clockNote).toBe('Relógio atrasado 30 min em relação ao servidor.');
    await h.idle();
    h.clock.advance(60_000);
    h.clock.tamper(-10 * 60_000);
    h.core.journey.punch('break_start');
    expect(h.core.store.entries(ANA)[0]!.clockNote).toContain(
      'Horário anterior ao da última marcação.',
    );
  });

  it('compara com o relógio monotônico mesmo sem nunca falar com o servidor', async () => {
    const h = await ready();
    h.offline();
    h.reopen();
    h.clock.tamper(10 * 60_000);
    h.core.journey.punch('clock_in');
    expect(h.core.store.entries(ANA)[0]!.clockNote).toBe(
      'Relógio adiantado 10 min durante a execução.',
    );
  });

  it('o banco recusa apagar, alterar ou substituir marcações e assinaturas', async () => {
    const h = await ready();
    h.core.journey.punch('clock_in');
    const { db } = h.core.store;
    const [entry] = h.core.store.entries(ANA);
    expect(() => db.exec('DELETE FROM time_entries')).toThrow('não podem ser apagadas');
    expect(() => db.exec("UPDATE time_entries SET local_datetime = '2026-12-14T07:00:00'")).toThrow(
      'não podem ser alteradas',
    );
    db.exec(
      `INSERT OR REPLACE INTO time_entries SELECT id, user_id, device_id, 'clock_out', work_date, occurred_at_utc,
       local_datetime, timezone, utc_offset, source, adjusts_entry_id, clock_suspect, clock_note, created_at, NULL, NULL, is_void FROM time_entries`,
    );
    expect(h.core.store.entries(ANA)).toEqual([entry]);
    expect(() => db.exec('DELETE FROM sync_queue')).toThrow('não sincronizados');
    db.exec(
      `INSERT INTO report_signatures VALUES ('x', '${ANA}', 'd', '2026-12', 'a', 'b', 'h', 's', 't', 'u', 'l', 'z', 0, NULL, NULL)`,
    );
    expect(() => db.exec('DELETE FROM report_signatures')).toThrow('não podem ser apagadas');
    expect(() => db.exec("UPDATE report_signatures SET report_hash = 'y'")).toThrow(
      'não podem ser alteradas',
    );
  });
});

describe('ajustes', () => {
  it('valida dono, horário futuro, duplicidade e jornada que vira o dia', async () => {
    const h = await ready('2026-12-14T18:00');
    h.server.add({ kind: 'time_entry', payload: entryOf(ANA, '2026-12-11T20:00') });
    await h.core.sync.syncNow();
    const [entry] = h.core.store.entries(ANA);
    const reason = 'Esqueci de registrar';
    const { create } = h.core.adjustments;

    expect(
      create({
        kind: 'inclusion',
        workDate: '2026-12-11',
        eventType: 'clock_out',
        requestedTime: '02:00',
        reason,
      }),
    ).toMatchObject({
      workDate: '2026-12-11',
      requestedLocalDatetime: '2026-12-12T02:00:00',
      status: 'pending',
    });
    expect(() =>
      create({
        kind: 'inclusion',
        workDate: '2026-12-11',
        eventType: 'clock_out',
        requestedTime: '03:00',
        reason,
      }),
    ).toThrow('em aberto');
    expect(() =>
      create({
        kind: 'inclusion',
        workDate: '2026-12-11',
        eventType: 'break_start',
        requestedTime: '19:00',
        reason,
      }),
    ).toThrow('anterior ao da entrada');
    expect(() =>
      create({
        kind: 'inclusion',
        workDate: '2026-12-14',
        eventType: 'clock_in',
        requestedTime: '18:30',
        reason,
      }),
    ).toThrow('ainda não chegou');
    expect(() =>
      create({
        kind: 'correction',
        timeEntryId: entryOf(ANA, '2026-12-11T08:00').id,
        requestedTime: '08:00',
        reason,
      }),
    ).toThrow('não encontrada');
    expect(() =>
      create({ kind: 'justification', workDate: '2026-12-10', reason: '  oi ' }),
    ).toThrow();
    expect(
      create({ kind: 'correction', timeEntryId: entry!.id, requestedTime: '19:45', reason }),
    ).toMatchObject({ eventType: 'clock_in', requestedLocalDatetime: '2026-12-11T19:45:00' });
    expect(h.core.journey.dashboard().daysToFix).toEqual([]);
  });

  const reason = 'Esqueci de registrar';

  /** Dia 14/12 só com as marcações dadas, visto na tarde do dia 15. */
  async function dayWith(...punches: [string, TimeEntry['eventType']][]) {
    const h = await ready('2026-12-15T15:00');
    for (const [time, eventType] of punches)
      h.server.add({
        kind: 'time_entry',
        payload: entryOf(ANA, `2026-12-14T${time}`, { eventType }),
      });
    await h.core.sync.syncNow();
    const include = (eventType: TimeEntry['eventType'], requestedTime: string) =>
      h.core.adjustments.create({
        kind: 'inclusion',
        workDate: '2026-12-14',
        eventType,
        requestedTime,
        reason,
      }).requestedLocalDatetime;
    const correct = (timeEntryId: string, requestedTime: string) =>
      h.core.adjustments.create({ kind: 'correction', timeEntryId, requestedTime, reason });
    const remove = (timeEntryId: string) =>
      h.core.adjustments.create({ kind: 'removal', timeEntryId, reason });
    return { h, include, correct, remove, entries: h.core.store.entries(ANA) };
  }

  it('correção pendente da entrada vale como início para incluir o almoço', async () => {
    const { include, correct, entries } = await dayWith(
      ['13:05', 'clock_in'],
      ['17:00', 'clock_out'],
    );
    expect(() => include('break_start', '12:00')).toThrow('anterior ao da entrada');
    correct(entries[0]!.id, '08:00');
    expect(include('break_start', '12:00')).toBe('2026-12-14T12:00:00');
    expect(include('break_end', '13:00')).toBe('2026-12-14T13:00:00');
  });

  it('entrada noturna corrigida para a manhã mantém o almoço no mesmo dia', async () => {
    const { include, correct, entries } = await dayWith(['20:05', 'clock_in']);
    correct(entries[0]!.id, '08:00');
    expect(include('break_start', '12:00')).toBe('2026-12-14T12:00:00');
  });

  it('turno noturno sem marcação: a saída acompanha a entrada pendente', async () => {
    const { include } = await dayWith();
    expect(include('clock_in', '22:00')).toBe('2026-12-14T22:00:00');
    expect(include('clock_out', '05:00')).toBe('2026-12-15T05:00:00');
  });

  it('entrada duplicada: a que tem anulação pendente não serve de início', async () => {
    const { include, remove, entries } = await dayWith(
      ['07:00', 'clock_in'],
      ['22:00', 'clock_in'],
    );
    // Sem saber qual vale, a saída às 05:00 serve para a das 22:00.
    remove(entries[0]!.id);
    expect(include('break_start', '02:00')).toBe('2026-12-15T02:00:00');
    expect(() => include('clock_out', '21:00')).toThrow('anterior ao da entrada');

    const other = await dayWith(['08:00', 'clock_in'], ['13:05', 'clock_in']);
    other.correct(other.entries[1]!.id, '13:00');
    expect(other.include('break_start', '12:00')).toBe('2026-12-14T12:00:00');
  });

  it('anulação: valida, envia e tira a marcação do cálculo quando aprovada', async () => {
    const { h, remove, entries } = await dayWith(
      ['08:00', 'clock_in'],
      ['08:20', 'clock_in'],
      ['12:00', 'clock_out'],
    );
    const duplicate = entries[1]!;
    expect(() => remove(entryOf(ANA, '2026-12-14T08:00').id)).toThrow('não encontrada');
    h.offline();
    const request = remove(duplicate.id);
    expect(request).toMatchObject({
      kind: 'removal',
      timeEntryId: duplicate.id,
      eventType: 'clock_in',
      requestedLocalDatetime: null,
      status: 'pending',
    });
    expect(() => remove(duplicate.id)).toThrow('em aberto');
    expect(h.core.sync.items()).toMatchObject([
      { description: 'Anulação de entrada — 14/12/2026 08:20' },
    ]);
    h.backOnline();
    await h.core.sync.syncNow();
    expect(payloads.adjustments(h.server)).toEqual([request]);

    const voided = {
      ...duplicate,
      id: randomUUID(),
      source: 'adjustment' as const,
      adjustsEntryId: duplicate.id,
      isVoid: true,
    };
    h.server.add({ kind: 'time_entry', payload: voided });
    h.server.add({ kind: 'adjustment_request', payload: { ...request, status: 'approved' } });
    await h.core.sync.syncNow();
    expect(h.reopen().store.entry(ANA, voided.id)).toEqual(voided);
    const day = h.core.history.period('2026-12').report.days.find((d) => d.date === '2026-12-14')!;
    expect([
      day.status,
      day.workedMinutes,
      day.entries.length,
      day.effectiveEntryIds.length,
    ]).toEqual(['complete', 240, 4, 2]);
    expect(h.core.history.csv('2026-12')).toContain('14/12/2026;Completo;08:00;;;12:00;04:00;');
    expect(() =>
      h.core.adjustments.create({ kind: 'removal', timeEntryId: duplicate.id, reason }),
    ).toThrow('anulada');
    expect(() =>
      h.core.adjustments.create({ kind: 'removal', timeEntryId: voided.id, reason }),
    ).toThrow('anulada');
  });

  it('aponta dias com marcação esquecida', async () => {
    const h = await ready();
    h.core.journey.punch('clock_in');
    h.clock.goTo('2026-12-15T08:00');
    expect(h.core.journey.dashboard()).toMatchObject({
      workDate: '2026-12-15',
      daysToFix: ['2026-12-14'],
    });
  });
});
