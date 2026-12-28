import {
  addDays,
  adjustmentRequestSchema,
  dateSchema,
  effectiveEntries,
  EVENT_LABELS,
  eventTypeSchema,
  MAX_OPEN_JOURNEY_HOURS,
  minutesFromWorkDate,
  timeSchema,
  uuidSchema,
  type AdjustmentRequest,
  type EventType,
  type TimeEntry,
} from '@meuponto/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { NewAdjustment } from '../../contract/ipc';
import { AppFailure } from './errors';
import type { ReportService, UserContext } from './reports';
import type { SessionService } from './session';
import type { Store } from './store';

const reason = z
  .string()
  .trim()
  .refine(
    (v) => v.length >= 5 && v.length <= 500,
    'O motivo precisa ter entre 5 e 500 caracteres.',
  );

export const newAdjustmentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('correction'),
    timeEntryId: uuidSchema,
    requestedTime: timeSchema,
    reason,
  }),
  z.object({
    kind: z.literal('inclusion'),
    workDate: dateSchema,
    eventType: eventTypeSchema,
    requestedTime: timeSchema,
    reason,
  }),
  z.object({ kind: z.literal('removal'), timeEntryId: uuidSchema, reason }),
  z.object({ kind: z.literal('justification'), workDate: dateSchema, reason }),
]);

const invalid = (message: string) => new AppFailure('VALIDATION', message);

export class AdjustmentService {
  constructor(
    private readonly store: Store,
    private readonly session: SessionService,
    private readonly reports: ReportService,
  ) {}

  create(raw: NewAdjustment): AdjustmentRequest {
    const input = newAdjustmentSchema.parse(raw);
    const ctx = this.reports.ownContext();
    const target = 'timeEntryId' in input ? this.store.entry(ctx.userId, input.timeEntryId) : null;
    if ('timeEntryId' in input && !target) throw invalid('Marcação não encontrada.');
    const workDate = target ? target.workDate : (input as { workDate: string }).workDate;
    if (workDate > ctx.today) throw invalid('Não é possível pedir ajuste de um dia futuro.');
    if (workDate < ctx.config.user.trackingStartDate)
      throw invalid('Este dia é anterior ao início do controle de ponto.');

    const day = effectiveEntries(
      this.store.entriesSince(ctx.userId, workDate).filter((e) => e.workDate === workDate),
    );
    const pending = this.store
      .adjustments(ctx.userId)
      .filter((a) => a.workDate === workDate && a.status === 'pending');
    const open = pending.filter((a) => a.kind === input.kind);

    let eventType: EventType | null = null;
    let requestedLocalDatetime: string | null = null;
    const starts = expectedStarts(day, pending);
    if (target) {
      if (!day.some((e) => e.id === target.id))
        throw invalid('Esta marcação já foi substituída ou anulada por um ajuste.');
      if (open.some((a) => a.timeEntryId === target.id))
        throw invalid('Já existe uma solicitação em aberto para esta marcação.');
      eventType = target.eventType;
    }
    if (input.kind === 'correction') {
      requestedLocalDatetime = resolveDatetime(
        ctx,
        starts,
        workDate,
        eventType!,
        input.requestedTime,
      );
      if (requestedLocalDatetime.slice(0, 16) === target!.localDatetime.slice(0, 16))
        throw invalid('O horário pedido é igual ao registrado.');
    } else if (input.kind === 'inclusion') {
      eventType = input.eventType;
      const label = EVENT_LABELS[eventType];
      if (day.some((e) => e.eventType === eventType))
        throw invalid(`Já existe marcação de ${label} neste dia. Peça a correção dela.`);
      if (open.some((a) => a.eventType === eventType))
        throw invalid(`Já existe uma solicitação de ${label} em aberto para este dia.`);
      requestedLocalDatetime = resolveDatetime(
        ctx,
        starts,
        workDate,
        eventType,
        input.requestedTime,
      );
    } else if (input.kind === 'justification' && open.length > 0) {
      throw invalid('Já existe uma justificativa em aberto para este dia.');
    }

    const now = ctx.now.toISOString();
    const payload = adjustmentRequestSchema.parse({
      id: randomUUID(),
      userId: ctx.userId,
      deviceId: this.session.deviceId,
      kind: input.kind,
      workDate,
      timeEntryId: target?.id ?? null,
      eventType,
      requestedLocalDatetime,
      reason: input.reason,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: now,
    });
    this.store.record({ kind: 'adjustment_request', payload }, now);
    return payload;
  }
}

/**
 * Entradas do dia, da mais cedo à mais tarde, como ficarão se o que está pendente for aprovado: quem
 * já pediu para corrigir a entrada conta os demais horários a partir da corrigida.
 */
function expectedStarts(
  day: readonly TimeEntry[],
  pending: readonly AdjustmentRequest[],
): string[] {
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
  ctx: UserContext,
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
      throw invalid('O horário pedido é anterior ao da entrada.');
  }
  if (result > ctx.nowLocal) throw invalid('O horário pedido ainda não chegou.');
  return result;
}
