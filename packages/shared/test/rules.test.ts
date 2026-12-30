import { describe, expect, it } from 'vitest';
import {
  formatCnpj,
  isCnpj,
  nationalHolidays,
  availableActions, bankDue, bankDueState, buildMonthlyReport, canonicalReportJson, effectiveEntries, formatMinutes, isBreakPending, journeyState, localDateTimeSchema, localToUtc,
  periodForDate, periodOf, resolveWorkDate, summarizeDay, toLocal, type EventType, type RemoteConfig, type TimeEntry,
} from '../src/index.js';

const U = '11111111-1111-4111-8111-111111111111';
let n = 0;
const entry = (eventType: EventType, local: string, extra: Partial<TimeEntry> = {}): TimeEntry => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, userId: U, deviceId: U, eventType,
  workDate: local.slice(0, 10), occurredAtUtc: localToUtc(`${local}:00`, 'America/Maceio').occurredAtUtc,
  localDatetime: `${local}:00`, timezone: 'America/Maceio', utcOffset: -180, source: 'manual', adjustsEntryId: null, isVoid: false,
  clockSuspect: false, clockNote: null, createdAt: localToUtc(`${local}:00`, 'America/Maceio').occurredAtUtc, ...extra,
});
const day = (date: string, times: string[]) => {
  const types: EventType[] = times.length === 2 ? ['clock_in', 'clock_out'] : ['clock_in', 'break_start', 'break_end', 'clock_out'];
  return times.map((t, i) => entry(types[i]!, `${date}T${t}`));
};
const config: RemoteConfig = {
  company: { name: 'Empresa', document: '00', address: '', closingDay: 15 },
  user: { id: U, name: 'Ana', username: 'ana', registration: '1', jobTitle: '', department: '', admissionDate: '2026-01-01', trackingStartDate: '2026-11-03', openingBankMinutes: 454 },
  schedules: [{ id: U, code: '01', workDays: [1, 2, 3, 4, 5], expectedStart: '08:00', expectedBreakStart: '12:00', expectedBreakEnd: '13:00', expectedEnd: '17:00', timezone: 'America/Maceio', version: 1, effectiveFrom: '2026-01-01', tolerancePerPunchMinutes: 5, toleranceDailyMinutes: 10 }],
  exceptions: [{ id: U, date: '2026-11-20', kind: 'holiday', label: 'Consciência Negra' }],
};
const sum = (date: string, entries: TimeEntry[], today = '2026-12-28', nowLocal?: string) =>
  summarizeDay({ date, today, trackingStartDate: '2026-11-03', schedules: config.schedules, exceptions: config.exceptions, entries, adjustments: [], ...(nowLocal ? { nowLocal } : {}) });

describe('períodos', () => {
  it('fecha no dia 15 e vira o ano', () => {
    expect(periodOf('2026-11', 15)).toEqual({ reference: '2026-11', start: '2026-10-16', end: '2026-11-15' });
    expect(periodForDate('2026-12-28', 15)).toEqual({ reference: '2027-01', start: '2026-12-16', end: '2027-01-15' });
    expect(periodOf('2028-02', 0)).toEqual({ reference: '2028-02', start: '2028-02-01', end: '2028-02-29' });
  });
});

describe('datas', () => {
  it('converte fuso nos dois sentidos', () => {
    expect(toLocal(new Date('2026-12-28T17:51:18.500Z'), 'America/Maceio')).toEqual({ localDatetime: '2026-12-28T14:51:18', utcOffset: -180 });
    expect(localToUtc('2026-12-28T14:51:18', 'America/Maceio')).toEqual({ occurredAtUtc: '2026-12-28T17:51:18.000Z', utcOffset: -180 });
  });
  it('formata minutos', () => { expect(formatMinutes(529)).toBe('08:49'); expect(formatMinutes(-11)).toBe('-00:11'); });
});

