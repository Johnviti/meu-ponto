import {
  type AdjustmentRequest,
  EVENT_LABELS,
  formatMinutes,
  OCCURRENCE_LABELS,
  type DaySummary,
  type MonthlyReport,
  type Occurrence,
  type TimeEntry,
} from '@meuponto/shared';
import { formatDate, timeOf } from '@/lib/dates';
import { entryTime, originalOf, voidedEntries } from '@/lib/day';
import { allowanceLabel, exceptionLabel } from '@/lib/labels';

export interface CardLine {
  occurrence: string;
  amount: string;
}

/** Débito e crédito aparecem com o efeito no banco e a causa: nenhum minuto fica sem explicação. */
function describe({ kind, minutes, excusedMinutes }: Occurrence): CardLine {
  const label = excusedMinutes
    ? `${OCCURRENCE_LABELS[kind]} (abonado ${formatMinutes(excusedMinutes)})`
    : OCCURRENCE_LABELS[kind];
  if (minutes === 0) return { occurrence: label, amount: '' };
  return {
    occurrence: `${minutes > 0 ? 'Crédito' : 'Débito'} Banco de Horas - ${label}`,
    amount: formatMinutes(minutes),
  };
}

/** Uma linha por ocorrência; todo dia tem ao menos uma. */
export function linesOf(day: DaySummary): CardLine[] {
  const lines = day.occurrences.map(describe);
  // A folga compensada sem marcações já aparece na própria linha do débito.
  const listed = day.occurrences.some((o) => o.kind === 'compensation');
  for (const allowance of [...day.allowances].reverse())
    if (!(listed && allowance.kind === 'compensation'))
      lines.unshift({ occurrence: allowanceLabel(allowance), amount: '' });
  if (day.exception) lines.unshift({ occurrence: exceptionLabel(day.exception), amount: '' });
  if (lines.length > 0) return lines;
  const note: Partial<Record<DaySummary['status'], string>> = {
    off: 'Folga',
    in_progress: 'Em andamento',
    before_tracking: 'Anterior à implantação',
  };
  return [{ occurrence: note[day.status] ?? '', amount: '' }];
}

/** Só as marcações que valem; ajuste e inclusão levam asterisco e têm nota no rodapé. */
export const marksOf = (day: DaySummary): string =>
  day.entries
    .filter((e) => day.effectiveEntryIds.includes(e.id))
    .map((e) => entryTime(e) + (e.source === 'adjustment' ? '*' : ''))
    .join(' ');

/** O cartão diz o que foi decidido sobre as horas, por quem. */
function outcomeOf({ status, excused, reviewedBy }: AdjustmentRequest): string {
  if (status === 'pending') return ' (em análise)';
  if (excused === null) return '';
  return ` (${excused ? 'abonada' : 'aceita, com desconto'}${reviewedBy ? ` por ${reviewedBy}` : ''})`;
}

export const justificationOf = (day: DaySummary): string =>
  day.adjustments
    .filter((a) => a.status !== 'rejected')
    .map((a) => a.reason + outcomeOf(a))
    .join('; ');

export interface CardNotes {
  /** Ajustadas e incluídas: as que levam asterisco. */
  adjusted: string[];
  /** Fora da coluna de marcações, mas nunca fora do documento. */
  voided: string[];
}

export function notesOf(report: MonthlyReport): CardNotes {
  const subject = (day: DaySummary, entry: TimeEntry) =>
    `${formatDate(day.date)} ${EVENT_LABELS[entry.eventType]} ${entryTime(entry)}`;
  const originalTime = (day: DaySummary, entry: TimeEntry) => {
    const original = originalOf(day, entry);
    return original && original.id !== entry.id ? timeOf(original.localDatetime) : null;
  };
  return {
    adjusted: report.days.flatMap((day) =>
      day.entries
        .filter((e) => e.source === 'adjustment' && day.effectiveEntryIds.includes(e.id))
        .map((entry) => {
          const original = originalTime(day, entry);
          return original
            ? `${subject(day, entry)}: ajustada; horário original ${original}`
            : `${subject(day, entry)}: marcação incluída, sem registro original`;
        }),
    ),
    voided: report.days.flatMap((day) =>
      voidedEntries(day).map(({ entry, reason }) => {
        const original = originalTime(day, entry);
        return [
          `${subject(day, entry)} anulada`,
          original && ` (horário original ${original})`,
          reason && `: ${reason}`,
        ]
          .filter(Boolean)
          .join('');
      }),
    ),
  };
}
