import { Link } from 'react-router-dom';
import { weekday, type DaySummary, type MonthlyReport } from '@meuponto/shared';
import { Card, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { formatDate, formatDayMonth, weekdayShort } from '@/lib/dates';
import { isExcusedAbsence } from '@/lib/day';
import { LegendItem } from './legend';

type Kind = 'done' | 'attention' | 'today' | 'off' | 'future';

const STYLES: Record<Kind, string> = {
  done: 'bg-chart-1 text-white',
  attention: 'bg-danger-tint text-danger-ink ring-2 ring-danger ring-inset',
  today: 'bg-white text-brand ring-2 ring-primary ring-inset',
  off: 'bg-canvas text-muted',
  future: 'bg-[#dedafa] text-lilac-ink',
};
const NAMES: Record<Kind, string> = {
  done: 'completo',
  attention: 'precisa de atenção',
  today: 'em andamento',
  off: 'folga, feriado, férias ou abono',
  future: 'ainda por vir',
};

function kindOf(day: DaySummary): Kind {
  if (day.status === 'complete') return 'done';
  // Folga compensada e falta abonada não pedem nada de ninguém.
  if (isExcusedAbsence(day) || day.occurrences.some((o) => o.kind === 'compensation')) return 'off';
  if (day.status === 'inconsistent' || day.status === 'absent') return 'attention';
  if (day.status === 'in_progress') return 'today';
  if (day.status === 'future' && day.expectedMinutes > 0) return 'future';
  return 'off';
}

export function PeriodCalendar({ report }: { report: MonthlyReport }) {
  const { days, period } = report;
  const workDays = days.filter((d) => d.expectedMinutes > 0);
  const done = workDays.filter((d) => d.status === 'complete').length;
  return (
    <Card className="flex flex-col">
      <CardTitle
        aside={
          <span className="tabular text-xs text-muted">
            {formatDayMonth(period.start)} a {formatDayMonth(period.end)}
          </span>
        }
      >
        Dias do período
      </CardTitle>
      <p className="mb-3 text-[13px] text-muted">
        <strong className="tabular text-2xl text-navy">{done}</strong> de {workDays.length} dias
        úteis completos
      </p>
      <ol className="mx-auto grid w-full max-w-72 grid-cols-7 justify-items-center gap-y-1.5">
        {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((letter, i) => (
          <li key={i} aria-hidden className="text-[11px] leading-5 text-muted">
            {letter}
          </li>
        ))}
        {days.map((day, index) => {
          const kind = kindOf(day);
          const text = `${formatDate(day.date)} ${weekdayShort(day.date)}: ${NAMES[kind]}`;
          const className = cn(
            'tabular flex size-7 items-center justify-center rounded-full text-[11px] font-semibold',
            STYLES[kind],
          );
          return (
            <li
              key={day.date}
              style={index === 0 ? { gridColumnStart: weekday(day.date) + 1 } : undefined}
            >
              {day.status === 'future' || day.status === 'before_tracking' ? (
                <span title={text} className={className}>
                  {day.date.slice(8)}
                </span>
              ) : (
                <Link
                  to={`/historico?ref=${period.reference}&dia=${day.date}`}
                  title={text}
                  aria-label={text}
                  className={className}
                >
                  {day.date.slice(8)}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      <ul className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-4">
        <LegendItem color="bg-chart-1">Completo</LegendItem>
        <LegendItem color="bg-danger">Atenção</LegendItem>
        <LegendItem color="bg-[#dedafa]">Por vir</LegendItem>
      </ul>
    </Card>
  );
}