describe('estado da jornada', () => {
  it('segue a sequência', () => {
    const d = day('2026-11-10', ['08:00', '12:00', '13:00', '17:00']);
    expect([0, 1, 2, 3, 4].map((k) => journeyState(d.slice(0, k)))).toEqual(['not_started', 'working', 'on_break', 'working', 'closed']);
    expect([0, 1, 2, 3, 4].map((k) => availableActions(d.slice(0, k)))).toEqual([['clock_in'], ['break_start', 'clock_out'], ['break_end'], ['clock_out'], []]);
  });
  it('cobra o almoço só depois da entrada e em dia com almoço previsto', () => {
    const d = day('2026-11-10', ['08:00', '14:20', '15:20', '18:00']);
    const pending = (k: number, breakStart: string | null, breakEnd: string | null) =>
      isBreakPending(availableActions(d.slice(0, k)), { breakStart, breakEnd });
    expect([0, 1, 2, 3, 4].map((k) => pending(k, '12:00', '13:00'))).toEqual([false, true, false, false, false]);
    expect(pending(1, null, null)).toBe(false);
    expect(pending(1, '12:00', '12:00')).toBe(false);
  });
  it('mantém a jornada após a meia-noite, mas não uma esquecida', () => {
    const late = [entry('clock_in', '2026-11-10T18:00')];
    expect(resolveWorkDate('2026-11-11T01:00:00', late)).toBe('2026-11-10');
    expect(resolveWorkDate('2026-11-11T08:00:00', [entry('clock_in', '2026-11-10T08:00')])).toBe('2026-11-11');
  });
  it('ajuste substitui o original sem apagá-lo', () => {
    const original = entry('clock_in', '2026-11-10T09:00');
    const fix = entry('clock_in', '2026-11-10T08:00', { source: 'adjustment', adjustsEntryId: original.id });
    expect(effectiveEntries([original, fix])).toEqual([fix]);
    expect(sum('2026-11-10', [original, fix]).entries).toHaveLength(2);
  });
});

describe('ajustes', () => {
  const at = (s: string) => ({ createdAt: `2026-11-12T${s}:00.000Z`, source: 'adjustment' as const, workDate: '2026-11-10' });
  it('anular a duplicada devolve o saldo do dia', () => {
    const base = day('2026-11-10', ['08:00', '12:00', '13:00', '19:00']);
    const dup = entry('clock_in', '2026-11-10T12:55');
    expect(sum('2026-11-10', [...base, dup]).status).toBe('inconsistent');
    const fixed = sum('2026-11-10', [...base, dup, entry('clock_in', '2026-11-10T12:55', { ...at('10:00'), adjustsEntryId: dup.id, isVoid: true })]);
    expect([fixed.status, fixed.balanceMinutes, fixed.entries.length]).toEqual(['complete', 120, 6]);
  });
  it('só um ajuste vale por marcação original, mesmo encadeado', () => {
    const out = entry('clock_out', '2026-11-10T17:00');
    const a = entry('clock_out', '2026-11-10T17:10', { ...at('10:00'), adjustsEntryId: out.id });
    const b = entry('clock_out', '2026-11-10T17:30', { ...at('11:00'), adjustsEntryId: a.id });
    const c = entry('clock_out', '2026-11-10T17:20', { ...at('12:00'), adjustsEntryId: out.id });
    expect(effectiveEntries([b, c, out, a])).toEqual([c]);
    expect(effectiveEntries([out, a, b])).toEqual([b]);
  });
});

describe('cálculo do dia', () => {
  it('tolera até 5 min por marcação e 10 no dia', () => {
    expect(sum('2026-11-10', day('2026-11-10', ['08:04', '12:00', '13:00', '17:05'])).balanceMinutes).toBe(0);
    expect(sum('2026-11-10', day('2026-11-10', ['08:06', '12:00', '13:00', '17:00'])).occurrences).toEqual([{ kind: 'late_entry', minutes: -6 }]);
    expect(sum('2026-11-10', day('2026-11-10', ['08:05', '12:00', '13:05', '17:05'])).balanceMinutes).toBe(-5);
  });
  it('credita e debita separadamente, e o saldo é trabalhado menos previsto', () => {
    const s = sum('2026-11-03', day('2026-11-03', ['07:06', '12:00', '13:00', '16:24']));
    expect(s.occurrences).toEqual([{ kind: 'overtime', minutes: 54 }, { kind: 'early_leave', minutes: -36 }]);
    expect(s.balanceMinutes).toBe(s.workedMinutes - s.expectedMinutes);
  });
  it('meio expediente sem almoço', () => {
    const s = sum('2026-11-10', day('2026-11-10', ['08:00', '12:00']));
    expect(s.balanceMinutes).toBe(-240);
    expect(s.occurrences.map((o) => o.kind)).toEqual(['early_leave', 'missing_break']);
  });
  it('falta, feriado, fim de semana e marcação esquecida', () => {
    expect(sum('2026-11-10', []).balanceMinutes).toBe(-480);
    expect(sum('2026-11-20', []).status).toBe('off');
    expect(sum('2026-11-21', []).status).toBe('off');
    expect(sum('2026-11-20', day('2026-11-20', ['08:00', '10:00'])).balanceMinutes).toBe(120);
    const open = sum('2026-11-10', [entry('clock_in', '2026-11-10T08:00')]);
    expect([open.status, open.balanceMinutes]).toEqual(['inconsistent', 0]);
  });
  it('hoje em andamento mostra parcial e não debita', () => {
    const s = sum('2026-12-28', [entry('clock_in', '2026-12-28T08:00')], '2026-12-28', '2026-12-28T10:30:00');
    expect([s.status, s.workedMinutes, s.balanceMinutes]).toEqual(['in_progress', 150, 0]);
    expect(sum('2026-12-28', [], '2026-12-28').status).toBe('in_progress');
  });
  it('jornada aberta ontem expira em 16h; folga hoje é folga', () => {
    const open = (now: string) => sum('2026-11-10', [entry('clock_in', '2026-11-10T20:00')], '2026-11-11', now).status;
    expect([open('2026-11-11T01:00:00'), open('2026-11-11T12:01:00')]).toEqual(['in_progress', 'inconsistent']);
    expect(sum('2026-11-21', [], '2026-11-21', '2026-11-21T10:00:00').status).toBe('off');
  });
  it('jornada que atravessa a meia-noite', () => {
    const e = [entry('clock_in', '2026-11-10T20:00'), entry('clock_out', '2026-11-11T02:00', { workDate: '2026-11-10' })];
    expect(sum('2026-11-10', e).workedMinutes).toBe(360);
  });
});

