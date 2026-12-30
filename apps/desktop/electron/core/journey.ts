import {
  availableActions,
  EVENT_LABELS,
  minutesFromWorkDate,
  periodForDate,
  scheduleDailyMinutes,
  scheduleFor,
  summarizeDay,
  timeEntrySchema,
  timeToMinutes,
  type DaySummary,
  type EventType,
  type RemoteConfig,
} from '@meuponto/shared';
import { randomUUID } from 'node:crypto';
import type { Dashboard } from '../../contract/ipc';
import type { Clock, ClockGuard } from './clock';
import { AppFailure } from './errors';
import type { ReportService } from './reports';
import type { SessionService } from './session';
import type { Store } from './store';

/** Depois de marcar, o botão muda de função no mesmo lugar: o 2º clique de um duplo clique cairia nele. */
const DOUBLE_CLICK_MS = 1_000;

export class JourneyService {
  private last: { userId: string; eventType: EventType; at: number } | null = null;

  constructor(
    private readonly store: Store,
    private readonly session: SessionService,
    private readonly reports: ReportService,
    private readonly clock: Clock,
    private readonly guard: ClockGuard,
  ) {}

  dashboard(): Dashboard {
    const ctx = this.reports.context();
    const { workDate } = ctx;
    const period = this.reports.period(
      periodForDate(workDate, ctx.config.company.closingDay).reference,
      ctx,
    );
    // O cartão de um período já encerrado ignora a hora atual; a jornada em curso precisa dela.
    const today = summarizeDay({
      date: workDate,
      today: ctx.today,
      nowLocal: ctx.nowLocal,
      trackingStartDate: ctx.config.user.trackingStartDate,
      schedules: ctx.config.schedules,
      exceptions: ctx.config.exceptions,
      allowances: ctx.config.allowances,
      entries: ctx.recent.filter((e) => e.workDate === workDate),
      adjustments: this.store.adjustments(ctx.userId),
    });
    const reportsToSign = this.reports.toSign();
    return {
      now: ctx.now.toISOString(),
      timezone: ctx.timezone,
      workDate,
      journeyState: today.journeyState,
      actions: availableActions(today.entries),
      today,
      expected: expectedTimes(today, ctx.config),
      period,
      reportsToSign,
      daysToFix: this.reports.daysToFix(reportsToSign, period.report),
    };
  }

  punch(eventType: EventType): Dashboard {
    const { userId } = this.session.require();
    const clicked = this.clock.monotonic();
    if (this.last?.userId === userId && clicked - this.last.at < DOUBLE_CLICK_MS) {
      if (this.last.eventType === eventType) return this.dashboard();
      throw new AppFailure('INVALID_ACTION', 'Aguarde um instante antes da próxima marcação.');
    }

    const ctx = this.reports.ownContext();
    const { workDate } = ctx;
    const actions = availableActions(ctx.recent.filter((e) => e.workDate === workDate));
    if (!actions.includes(eventType))
      throw new AppFailure(
        'INVALID_ACTION',
        actions.length === 0
          ? 'A jornada de hoje já foi encerrada.'
          : `Agora só é possível registrar: ${actions.map((a) => EVENT_LABELS[a]).join(' ou ')}.`,
      );

    const clockNote = this.guard.check(this.store.lastPunchUtc(userId));
    const now = ctx.now.toISOString();
    const payload = timeEntrySchema.parse({
      id: randomUUID(),
      userId,
      deviceId: this.session.deviceId,
      eventType,
      workDate,
      occurredAtUtc: now,
      localDatetime: ctx.nowLocal,
      timezone: ctx.timezone,
      utcOffset: ctx.utcOffset,
      source: 'manual',
      adjustsEntryId: null,
      isVoid: false,
      clockSuspect: clockNote !== null,
      clockNote,
      createdAt: now,
    });
    this.store.record({ kind: 'time_entry', payload }, now);
    this.last = { userId, eventType, at: clicked };
    return this.dashboard();
  }
}

const toTime = (minutes: number): string => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

function expectedTimes(day: DaySummary, config: RemoteConfig): Dashboard['expected'] {
  const schedule = scheduleFor(day.date, config.schedules);
  // Dia sem jornada (folga, feriado) ou anterior à implantação.
  const offByBank =
    day.entries.length === 0 && day.allowances.some((a) => a.kind === 'compensation');
  if (!schedule || day.scheduleCode === null || offByBank)
    return { start: null, breakStart: null, breakEnd: null, end: null };

  const actual = (type: EventType) => {
    const found = day.entries.find(
      (e) => e.eventType === type && day.effectiveEntryIds.includes(e.id),
    );
    return found ? minutesFromWorkDate(day.date, found.localDatetime) : null;
  };
  const plannedStart = timeToMinutes(schedule.expectedStart);
  const plannedBreakStart = timeToMinutes(schedule.expectedBreakStart);
  const breakLength = timeToMinutes(schedule.expectedBreakEnd) - plannedBreakStart;
  const breakStart = actual('break_start');
  // No almoço, conta o que já passou do previsto; de volta, a duração real.
  const takenBreak =
    breakStart === null
      ? breakLength
      : actual('break_end') !== null
        ? day.breakMinutes
        : Math.max(breakLength, day.breakMinutes);
  return {
    start: schedule.expectedStart,
    breakStart: schedule.expectedBreakStart,
    breakEnd: toTime((breakStart ?? plannedBreakStart) + breakLength),
    end: toTime((actual('clock_in') ?? plannedStart) + scheduleDailyMinutes(schedule) + takenBreak),
  };
}
