import { MAX_OPEN_JOURNEY_HOURS } from '../constants/index.js';
import type { EventType, TimeEntry } from '../types/index.js';
import { diffDays, minutesFromWorkDate } from './dates.js';

export type JourneyState = 'not_started' | 'working' | 'on_break' | 'closed';

export const STATE_LABELS: Record<JourneyState, string> = {
  not_started: 'Não iniciada',
  working: 'Trabalhando',
  on_break: 'Em almoço',
  closed: 'Encerrada',
};

type Punch = Pick<TimeEntry, 'id' | 'eventType' | 'localDatetime' | 'adjustsEntryId' | 'isVoid' | 'createdAt'>;

/**
 * Marcações que valem para o cálculo: o ajuste aprovado mais recente substitui a marcação original
 * (que continua guardada e visível) ou a anula. Um ajuste de outro ajuste conta para a mesma original.
 */
export function effectiveEntries<T extends Punch>(entries: readonly T[]): T[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const rootOf = (entry: T): string => {
    const seen = new Set<string>();
    let current = entry;
    while (current.adjustsEntryId && !seen.has(current.id)) {
      seen.add(current.id);
      const next = byId.get(current.adjustsEntryId);
      if (!next) return current.adjustsEntryId;
      current = next;
    }
    return current.id;
  };
  const winners = new Map<string, T>();
  for (const e of entries) {
    const root = rootOf(e);
    const cur = winners.get(root);
    const wins = !cur || (!!e.adjustsEntryId && (!cur.adjustsEntryId || `${e.createdAt}${e.id}` > `${cur.createdAt}${cur.id}`));
    if (wins) winners.set(root, e);
  }
  return [...winners.values()]
    .filter((e) => !e.isVoid)
    .sort((x, y) => x.localDatetime.localeCompare(y.localDatetime) || x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id));
}

export function journeyState(dayEntries: readonly Punch[]): JourneyState {
  const types = new Set(effectiveEntries(dayEntries).map((e) => e.eventType));
  if (types.has('clock_out')) return 'closed';
  if (types.has('break_end')) return 'working';
  if (types.has('break_start')) return 'on_break';
  if (types.has('clock_in')) return 'working';
  return 'not_started';
}

/** Ações possíveis; a primeira é a principal. Encerrar sem almoço é permitido (meio expediente). */
export function availableActions(dayEntries: readonly Punch[]): EventType[] {
  const state = journeyState(dayEntries);
  if (state === 'not_started') return ['clock_in'];
  if (state === 'on_break') return ['break_end'];
  if (state === 'closed') return [];
  const hadBreak = effectiveEntries(dayEntries).some((e) => e.eventType === 'break_start');
  return hadBreak ? ['clock_out'] : ['break_start', 'clock_out'];
}

/**
 * Falta o almoço previsto: a próxima marcação é o início dele, em qualquer horário.
 * Dia sem jornada (sem horários) e jornada corrida (intervalo de tamanho zero) não têm almoço a cobrar.
 */
export const isBreakPending = (
  actions: readonly EventType[],
  expected: { breakStart: string | null; breakEnd: string | null },
): boolean => actions.includes('break_start') && expected.breakStart !== expected.breakEnd;

/**
 * Dia de jornada em que uma nova marcação entra. Uma jornada aberta ontem continua recebendo
 * marcações depois da meia-noite, até o limite de horas.
 */
export function resolveWorkDate(
  nowLocal: string,
  recentEntries: readonly (Punch & Pick<TimeEntry, 'workDate'>)[],
): string {
  const today = nowLocal.slice(0, 10);
  if (recentEntries.some((e) => e.workDate === today)) return today;
  const previous = recentEntries.filter((e) => e.workDate < today && diffDays(e.workDate, today) === 1);
  const start = effectiveEntries(previous).find((e) => e.eventType === 'clock_in');
  if (!start || journeyState(previous) === 'closed') return today;
  const open = minutesFromWorkDate(start.localDatetime.slice(0, 10), nowLocal) - minutesFromWorkDate(start.localDatetime.slice(0, 10), start.localDatetime);
  return open <= MAX_OPEN_JOURNEY_HOURS * 60 ? previous[0]!.workDate : today;
}