describe('cartão mensal', () => {
  const entries = [...day('2026-11-03', ['07:00', '12:00', '13:00', '17:00']), ...day('2026-11-16', ['08:00', '12:00', '13:00', '17:30'])];
  const input = { reference: '2026-12', config, entries, adjustments: [], today: '2026-11-17' };
  it('leva o saldo anterior e ignora dias futuros', () => {
    const r = buildMonthlyReport(input);
    // 454 + 60 - 8 faltas entre 04/11 e 13/11
    expect(r.bank.initialMinutes).toBe(454 + 60 - 8 * 480);
    expect(r.bank.finalMinutes).toBe(r.bank.initialMinutes + 30);
    expect(r.days.at(-1)!.status).toBe('future');
  });
  it('período encerrado não depende da hora do cálculo', () => {
    const late = [entry('clock_in', '2026-11-15T20:00')];
    const base = { ...input, reference: '2026-11', entries: late, today: '2026-11-16' };
    expect(canonicalReportJson(buildMonthlyReport({ ...base, nowLocal: '2026-11-16T01:00:00' }))).toBe(canonicalReportJson(buildMonthlyReport(base)));
  });
  it('recusa data inexistente', () => {
    expect(localDateTimeSchema.safeParse('2026-02-31T08:00:00').success).toBe(false);
    expect(localDateTimeSchema.safeParse('2028-02-29T08:00:00').success).toBe(true);
  });
  it('texto assinado não depende da ordem de entrada, mas muda com o conteúdo', () => {
    const a = canonicalReportJson(buildMonthlyReport(input));
    expect(canonicalReportJson(buildMonthlyReport({ ...input, entries: [...entries].reverse() }))).toBe(a);
    expect(canonicalReportJson(buildMonthlyReport({ ...input, entries: entries.slice(0, -1) }))).not.toBe(a);
  });
});

describe('CNPJ', () => {
  it('confere os dígitos, com ou sem pontuação e também com letras', () => {
    expect(isCnpj('11.222.333/0001-81')).toBe(true);
    expect(isCnpj('11222333000181')).toBe(true);
    expect(isCnpj('12.ABC.345/01DE-35')).toBe(true);
    for (const wrong of ['11.222.333/0001-82', '00.000.000/0000-00', '1122233300018', ''])
      expect(isCnpj(wrong), wrong).toBe(false);
  });
  it('formata enquanto a pessoa digita', () => {
    expect(['11', '112', '11222333', '112223330001', '11222333000181'].map(formatCnpj)).toEqual([
      '11',
      '11.2',
      '11.222.333',
      '11.222.333/0001',
      '11.222.333/0001-81',
    ]);
  });
});

describe('feriados nacionais', () => {
  it('traz os dez do ano em ordem, com a Sexta-feira Santa móvel', () => {
    const friday = (year: number) =>
      nationalHolidays(year).find((h) => h.label === 'Sexta-feira Santa')!.date;
    expect([2024, 2025, 2026, 2027, 2038].map(friday)).toEqual([
      '2024-03-29',
      '2025-04-18',
      '2026-04-03',
      '2027-03-26',
      '2038-04-23',
    ]);
    const dates = nationalHolidays(2027).map((h) => h.date);
    expect(dates).toHaveLength(10);
    expect(dates).toEqual([...dates].sort());
  });
});

