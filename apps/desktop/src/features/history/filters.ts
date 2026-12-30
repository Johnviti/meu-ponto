import type { DaySummary, OccurrenceKind, SyncStatus } from '@meuponto/shared';
import { unsyncedStatus } from '@/lib/day';

export type HistoryTab = 'all' | 'to_justify' | 'justified' | 'inconsistent' | 'unsynced';

export const HISTORY_TABS: [HistoryTab, string][] = [
  ['all', 'Todos'],
  ['to_justify', 'Justificar'],
  ['justified', 'Justificados'],
  ['inconsistent', 'Inconsistentes'],
  ['unsynced', 'Pendentes de envio'],
];

/** Mesma regra dos totais do cartão: só conta o que foi aprovado. */
const isJustified = (day: DaySummary) => day.adjustments.some((a) => a.status === 'approved');

/** Pedido em análise já foi a resposta da pessoa; folga compensada não pede explicação. */
const asksForReason = (day: DaySummary) =>
  !day.adjustments.some((a) => a.status !== 'rejected') &&
  day.occurrences.some(
    (o) => (o.minutes < 0 && o.kind !== 'compensation') || o.kind === 'missing_punch',
  );

/** Um ajuste aprovado pode não resolver o dia inteiro: ainda sobra marcação repetida ou esquecida. */
const isUnresolved = (day: DaySummary) =>
  day.status === 'inconsistent' &&
  !day.adjustments.some(
    (a) => a.status === 'pending' || (a.kind === 'justification' && a.status === 'approved'),
  );

export const needsJustification = (day: DaySummary): boolean =>
  isUnresolved(day) || asksForReason(day);

export function inTab(
  day: DaySummary,
  tab: HistoryTab,
  syncStatus: Record<string, SyncStatus>,
): boolean {
  switch (tab) {
    case 'all':
      return true;
    case 'to_justify':
      return needsJustification(day);
    case 'justified':
      return isJustified(day);
    case 'inconsistent':
      return day.status === 'inconsistent';
    case 'unsynced':
      return unsyncedStatus(day, syncStatus) !== null;
  }
}

export const hasOccurrence = (day: DaySummary, kind: OccurrenceKind | ''): boolean =>
  !kind || day.occurrences.some((o) => o.kind === kind);

/** Texto e cor do botão da linha: a situação que mais pede atenção. */
export function dayAction(day: DaySummary): {
  text: string;
  variant: 'ghost' | 'soft' | 'primary' | 'success' | 'warning' | 'dangerOutline';
} {
  if (day.adjustments.some((a) => a.status === 'pending'))
    return { text: 'Pendente', variant: 'warning' };
  if (isUnresolved(day)) return { text: 'Corrigir', variant: 'primary' };
  if (isJustified(day)) {
    const explained = day.adjustments.filter(
      (a) => a.kind === 'justification' && a.status === 'approved',
    );
    if (explained.some((a) => a.excused)) return { text: 'Abonado', variant: 'success' };
    return { text: explained.length ? 'Justificado' : 'Ajustado', variant: 'success' };
  }
  if (day.adjustments.length > 0) return { text: 'Recusado', variant: 'dangerOutline' };
  if (needsJustification(day)) return { text: 'Justificar', variant: 'soft' };
  return { text: 'Detalhes', variant: 'ghost' };
}
