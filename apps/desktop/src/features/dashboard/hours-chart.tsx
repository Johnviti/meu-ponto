import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DaySummary, MonthlyReport } from '@meuponto/shared';
import { Card } from '@/components/ui/card';
import type { Dashboard } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, weekdayShort } from '@/lib/dates';
import { absenceNote, inconsistencyOf, liveWorkedMinutes } from '@/lib/day';
import { formatHours } from '@/lib/format';
import { calendarNote } from '@/lib/labels';
import { useNow } from '@/hooks/use-now';
import { LegendItem, Swatch } from './legend';

interface Bar {
  day: DaySummary;
  regular: number;
  extra: number;
  missing: number;
}

/** Menos que isto vira um risco de 1 px; o valor continua na dica e no Histórico. */
const VISIBLE_MINUTES = 10;

const RANGES = [
  ['week', 'Últimos 7 dias'],
  ['period', 'Período'],
] as const;

export function HoursChart({ dashboard }: { dashboard: Dashboard }) {
  const [range, setRange] = useState<'week' | 'period'>('period');
  const { report } = dashboard.period;
  const live = liveWorkedMinutes(dashboard, useNow());
  const elapsed = report.days.filter(
    (d) => d.status !== 'future' && d.status !== 'before_tracking',
  );
  const bars = (range === 'week' ? elapsed.slice(-7) : elapsed).map((day) =>
    toBar(day, day.date === dashboard.workDate ? live : day.workedMinutes),
  );
  // Linhas de grade sempre em horas cheias; passo maior quando a jornada passa de 10 h.
  const highest = Math.max(480, ...bars.map((b) => b.regular + b.extra + b.missing));
  const step = highest > 600 ? 240 : 120;
  const top = Math.ceil(highest / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step).reverse();

  return (
    <Card className="flex flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-navy">Horas por dia</h2>
        <div
          role="group"
          aria-label="Intervalo do gráfico"
          className="flex rounded-full bg-lilac p-1"
        >
          {RANGES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={range === value}
              onClick={() => setRange(value)}
              className={cn(
                'h-7 rounded-full px-3 text-xs font-semibold',
                range === value ? 'bg-white text-navy shadow-sm' : 'text-lilac-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-52 flex-1 gap-3">
        <div
          aria-hidden
          className="tabular flex flex-col justify-between pb-6 text-right text-[11px] leading-none text-muted"
        >
          {ticks.map((t) => (
            <span key={t}>{t / 60}h</span>
          ))}
        </div>
        <div className="relative flex-1">
          <div
            aria-hidden
            className="absolute inset-0 bottom-6 flex flex-col justify-between py-[5px]"
          >
            {ticks.map((t) => (
              <span key={t} className="h-px bg-line" />
            ))}
          </div>
          <ul className="absolute inset-0 flex justify-around pt-[5px]">
            {bars.map((bar, index) => (
              <Column
                key={bar.day.date}
                bar={bar}
                top={top}
                reference={report.period.reference}
                side={index < 2 ? 'left' : index > bars.length - 3 ? 'right' : 'center'}
                weekday={range === 'week' || bars.length <= 7}
              />
            ))}
          </ul>
        </div>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        <LegendItem color="bg-chart-1">Dentro da jornada</LegendItem>
        <LegendItem color="bg-chart-4">Além da jornada</LegendItem>
        <LegendItem color="hatch">Falta para a jornada</LegendItem>
      </ul>
    </Card>
  );
}

function toBar(day: DaySummary, worked: number): Bar {
  const regular = Math.min(worked, day.expectedMinutes);
  // Em dia inconsistente não se sabe quanto faltou: mostra só o que foi registrado.
  const known = day.status !== 'inconsistent';
  return {
    day,
    regular,
    extra: worked - regular,
    missing: known ? Math.max(0, day.expectedMinutes - worked) : 0,
  };
}

interface ColumnProps {
  bar: Bar;
  top: number;
  reference: MonthlyReport['period']['reference'];
  side: 'left' | 'center' | 'right';
  weekday: boolean;
}

function Column({ bar, top, reference, side, weekday }: ColumnProps) {
  const { day, regular, extra, missing } = bar;
  const height = (minutes: number) => ({ height: `${(minutes / top) * 100}%` });
  const note = noteOf(day);
  const values = [
    ['bg-chart-1', 'Dentro da jornada', regular],
    ['bg-chart-4', 'Além da jornada', extra],
    ['hatch', day.status === 'in_progress' ? 'Ainda falta' : 'Faltou', missing],
  ] as const;
  const shown = values.filter(([, , minutes]) => minutes > 0);
  const label = [
    `${formatDate(day.date)} ${weekdayShort(day.date)}`,
    note,
    ...shown.map(([, name, minutes]) => `${name}: ${formatHours(minutes)}`),
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <li className="group relative h-full min-w-0 flex-1">
      <Link
        to={`/historico?ref=${reference}&dia=${day.date}`}
        aria-label={label}
        className="flex h-full flex-col rounded-lg hover:bg-lilac-soft"
      >
        <span className="flex min-h-0 flex-1 flex-col items-center justify-end gap-0.5 pb-[5px]">
          {missing >= VISIBLE_MINUTES && (
            <span className="hatch w-3/5 max-w-6 rounded-t-[5px]" style={height(missing)} />
          )}
          {extra > 0 && (
            <span className="w-3/5 max-w-6 rounded-t-[5px] bg-chart-4" style={height(extra)} />
          )}
          {regular > 0 && (
            <span
              className={cn(
                'w-3/5 max-w-6 bg-chart-1',
                missing < VISIBLE_MINUTES && !extra && 'rounded-t-[5px]',
              )}
              style={height(regular)}
            />
          )}
          {shown.length === 0 && <span className="size-1.5 rounded-full bg-[#cfd5ea]" />}
        </span>
        <span className="tabular flex h-6 items-end justify-center text-[11px] leading-4 whitespace-nowrap text-muted">
          {weekday && `${weekdayShort(day.date)} `}
          {day.date.slice(8)}
        </span>
      </Link>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute bottom-full z-10 hidden w-48 rounded-control bg-navy p-3 text-xs text-white shadow-lg group-focus-within:block group-hover:block',
          side === 'left' && 'left-0',
          side === 'right' && 'right-0',
          side === 'center' && 'left-1/2 -translate-x-1/2',
        )}
      >
        <p className="font-semibold">
          {formatDate(day.date)} {weekdayShort(day.date)}
        </p>
        {note && <p className="text-[#c9cde4]">{note}</p>}
        {shown.map(([color, name, minutes]) => (
          <p key={name} className="mt-1 flex items-center gap-1.5">
            <Swatch className={color} />
            <span className="flex-1 text-[#c9cde4]">{name}</span>
            <strong className="tabular">{formatHours(minutes)}</strong>
          </p>
        ))}
      </div>
    </li>
  );
}

function noteOf(day: DaySummary): string | null {
  const calendar = calendarNote(day);
  if (calendar) return calendar;
  if (day.status === 'off') return 'Folga';
  if (day.status === 'absent') return absenceNote(day);
  if (day.status === 'in_progress') return 'Em andamento';
  if (day.status === 'inconsistent') return inconsistencyOf(day);
  return null;
}
