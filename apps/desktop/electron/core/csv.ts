import {
  effectiveEntries,
  EVENT_TYPES,
  formatMinutes,
  OCCURRENCE_LABELS,
  type DaySummary,
  type MonthlyReport,
} from '@meuponto/shared';
import { formatDate } from './format';

const STATUS_LABELS: Record<DaySummary['status'], string> = {
  future: 'Futuro',
  in_progress: 'Em andamento',
  complete: 'Completo',
  inconsistent: 'Marcação inconsistente',
  absent: 'Ausência',
  off: 'Sem jornada',
  before_tracking: 'Antes da implantação',
};

const HEADER = [
  'Data',
  'Situação',
  'Entrada',
  'Início do almoço',
  'Retorno do almoço',
  'Saída',
  'Trabalhado',
  'Previsto',
  'Saldo',
  'Ocorrências',
  'Solicitações',
];

/** Texto digitado por alguém nunca pode virar fórmula ao abrir na planilha. */
function text(value: string): string {
  return quote(/^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value);
}

const quote = (value: string) =>
  /[";\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

export function reportCsv(report: MonthlyReport): string {
  const rows = report.days.map((day) => {
    const effective = effectiveEntries(day.entries);
    const punches = EVENT_TYPES.map(
      (type) => effective.find((e) => e.eventType === type)?.localDatetime.slice(11, 16) ?? '',
    );
    const notes = [
      ...(day.exception ? [day.exception.label] : []),
      ...day.allowances.map((a) =>
        a.kind === 'partial' ? `${a.label}, abono de ${formatMinutes(a.minutes ?? 0)}` : a.label,
      ),
    ];
    const status = notes.length
      ? `${STATUS_LABELS[day.status]} (${notes.join('; ')})`
      : STATUS_LABELS[day.status];
    return [
      formatDate(day.date),
      text(status),
      ...punches,
      formatMinutes(day.workedMinutes),
      formatMinutes(day.expectedMinutes),
      formatMinutes(day.balanceMinutes),
      text(
        day.occurrences
          .map((o) => OCCURRENCE_LABELS[o.kind] + (o.excusedMinutes ? ' (abonado)' : ''))
          .join(', '),
      ),
      text(day.adjustments.map((a) => a.reason).join(' | ')),
    ].join(';');
  });
  // BOM: sem ele o Excel abre os acentos errados.
  return `\uFEFF${[HEADER.join(';'), ...rows].join('\r\n')}\r\n`;
}
