import type { AdjustmentRequest, RemoteConfig, TimeEntry } from '../types/index.js';
import { addDays, dateRange, scheduleLabelTime } from './report-helpers.js';
import { summarizeDay, scheduleFor, type DaySummary, type OccurrenceKind } from './day.js';
import { periodOf, type Period } from './period.js';
import { bankDue, type BankDue } from './bank.js';

export interface ReportTotals {
  workedMinutes: number;
  expectedMinutes: number;
  creditMinutes: number;
  /** <= 0 */
  debitMinutes: number;
  absences: number;
  /** <= 0 */
  lateMinutes: number;
  irregularBreakMinutes: number;
  adjustedEntries: number;
  /** Por tipo: dias com a ocorrência que têm / não têm justificativa registrada. */
  occurrences: Record<OccurrenceKind, { justified: number; unjustified: number }>;
}

export interface MonthlyReport {
  period: Period;
  company: RemoteConfig['company'];
  user: RemoteConfig['user'];
  /** Ex.: "01 - 08:00 às 17:00 - Intervalo 12:00 às 13:00" */
  schedules: string[];
  days: DaySummary[];
  totals: ReportTotals;
  bank: { initialMinutes: number; creditMinutes: number; debitMinutes: number; finalMinutes: number };
  /** Prazo da folga até o fim do período. Fora do texto assinado. */
  bankDue: BankDue | null;
}

export interface ReportInput {
  reference: string;
  config: RemoteConfig;
  /** TODAS as marcações do colaborador desde trackingStartDate (o saldo inicial depende delas). */
  entries: readonly TimeEntry[];
  adjustments: readonly AdjustmentRequest[];
  today: string;
  nowLocal?: string;
}

/** O mesmo código roda no desktop e na API: é o que permite conferir a assinatura no servidor. */
export function buildMonthlyReport(input: ReportInput): MonthlyReport {
  const { config, today } = input;
  const period = periodOf(input.reference, config.company.closingDay);
  // Período encerrado não depende da hora de quem calcula: desktop e servidor precisam do mesmo hash.
  const nowLocal = period.end >= today ? input.nowLocal : undefined;
  const byDate = new Map<string, TimeEntry[]>();
  for (const e of input.entries) {
    const list = byDate.get(e.workDate);
    if (list) list.push(e);
    else byDate.set(e.workDate, [e]);
  }
  const summarize = (date: string) =>
    summarizeDay({
      date, today, trackingStartDate: config.user.trackingStartDate, schedules: config.schedules,
      exceptions: config.exceptions, allowances: config.allowances, entries: byDate.get(date) ?? [], adjustments: input.adjustments,
      ...(nowLocal !== undefined && date >= addDays(today, -1) ? { nowLocal } : {}),
    });

  let initialMinutes = config.user.openingBankMinutes;
  const lastBefore = addDays(period.start, -1);
  const until = lastBefore < today ? lastBefore : today;
  const history = [{ date: config.user.trackingStartDate, minutes: config.user.openingBankMinutes }];
  for (const date of dateRange(config.user.trackingStartDate, until)) {
    const { balanceMinutes } = summarize(date);
    initialMinutes += balanceMinutes;
    history.push({ date, minutes: balanceMinutes });
  }

  const days = dateRange(period.start, period.end).map(summarize);
  for (const day of days)
    if (day.date >= config.user.trackingStartDate) history.push({ date: day.date, minutes: day.balanceMinutes });
  const totals = sumTotals(days);
  const labels = new Set<string>();
  for (const day of days) {
    const s = scheduleFor(day.date, config.schedules);
    if (s) labels.add(scheduleLabelTime(s));
  }
  return {
    period, company: config.company, user: config.user, schedules: [...labels], days, totals, bankDue: bankDue(history, today),
    bank: {
      initialMinutes, creditMinutes: totals.creditMinutes, debitMinutes: totals.debitMinutes,
      finalMinutes: initialMinutes + totals.creditMinutes + totals.debitMinutes,
    },
  };
}

function sumTotals(days: readonly DaySummary[]): ReportTotals {
  const kinds: OccurrenceKind[] = ['overtime', 'late_entry', 'early_leave', 'irregular_break', 'absence', 'compensation', 'missing_punch', 'missing_break'];
  const totals: ReportTotals = {
    workedMinutes: 0, expectedMinutes: 0, creditMinutes: 0, debitMinutes: 0, absences: 0, lateMinutes: 0,
    irregularBreakMinutes: 0, adjustedEntries: 0,
    occurrences: Object.fromEntries(kinds.map((k) => [k, { justified: 0, unjustified: 0 }])) as ReportTotals['occurrences'],
  };
  for (const day of days) {
    totals.workedMinutes += day.workedMinutes;
    if (day.status !== 'future') totals.expectedMinutes += day.expectedMinutes;
    totals.creditMinutes += day.creditMinutes;
    totals.debitMinutes += day.debitMinutes;
    totals.adjustedEntries += day.entries.filter((e) => e.source === 'adjustment').length;
    // Pedido em análise ainda não justifica nada.
    const justified = day.adjustments.some((a) => a.status === 'approved');
    for (const kind of new Set(day.occurrences.map((o) => o.kind))) totals.occurrences[kind][justified ? 'justified' : 'unjustified']++;
    for (const o of day.occurrences) {
      // Falta abonada por inteiro não conta como ausência.
      if (o.kind === 'absence' && o.minutes < 0) totals.absences++;
      if (o.kind === 'late_entry') totals.lateMinutes += o.minutes;
      if (o.kind === 'irregular_break') totals.irregularBreakMinutes += o.minutes;
    }
  }
  return totals;
}

/**
 * Texto determinístico do que é assinado. Qualquer mudança em marcação, ocorrência, justificativa
 * ou saldo muda o hash e exige nova assinatura. Estado de sincronização fica de fora.
 */
export function canonicalReportJson(report: MonthlyReport): string {
  return JSON.stringify({
    v: 1,
    reference: report.period.reference,
    start: report.period.start,
    end: report.period.end,
    company: { name: report.company.name, document: report.company.document },
    user: { id: report.user.id, name: report.user.name, registration: report.user.registration },
    schedules: report.schedules,
    days: report.days.map((d) => ({
      date: d.date, status: d.status, schedule: d.scheduleCode, exception: d.exception?.label ?? null,
      entries: d.entries.map((e) => [e.id, e.eventType, e.localDatetime, e.source, d.effectiveEntryIds.includes(e.id), e.isVoid]),
      occurrences: d.occurrences.map((o) => [o.kind, o.minutes]),
      // Os campos abaixo só aparecem quando usados: cartões já assinados mantêm o mesmo hash.
      justifications: d.adjustments
        .filter((a) => a.status !== 'rejected')
        .map((a) => [a.id, a.kind, a.reason, ...(a.excused == null ? [] : [a.excused])]),
      ...(d.allowances.length ? { allowances: d.allowances.map((a) => [a.kind, a.label, a.minutes]) } : {}),
      worked: d.workedMinutes, balance: d.balanceMinutes,
    })),
    bank: report.bank,
  });
}
