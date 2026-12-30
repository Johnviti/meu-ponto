import {
  AdjustmentError,
  adjustmentRequestSchema,
  newAdjustmentSchema,
  planAdjustment,
  type AdjustmentPlan,
  type AdjustmentRequest,
  type NewAdjustment,
} from '@meuponto/shared';
import { randomUUID } from 'node:crypto';
import { AppFailure } from './errors';
import type { ReportService } from './reports';
import type { SessionService } from './session';
import type { Store } from './store';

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
    const workDate = 'workDate' in input ? input.workDate : (target?.workDate ?? ctx.today);
    let plan: AdjustmentPlan;
    try {
      plan = planAdjustment(input, {
        nowLocal: ctx.nowLocal,
        trackingStartDate: ctx.config.user.trackingStartDate,
        target,
        entries: this.store
          .entriesSince(ctx.userId, workDate)
          .filter((e) => e.workDate === workDate),
        pending: this.store
          .adjustments(ctx.userId)
          .filter((a) => a.workDate === workDate && a.status === 'pending'),
      });
    } catch (error) {
      throw error instanceof AdjustmentError ? new AppFailure('VALIDATION', error.message) : error;
    }

    const now = ctx.now.toISOString();
    const payload = adjustmentRequestSchema.parse({
      id: randomUUID(),
      userId: ctx.userId,
      deviceId: this.session.deviceId,
      ...plan,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      excused: null,
      createdAt: now,
    });
    this.store.record({ kind: 'adjustment_request', payload }, now);
    return payload;
  }
}
