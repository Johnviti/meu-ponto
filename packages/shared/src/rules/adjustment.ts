import { EVENT_LABELS, MAX_OPEN_JOURNEY_HOURS } from '../constants/index.js';
import type { AdjustmentRequest, EventType, NewAdjustment, TimeEntry } from '../types/index.js';
import { addDays, minutesFromWorkDate } from './dates.js';
import { effectiveEntries } from './journey.js';

/** O pedido não faz sentido para o dia; a mensagem é para quem o preencheu. */
export class AdjustmentError extends Error {}

export interface AdjustmentContext {
  /** Horário local de agora. */
  nowLocal: string;
  trackingStartDate: string;
  /** Marcação que se quer corrigir ou anular; null se não foi achada. */
  target: TimeEntry | null;
  /** Marcações com o mesmo workDate do pedido. */
  entries: readonly TimeEntry[];
  /** Solicitações desse dia que ainda esperam decisão. */
  pending: readonly AdjustmentRequest[];
}

export type AdjustmentPlan = Pick<
  AdjustmentRequest,
  'kind' | 'workDate' | 'timeEntryId' | 'eventType' | 'requestedLocalDatetime' | 'reason'
>;

/** Confere o pedido contra o dia e resolve o horário. O aplicativo e o servidor usam a mesma regra. */
export function planAdjustment(input: NewAdjustment, ctx: AdjustmentContext): AdjustmentPlan {
  const { target } = ctx;
  if ('timeEntryId' in input && !target) throw new AdjustmentError('Marcação não encontrada.');
  const workDate = target ? target.workDate : (input as { workDate: string }).workDate;
  if (workDate > ctx.nowLocal.slice(0, 10)) throw new AdjustmentError('Não é possível ajustar um dia futuro.');
  if (workDate < ctx.trackingStartDate)
    throw new AdjustmentError('Este dia é anterior ao início do controle de ponto.');

  const day = effectiveEntries(ctx.entries);
  const open = ctx.pending.filter((a) => a.kind === input.kind);
  const starts = expectedStarts(day, ctx.pending);
  let eventType: EventType | null = null;
  let requestedLocalDatetime: string | null = null;
  if (target) {
    if (!day.some((e) => e.id === target.id))
      throw new AdjustmentError('Esta marcação já foi substituída ou anulada por um ajuste.');
    if (open.some((a) => a.timeEntryId === target.id))
      throw new AdjustmentError('Já existe uma solicitação em aberto para esta marcação.');
    eventType = target.eventType;
  }
  if (input.kind === 'correction') {
    requestedLocalDatetime = resolveDatetime(ctx.nowLocal, starts, workDate, eventType!, input.requestedTime);
    if (requestedLocalDatetime.slice(0, 16) === target!.localDatetime.slice(0, 16))
      throw new AdjustmentError('O horário pedido é igual ao registrado.');
  } else if (input.kind === 'inclusion') {
    eventType = input.eventType;
    const label = EVENT_LABELS[eventType];
    if (day.some((e) => e.eventType === eventType))
      throw new AdjustmentError(`Já existe marcação de ${label} neste dia. Corrija a que existe.`);
    if (open.some((a) => a.eventType === eventType))
      throw new AdjustmentError(`Já existe uma solicitação de ${label} em aberto para este dia.`);
    requestedLocalDatetime = resolveDatetime(ctx.nowLocal, starts, workDate, eventType, input.requestedTime);
  } else if (input.kind === 'justification' && open.length > 0) {
    throw new AdjustmentError('Já existe uma justificativa em aberto para este dia.');
  }
  return {
    kind: input.kind, workDate, timeEntryId: target?.id ?? null, eventType, requestedLocalDatetime, reason: input.reason,
  };
}

/**
 * Entradas do dia, da mais cedo à mais tarde, como ficarão se o que está pendente for aprovado: quem
 * já pediu para corrigir a entrada conta os demais horários a partir da corrigida.
 */
function expectedStarts(day: readonly TimeEntry[], pending: readonly AdjustmentRequest[]): string[] {
  const requestFor = (kind: AdjustmentRequest['kind'], id: string) =>
    pending.find((a) => a.kind === kind && a.timeEntryId === id);
  const registered = day
    .filter((e) => e.eventType === 'clock_in' && !requestFor('removal', e.id))
    .map((e) => requestFor('correction', e.id)?.requestedLocalDatetime ?? e.localDatetime);
  const included = pending
    .filter((a) => a.kind === 'inclusion' && a.eventType === 'clock_in')
    .map((a) => a.requestedLocalDatetime!);
  return [...registered, ...included].map((local) => `${local.slice(0, 16)}:00`).sort();
}

/** Horário menor que o da entrada pertence ao dia seguinte (jornada que passou da meia-noite). */
function resolveDatetime(
  nowLocal: string,
  starts: readonly string[],
  workDate: string,
  eventType: EventType,
  time: string,
): string {
  // Com entradas duplicadas não se sabe qual vale: aceita o horário que servir para qualquer uma.
  const first = starts[0];
  const last = starts.at(-1);
  let result = `${workDate}T${time}:00`;
  if (eventType !== 'clock_in' && first && last && result < first) {
    result = `${addDays(workDate, 1)}T${time}:00`;
    const worked = minutesFromWorkDate(workDate, result) - minutesFromWorkDate(workDate, last);
    if (worked > MAX_OPEN_JOURNEY_HOURS * 60)
      throw new AdjustmentError('O horário pedido é anterior ao da entrada.');
  }
  if (result > nowLocal) throw new AdjustmentError('O horário pedido ainda não chegou.');
  return result;
}
