import {
  EVENT_TYPES,
  minutesFromWorkDate,
  toLocal,
  type DaySummary,
  type EventType,
  type SyncStatus,
  type TimeEntry,
} from '@meuponto/shared';
import type { Dashboard } from './api';
import { timeOf } from './dates';

/** Horário previsto correspondente a cada marcação. */
export const EXPECTED_KEYS = {
  clock_in: 'start',
  break_start: 'breakStart',
  break_end: 'breakEnd',
  clock_out: 'end',
} as const satisfies Record<EventType, keyof Dashboard['expected']>;

/** Marcações que valem, por tipo. Pode haver mais de uma quando dois computadores marcaram. */
export function effectiveByType(day: DaySummary): Record<EventType, TimeEntry[]> {
  const effective = day.entries.filter((e) => day.effectiveEntryIds.includes(e.id));
  return Object.fromEntries(
    EVENT_TYPES.map((type) => [type, effective.filter((e) => e.eventType === type)]),
  ) as Record<EventType, TimeEntry[]>;
}

/** Ajustes apontam para outra marcação; a cadeia toda representa um único registro de ponto. */
function rootId(day: DaySummary, entry: TimeEntry): string {
  const seen = new Set<string>();
  let current: TimeEntry | undefined = entry;
  while (current?.adjustsEntryId && !seen.has(current.id)) {
    seen.add(current.id);
    const target: string = current.adjustsEntryId;
    current = day.entries.find((e) => e.id === target);
    if (!current) return target;
  }
  return current?.id ?? entry.id;
}

/** Primeiro registro da cadeia de ajustes; a própria marcação quando nunca foi ajustada. */
export const originalOf = (day: DaySummary, entry: TimeEntry): TimeEntry | undefined =>
  day.entries.find((e) => e.id === rootId(day, entry));

export interface VoidedEntry {
  entry: TimeEntry;
  reason: string | null;
}

/** Marcações anuladas: a última versão de cada registro que o RH mandou desconsiderar. */
export function voidedEntries(day: DaySummary): VoidedEntry[] {
  const valid = new Set(
    day.entries.filter((e) => day.effectiveEntryIds.includes(e.id)).map((e) => rootId(day, e)),
  );
  const roots = new Set(day.entries.filter((e) => e.isVoid).map((e) => rootId(day, e)));
  return [...roots].flatMap((root) => {
    if (valid.has(root)) return [];
    const chain = day.entries.filter((e) => rootId(day, e) === root);
    const entry = chain
      .filter((e) => !e.isVoid)
      .reduce<TimeEntry | null>((a, b) => (!a || b.createdAt > a.createdAt ? b : a), null);
    if (!entry) return [];
    const request = day.adjustments.findLast(
      (a) =>
        a.kind === 'removal' &&
        a.status === 'approved' &&
        chain.some((e) => e.id === a.timeEntryId),
    );
    return [{ entry, reason: request?.reason ?? null }];
  });
}

/** Tipos com mais de uma marcação valendo no mesmo dia. */
export function repeatedTypes(day: DaySummary): EventType[] {
  const byType = effectiveByType(day);
  return EVENT_TYPES.filter((type) => byType[type].length > 1);
}

/** O que há de errado em um dia inconsistente. */
export function inconsistencyOf(day: DaySummary): string {
  if (repeatedTypes(day).length > 0) return 'Marcação repetida';
  const { clock_in, break_start, break_end, clock_out } = effectiveByType(day);
  const missing = !clock_in.length || !clock_out.length || break_start.length !== break_end.length;
  return missing ? 'Marcação esquecida' : 'Marcações fora de ordem';
}

/** 08:01, ou 00:30 (+1) quando a marcação caiu no dia seguinte ao da jornada. */
export function entryTime(entry: TimeEntry): string {
  const days = Math.floor(minutesFromWorkDate(entry.workDate, entry.localDatetime) / 1440);
  return days > 0 ? `${timeOf(entry.localDatetime)} (+${days})` : timeOf(entry.localDatetime);
}

/** Falta que não tira nada do banco não precisa chamar atenção. */
export const isExcusedAbsence = (day: DaySummary): boolean =>
  day.status === 'absent' && day.debitMinutes === 0;

export const absenceNote = (day: DaySummary): string =>
  isExcusedAbsence(day) ? 'Ausência abonada' : 'Ausência';

/** Minutos de hora extra do dia; créditos de intervalo ficam em "Intervalo irregular". */
export const overtimeOf = (day: DaySummary): number =>
  day.occurrences.reduce((sum, o) => sum + (o.kind === 'overtime' ? o.minutes : 0), 0);

/** Avança as horas de hoje com o relógio a partir do último cálculo do processo principal. */
export function liveWorkedMinutes(dashboard: Dashboard, now: Date): number {
  const { today, timezone, workDate } = dashboard;
  if (dashboard.journeyState !== 'working') return today.workedMinutes;
  const minute = (instant: Date) =>
    minutesFromWorkDate(workDate, toLocal(instant, timezone).localDatetime);
  return today.workedMinutes + Math.max(0, minute(now) - minute(new Date(dashboard.now)));
}

/**
 * Horário gravado na marcação que acabou de ser feita. Encerrar uma jornada de ontem já devolve
 * o painel do novo dia, por isso a busca inclui o período.
 */
export function lastPunchTime(dashboard: Dashboard, eventType: EventType): string | null {
  const entries = [
    ...dashboard.today.entries,
    ...dashboard.period.report.days.flatMap((d) => d.entries),
  ];
  const last = entries
    .filter((e) => e.eventType === eventType && e.source === 'manual')
    .reduce<TimeEntry | null>((a, b) => (!a || b.createdAt > a.createdAt ? b : a), null);
  return last && timeOf(last.localDatetime);
}

/** Pior situação de envio entre os itens de um dia; null quando está tudo no servidor. */
export function unsyncedStatus(
  day: DaySummary,
  syncStatus: Record<string, SyncStatus>,
): SyncStatus | null {
  const statuses = [...day.entries, ...day.adjustments]
    .map((item) => syncStatus[item.id])
    .filter((status) => status !== undefined && status !== 'synced');
  return (
    statuses.find((status) => status === 'conflict' || status === 'rejected') ?? statuses[0] ?? null
  );
}