describe('abono e folga compensada', () => {
  const late = () => day('2026-11-10', ['09:00', '12:00', '13:00', '17:00']);
  const justification = (excused: boolean | null, status: 'pending' | 'approved' | 'rejected' = 'approved') => ({
    id: U, userId: U, deviceId: U, kind: 'justification' as const, workDate: '2026-11-10', timeEntryId: null, eventType: null,
    requestedLocalDatetime: null, reason: 'Consulta', status, reviewedBy: null, reviewedAt: null, reviewNote: null, excused,
    createdAt: '2026-11-11T10:00:00.000Z',
  });
  const summary = (extra: Partial<Parameters<typeof summarizeDay>[0]>) =>
    summarizeDay({ date: '2026-11-10', today: '2026-12-28', trackingStartDate: '2026-11-03', schedules: config.schedules, exceptions: [], entries: late(), adjustments: [], ...extra });
  const partial = (minutes: number) => ({ id: U, date: '2026-11-10', kind: 'partial' as const, label: 'Atestado médico', minutes });
  const compensation = { id: U, date: '2026-11-10', kind: 'compensation' as const, label: 'Folga compensada', minutes: null };

  it('justificativa abonada zera o débito; as outras decisões mantêm', () => {
    expect(summary({ adjustments: [justification(true)] }).balanceMinutes).toBe(0);
    expect(summary({ adjustments: [justification(true)] }).occurrences).toEqual([{ kind: 'late_entry', minutes: 0, excusedMinutes: 60 }]);
    for (const adjustment of [justification(false), justification(null), justification(null, 'pending'), justification(true, 'rejected')])
      expect(summary({ adjustments: [adjustment] }).balanceMinutes).toBe(-60);
  });

  it('abono de horas cobre até o total lançado e nunca gera crédito', () => {
    expect(summary({ allowances: [partial(40)] }).balanceMinutes).toBe(-20);
    expect(summary({ allowances: [partial(180)] }).balanceMinutes).toBe(0);
    expect(summary({ entries: [], allowances: [partial(240)] }).balanceMinutes).toBe(-240);
  });

  it('folga compensada debita o banco sem contar como ausência', () => {
    const off = summary({ entries: [], allowances: [compensation] });
    expect(off.occurrences).toEqual([{ kind: 'compensation', minutes: -480 }]);
    const report = buildMonthlyReport({ reference: '2026-11', config: { ...config, allowances: [compensation] }, entries: [], adjustments: [], today: '2026-11-10' });
    expect(report.days.find((d) => d.date === '2026-11-10')!.balanceMinutes).toBe(0);
  });

  it('só decisão nova muda o texto assinado', () => {
    const entries = late();
    const json = (adjustments: ReturnType<typeof justification>[]) =>
      canonicalReportJson(buildMonthlyReport({ reference: '2026-11', config, entries, adjustments, today: '2026-12-28' }));
    expect(json([justification(null)])).toBe(json([justification(null, 'pending')]));
    expect(json([justification(null)])).not.toContain('allowances');
    expect(json([justification(false)])).not.toBe(json([justification(null)]));
  });
});

describe('prazo do banco de horas', () => {
  it('vence primeiro o crédito mais antigo que sobrou', () => {
    expect(bankDue([{ date: '2026-01-10', minutes: 60 }, { date: '2026-02-10', minutes: 30 }, { date: '2026-03-01', minutes: -45 }], '2026-03-01'))
      .toEqual({ minutes: 15, deadline: '2026-07-09', lastDeadline: '2026-07-09' });
    expect(bankDue([{ date: '2026-01-10', minutes: -60 }, { date: '2026-02-10', minutes: 90 }], '2026-03-01'))
      .toEqual({ minutes: 30, deadline: '2026-08-09', lastDeadline: '2026-08-09' });
    expect(bankDue([{ date: '2026-01-10', minutes: 60 }, { date: '2026-02-10', minutes: -60 }], '2026-03-01')).toBeNull();
  });
  it('soma o que vence dentro da janela do aviso', () => {
    const entries = ['2026-01-10', '2026-01-20', '2026-03-10'].map((date) => ({ date, minutes: 30 }));
    expect(bankDue(entries, '2026-06-01')).toEqual({ minutes: 60, deadline: '2026-07-09', lastDeadline: '2026-07-19' });
  });
  it('avisa só quando o prazo está perto ou passou', () => {
    const due = { minutes: 60, deadline: '2026-07-09', lastDeadline: '2026-07-09' };
    expect(['2026-04-01', '2026-06-01', '2026-07-10'].map((today) => bankDueState(due, today))).toEqual([null, 'soon', 'overdue']);
  });
});
