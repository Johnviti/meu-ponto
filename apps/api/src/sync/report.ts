import { createHash } from 'node:crypto';
import {
  buildMonthlyReport,
  canonicalReportJson,
  periodForDate,
  scheduleFor,
  toLocal,
  type AdjustmentRequest,
  type CardStatus,
  type MonthlyReport,
  type RemoteConfig,
  type ReportSignature,
  type TimeEntry,
} from '@meuponto/shared';
import type { Queryable } from '../database/database.js';
import {
  loadRemoteConfig,
  toAdjustment,
  toEntry,
  toSignature,
  type AdjustmentRow,
  type EntryRow,
  type SignatureRow,
} from './records.js';

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Fuso da jornada vigente na data; sem jornada cadastrada, o de Brasília. */
export const timezoneAt = (date: string, schedules: RemoteConfig['schedules']): string =>
  (scheduleFor(date, schedules) ?? schedules[0])?.timezone ?? 'America/Sao_Paulo';

export const localNow = (now: Date, schedules: RemoteConfig['schedules']): string =>
  toLocal(now, timezoneAt(now.toISOString().slice(0, 10), schedules)).localDatetime;

export const localToday = (now: Date, schedules: RemoteConfig['schedules']): string =>
  localNow(now, schedules).slice(0, 10);

export interface ServerReport {
  report: MonthlyReport;
  canonical: string;
  hash: string;
  today: string;
}

/** Tudo de que os cartões de um colaborador dependem. */
export interface ReportData {
  config: RemoteConfig;
  entries: TimeEntry[];
  adjustments: AdjustmentRequest[];
}

export async function loadReportData(q: Queryable, userId: string): Promise<ReportData> {
  const config = await loadRemoteConfig(q, userId);
  const entries = await q.query<EntryRow>('select * from time_entries where user_id = $1', [
    userId,
  ]);
  const adjustments = await q.query<AdjustmentRow>(
    'select * from adjustment_requests where user_id = $1',
    [userId],
  );
  return { config, entries: entries.map(toEntry), adjustments: adjustments.map(toAdjustment) };
}

export function reportFrom(data: ReportData, reference: string, now: Date): ServerReport {
  const nowLocal = localNow(now, data.config.schedules);
  const today = nowLocal.slice(0, 10);
  // nowLocal só pesa no período em curso; o encerrado sai igual ao do aplicativo.
  const report = buildMonthlyReport({ reference, ...data, today, nowLocal });
  const canonical = canonicalReportJson(report);
  return { report, canonical, hash: sha256(canonical), today };
}

/** O cartão segundo os dados do servidor. */
export const loadReport = async (
  q: Queryable,
  userId: string,
  reference: string,
  now: Date,
): Promise<ServerReport> => reportFrom(await loadReportData(q, userId), reference, now);

/** A última gravada: signed_at vem do relógio do computador do colaborador. */
export async function latestSignature(
  q: Queryable,
  userId: string,
  reference: string,
): Promise<ReportSignature | null> {
  const [row] = await q.query<SignatureRow>(
    `select * from report_signatures where user_id = $1 and reference = $2
     order by change_seq desc limit 1`,
    [userId, reference],
  );
  return row ? toSignature(row) : null;
}

export function cardStatus(
  { report, hash, today }: ServerReport,
  signature: ReportSignature | null,
): Exclude<CardStatus, 'not_applicable'> {
  if (report.period.end >= today) return 'open';
  if (!signature) return 'awaiting_signature';
  return signature.reportHash === hash ? 'signed' : 'outdated';
}

/** Primeiro e último período com cartão. */
export function referenceRange({ config }: ReportData, today: string) {
  const { closingDay } = config.company;
  return {
    first: periodForDate(config.user.trackingStartDate, closingDay).reference,
    current: periodForDate(today, closingDay).reference,
  };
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
