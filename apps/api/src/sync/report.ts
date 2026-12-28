import { createHash } from 'node:crypto';
import {
  buildMonthlyReport,
  canonicalReportJson,
  scheduleFor,
  toLocal,
  type MonthlyReport,
  type RemoteConfig,
} from '@meuponto/shared';
import type { Queryable } from '../database/database.js';
import {
  loadRemoteConfig,
  toAdjustment,
  toEntry,
  type AdjustmentRow,
  type EntryRow,
} from './records.js';

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Fuso da jornada vigente na data; sem jornada cadastrada, o de Brasília. */
export const timezoneAt = (date: string, schedules: RemoteConfig['schedules']): string =>
  (scheduleFor(date, schedules) ?? schedules[0])?.timezone ?? 'America/Sao_Paulo';

export const localToday = (now: Date, schedules: RemoteConfig['schedules']): string =>
  toLocal(now, timezoneAt(now.toISOString().slice(0, 10), schedules)).localDatetime.slice(0, 10);

export interface ServerReport {
  report: MonthlyReport;
  canonical: string;
  hash: string;
  today: string;
}

/** O cartão segundo os dados do servidor. */
export async function loadReport(
  q: Queryable,
  userId: string,
  reference: string,
  now: Date,
): Promise<ServerReport> {
  const config = await loadRemoteConfig(q, userId);
  const entries = await q.query<EntryRow>('select * from time_entries where user_id = $1', [
    userId,
  ]);
  const adjustments = await q.query<AdjustmentRow>(
    'select * from adjustment_requests where user_id = $1',
    [userId],
  );
  const today = localToday(now, config.schedules);
  const report = buildMonthlyReport({
    reference,
    config,
    entries: entries.map(toEntry),
    adjustments: adjustments.map(toAdjustment),
    today,
  });
  const canonical = canonicalReportJson(report);
  return { report, canonical, hash: sha256(canonical), today };
}

/** Em que dias o cartão assinado difere do atual, para a mensagem dizer onde olhar. */
export function differingDays(signed: string, current: string): string[] {
  const days = (json: string) => {
    try {
      const parsed = JSON.parse(json) as { days?: { date: string }[] };
      return new Map((parsed.days ?? []).map((d) => [String(d.date), JSON.stringify(d)]));
    } catch {
      return new Map<string, string>();
    }
  };
  const a = days(signed);
  return [...days(current)].filter(([date, text]) => a.get(date) !== text).map(([date]) => date);
}

export const formatDate = (date: string): string => date.split('-').reverse().join('/');
