import type { MonthlyReport, OccurrenceKind } from '@meuponto/shared';
import { Card, CardTitle } from '@/components/ui/card';
import { formatShort, plural } from '@/lib/format';
import { Swatch } from './legend';

const KINDS: { kind: OccurrenceKind; label: string; fill: string; stroke: string }[] = [
  { kind: 'late_entry', label: 'Entrada em atraso', fill: 'bg-chart-1', stroke: 'stroke-chart-1' },
  { kind: 'early_leave', label: 'Saída antecipada', fill: 'bg-chart-2', stroke: 'stroke-chart-2' },
  {
    kind: 'irregular_break',
    label: 'Intervalo irregular',
    fill: 'bg-chart-3',
    stroke: 'stroke-chart-3',
  },
  { kind: 'absence', label: 'Ausência', fill: 'bg-chart-4', stroke: 'stroke-chart-4' },
  {
    kind: 'missing_punch',
    label: 'Marcação inconsistente',
    fill: 'bg-chart-5',
    stroke: 'stroke-chart-5',
  },
];
const RADIUS = 40;
const LENGTH = 2 * Math.PI * RADIUS;
const GAP = 3;

export function OccurrencesCard({ report }: { report: MonthlyReport }) {
  const rows = KINDS.map((item) => {
    const { justified, unjustified } = report.totals.occurrences[item.kind];
    const minutes = report.days
      .flatMap((d) => d.occurrences)
      .reduce((sum, o) => sum + (o.kind === item.kind ? o.minutes : 0), 0);
    return { ...item, justified, count: justified + unjustified, minutes };
  });
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const justified = rows.reduce((sum, r) => sum + r.justified, 0);
  const slices = rows.filter((r) => r.count > 0);

  return (
    <Card>
      <CardTitle
        aside={
          total > 0 && (
            <span className="text-xs text-muted">
              {plural(justified, 'justificada', 'justificadas')}
            </span>
          )
        }
      >
        Ocorrências
      </CardTitle>
      <div className="relative mx-auto mb-4 size-36">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
          {total === 0 && (
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              fill="none"
              strokeWidth="14"
              className="stroke-chart-track"
            />
          )}
          {slices.map((slice, index) => {
            const before = slices.slice(0, index).reduce((sum, s) => sum + s.count, 0);
            const gap = slices.length > 1 ? GAP : 0;
            return (
              <circle
                key={slice.kind}
                cx="50"
                cy="50"
                r={RADIUS}
                fill="none"
                strokeWidth="14"
                className={slice.stroke}
                strokeDasharray={`${(slice.count / total) * LENGTH - gap} ${LENGTH}`}
                strokeDashoffset={-(before / total) * LENGTH}
              >
                <title>{`${slice.label}: ${slice.count}`}</title>
              </circle>
            );
          })}
        </svg>
        <p className="absolute inset-0 flex flex-col items-center justify-center">
          <strong className="tabular text-[28px] leading-8 text-navy">{total}</strong>
          <span className="text-xs text-muted">no período</span>
        </p>
      </div>
      <ul className="space-y-1.5 text-[13px]">
        {rows.map((row) => (
          <li key={row.kind} className="flex items-center gap-2">
            <Swatch className={row.count > 0 ? row.fill : 'bg-chart-track'} />
            <span className="min-w-0 flex-1 truncate text-muted">{row.label}</span>
            {row.minutes !== 0 && (
              <span className="tabular text-xs text-muted">{formatShort(row.minutes)}</span>
            )}
            <strong className="tabular w-5 text-right text-navy">{row.count}</strong>
          </li>
        ))}
      </ul>
    </Card>
  );
}
