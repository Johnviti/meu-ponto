import { MAX_OPEN_JOURNEY_HOURS } from '../constants/index.js';
import type { AdjustmentRequest, Allowance, DayException, EventType, TimeEntry, WorkSchedule } from '../types/index.js';
import { minutesFromWorkDate, timeToMinutes, weekday } from './dates.js';
import { effectiveEntries, journeyState, type JourneyState } from './journey.js';

export type OccurrenceKind =
  | 'overtime' | 'late_entry' | 'early_leave' | 'irregular_break' | 'absence' | 'compensation' | 'missing_punch' | 'missing_break';

export const OCCURRENCE_LABELS: Record<OccurrenceKind, string> = {
  overtime: 'Hora extra',
  late_entry: 'Entrada em atraso',
  early_leave: 'Saída antecipada',
  irregular_break: 'Intervalo irregular',
  absence: 'Ausência',
  compensation: 'Folga compensada',
  missing_punch: 'Marcação inconsistente',
  missing_break: 'Intervalo não registrado',
};

export interface Occurrence {
  kind: OccurrenceKind;
  /** Efeito no banco de horas: positivo credita, negativo debita, 0 é só aviso. */
  minutes: number;
  /** Quanto do débito foi abonado e por isso ficou fora de minutes. */
  excusedMinutes?: number;
}

export interface DaySummary {
  date: string;
  /** off: sem jornada prevista. before_tracking: anterior à implantação. */
  status: 'future' | 'in_progress' | 'complete' | 'inconsistent' | 'absent' | 'off' | 'before_tracking';
  journeyState: JourneyState;
  scheduleCode: string | null;
  exception: DayException | null;
  /** Abono de horas e folga compensada lançados para o dia. */
  allowances: Allowance[];
  expectedMinutes: number;
  workedMinutes: number;
  breakMinutes: number;
  /** creditMinutes + debitMinutes. Só dias encerrados pesam no banco. */
  balanceMinutes: number;
  creditMinutes: number;
  /** Sempre <= 0. */
  debitMinutes: number;
  occurrences: Occurrence[];
  /** Todas as marcações, inclusive as originais substituídas por ajuste. */
  entries: TimeEntry[];
  effectiveEntryIds: string[];
  adjustments: AdjustmentRequest[];
}

export interface DayInput {
  date: string;
  /** Data local de hoje. */
  today: string;
  /** Horário local de agora: calcula o parcial de uma jornada aberta. */
  nowLocal?: string;
  trackingStartDate: string;
  schedules: readonly WorkSchedule[];
  exceptions: readonly DayException[];
  allowances?: readonly Allowance[];
  /** Marcações com workDate === date. */
  entries: readonly TimeEntry[];
  adjustments: readonly AdjustmentRequest[];
}

export function scheduleFor(date: string, schedules: readonly WorkSchedule[]): WorkSchedule | null {
  let best: WorkSchedule | null = null;
  for (const s of schedules)
    if (s.effectiveFrom <= date && (!best || s.effectiveFrom > best.effectiveFrom || (s.effectiveFrom === best.effectiveFrom && s.version > best.version)))
      best = s;
  return best;
}

export const scheduleDailyMinutes = (s: WorkSchedule): number =>
  timeToMinutes(s.expectedEnd) - timeToMinutes(s.expectedStart) - (timeToMinutes(s.expectedBreakEnd) - timeToMinutes(s.expectedBreakStart));

