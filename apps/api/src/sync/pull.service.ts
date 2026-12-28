import { Inject, Injectable } from '@nestjs/common';
import type { PullResponse } from '@meuponto/shared';
import type { AuthContext } from '../auth/auth.service.js';
import { ApiException } from '../common/errors.js';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { DATABASE, lockUser, type Database } from '../database/database.js';
import {
  loadRemoteConfig,
  toAdjustment,
  toEntry,
  toSignature,
  type AdjustmentRow,
  type EntryRow,
  type SignatureRow,
} from './records.js';

export const PULL_PAGE_SIZE = 500;

@Injectable()
export class PullService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async pull({ userId, deviceId }: AuthContext, cursor: string): Promise<PullResponse> {
    if (!/^\d{1,15}$/.test(cursor))
      throw new ApiException(400, 'INVALID_CURSOR', 'Cursor inválido.');
    return this.db.transaction(async (tx) => {
      // As consultas abaixo precisam ver o mesmo instante; ninguém grava para o usuário enquanto isto.
      await lockUser(tx, userId);
      const [sequence] = await tx.query<{ last_value: number }>(
        'select last_value from sync_change_seq',
      );
      // Cursor à frente do banco: ele foi recriado ou restaurado. Recomeça do zero.
      const from = Number(cursor) > sequence!.last_value ? 0 : Number(cursor);

      const page = await tx.query<{ change_seq: number }>(
        `select change_seq from (
           select change_seq from time_entries where user_id = $1 and change_seq > $2
           union all select change_seq from adjustment_requests where user_id = $1 and change_seq > $2
           union all select change_seq from report_signatures where user_id = $1 and change_seq > $2
         ) changes order by change_seq limit $3`,
        [userId, from, PULL_PAGE_SIZE + 1],
      );
      const hasMore = page.length > PULL_PAGE_SIZE;
      const to = page.slice(0, PULL_PAGE_SIZE).at(-1)?.change_seq ?? from;
      const rows = <T>(table: 'time_entries' | 'adjustment_requests' | 'report_signatures') =>
        tx.query<T>(
          `select * from ${table} where user_id = $1 and change_seq > $2 and change_seq <= $3 order by change_seq`,
          [userId, from, to],
        );
      const entries = await rows<EntryRow>('time_entries');
      const adjustments = await rows<AdjustmentRow>('adjustment_requests');
      const signatures = await rows<SignatureRow>('report_signatures');
      await tx.query('update devices set last_sync_at = now() where user_id = $1 and id = $2', [
        userId,
        deviceId,
      ]);

      const meta = (r: EntryRow | AdjustmentRow | SignatureRow) => ({
        recordedAtServer: r.recorded_at_server,
        conflictReason: r.conflict_reason,
      });
      return {
        serverTime: this.config.now().toISOString(),
        cursor: String(to),
        hasMore,
        config: await loadRemoteConfig(tx, userId),
        entries: entries.map((r) => ({ entry: toEntry(r), ...meta(r) })),
        adjustments: adjustments.map((r) => ({ request: toAdjustment(r), ...meta(r) })),
        signatures: signatures.map((r) => ({ signature: toSignature(r), ...meta(r) })),
      };
    });
  }
}