export function summarizeDay(input: DayInput): DaySummary {
  const { date, today } = input;
  const schedule = scheduleFor(date, input.schedules);
  const exception = input.exceptions.find((e) => e.date === date) ?? null;
  const entries = [...input.entries].sort((a, b) => a.localDatetime.localeCompare(b.localDatetime) || a.id.localeCompare(b.id));
  const effective = effectiveEntries(entries);
  const isWorkDay = !!schedule && !exception && schedule.workDays.includes(weekday(date));
  const expectedMinutes = isWorkDay ? scheduleDailyMinutes(schedule) : 0;

  const allowances = (input.allowances ?? []).filter((a) => a.date === date);

  const summary: DaySummary = {
    date, status: 'off', journeyState: journeyState(entries), scheduleCode: isWorkDay ? schedule.code : null, exception,
    allowances,
    expectedMinutes, workedMinutes: 0, breakMinutes: 0, balanceMinutes: 0, creditMinutes: 0, debitMinutes: 0,
    occurrences: [], entries, effectiveEntryIds: effective.map((e) => e.id),
    adjustments: input.adjustments.filter((a) => a.workDate === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
  };

  const at = (type: EventType) => {
    const found = effective.find((e) => e.eventType === type);
    return found ? minutesFromWorkDate(date, found.localDatetime) : null;
  };
  const start = at('clock_in'), breakStart = at('break_start'), breakEnd = at('break_end'), end = at('clock_out');
  const elapsed = input.nowLocal ? minutesFromWorkDate(date, input.nowLocal) : null;
  // Ontem só continua em andamento dentro do limite de horas; depois disso foi esquecimento.
  const expired = date < today && (start === null || elapsed === null || elapsed - start > MAX_OPEN_JOURNEY_HOURS * 60);
  const now = expired ? null : elapsed;

  if (start !== null) {
    const stop = end ?? now;
    if (breakStart !== null) {
      const resumed = breakEnd ?? (end === null ? now : null);
      if (resumed !== null) summary.breakMinutes = Math.max(0, resumed - breakStart);
      summary.workedMinutes = Math.max(0, breakStart - start);
      if (breakEnd !== null && stop !== null) summary.workedMinutes += Math.max(0, stop - breakEnd);
    } else if (stop !== null) summary.workedMinutes = Math.max(0, stop - start);
  }

  if (date < input.trackingStartDate) return { ...summary, status: 'before_tracking', expectedMinutes: 0 };
  if (date > today) return { ...summary, status: 'future' };

  const order: EventType[] = ['clock_in', 'break_start', 'break_end', 'clock_out'];
  const positions = effective.map((e) => order.indexOf(e.eventType));
  const inOrder = positions.every((p, i) => i === 0 || p > positions[i - 1]!);
  const complete = start !== null && end !== null && (breakStart === null) === (breakEnd === null) && inOrder;

  if (!complete) {
    const stillOpen = summary.journeyState !== 'closed' && inOrder && (positions[0] ?? 0) === 0;
    if (stillOpen && !expired && (effective.length > 0 || expectedMinutes > 0))
      return { ...summary, status: 'in_progress' };
    if (effective.length > 0)
      return { ...summary, status: 'inconsistent', occurrences: [{ kind: 'missing_punch', minutes: 0 }] };
    if (expectedMinutes === 0) return summary;
    const kind = allowances.some((a) => a.kind === 'compensation') ? 'compensation' : 'absence';
    return finish({ ...summary, status: 'absent' }, [{ kind, minutes: -expectedMinutes }]);
  }

  summary.status = 'complete';
  if (!isWorkDay) return finish(summary, [{ kind: 'overtime', minutes: summary.workedMinutes }]);

  const expectedBreak = timeToMinutes(schedule.expectedBreakEnd) - timeToMinutes(schedule.expectedBreakStart);
  const entryDelta = timeToMinutes(schedule.expectedStart) - start;
  let breakDelta = expectedBreak - summary.breakMinutes;
  let exitDelta = end - timeToMinutes(schedule.expectedEnd);
  const missingBreak = breakStart === null && expectedBreak > 0;
  if (missingBreak) {
    // Sem intervalo, as horas são as realmente trabalhadas; o intervalo previsto abate a saída.
    exitDelta += breakDelta;
    breakDelta = 0;
  }

  const deltas = [entryDelta, breakDelta, exitDelta].map(Math.abs);
  const tolerated =
    deltas.every((d) => d <= schedule.tolerancePerPunchMinutes) &&
    deltas.reduce((a, b) => a + b, 0) <= schedule.toleranceDailyMinutes;

  const occurrences: Occurrence[] = [];
  if (!tolerated) {
    if (entryDelta) occurrences.push({ kind: entryDelta > 0 ? 'overtime' : 'late_entry', minutes: entryDelta });
    if (breakDelta) occurrences.push({ kind: 'irregular_break', minutes: breakDelta });
    if (exitDelta) occurrences.push({ kind: exitDelta > 0 ? 'overtime' : 'early_leave', minutes: exitDelta });
  }
  if (missingBreak) occurrences.push({ kind: 'missing_break', minutes: 0 });
  return finish(summary, occurrences);
}

function finish(summary: DaySummary, occurrences: Occurrence[]): DaySummary {
  const list = excuse(summary, occurrences).filter(
    (o) => o.minutes !== 0 || !!o.excusedMinutes || o.kind === 'missing_break' || o.kind === 'missing_punch',
  );
  const creditMinutes = list.reduce((a, o) => a + Math.max(0, o.minutes), 0);
  const debitMinutes = list.reduce((a, o) => a + Math.min(0, o.minutes), 0);
  return { ...summary, occurrences: list, creditMinutes, debitMinutes, balanceMinutes: creditMinutes + debitMinutes };
}

/** Uma justificativa abonada cobre o débito inteiro; o abono de horas, até o total lançado. */
function excuse(summary: DaySummary, occurrences: Occurrence[]): Occurrence[] {
  let left = summary.adjustments.some((a) => a.status === 'approved' && a.excused === true)
    ? Number.POSITIVE_INFINITY
    : summary.allowances.reduce((total, a) => total + (a.kind === 'partial' ? (a.minutes ?? 0) : 0), 0);
  return occurrences.map((o) => {
    const excused = Math.min(left, Math.max(0, -o.minutes));
    if (!excused) return o;
    left -= excused;
    return { ...o, minutes: o.minutes + excused, excusedMinutes: excused };
  });
}
