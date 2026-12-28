import type { ReactNode } from 'react';
import { CircleAlert, Coffee, LogIn, LogOut, Undo2, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EVENT_LABELS, EVENT_TYPES, periodForDate, type EventType } from '@meuponto/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import type { Dashboard } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDayMonth } from '@/lib/dates';
import { effectiveByType, entryTime, EXPECTED_KEYS, voidedEntries } from '@/lib/day';
import { STORAGE_LABELS } from '@/lib/labels';

const ICONS: Record<EventType, LucideIcon> = {
  clock_in: LogIn,
  break_start: Coffee,
  break_end: Undo2,
  clock_out: LogOut,
};

export function TodayCard({ dashboard }: { dashboard: Dashboard }) {
  const { today, expected, period } = dashboard;
  const entries = effectiveByType(today);
  const voided = voidedEntries(today);
  const next = dashboard.actions[0];
  const { reference } = periodForDate(today.date, period.report.company.closingDay);

  return (
    <Card data-tour="today">
      <CardTitle
        aside={
          <span className="tabular text-xs text-muted">{formatDayMonth(dashboard.workDate)}</span>
        }
      >
        Marcações de hoje
      </CardTitle>
      <ol className="divide-y divide-line">
        {EVENT_TYPES.map((type) => {
          const [entry, ...others] = entries[type];
          const planned = expected[EXPECTED_KEYS[type]];
          const status = entry && period.syncStatus[entry.id];
          const Icon = ICONS[type];
          return (
            <li key={type} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              <span
                aria-hidden
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-control',
                  entry
                    ? 'bg-success-tint text-success-ink'
                    : type === next
                      ? 'bg-lilac text-lilac-ink'
                      : 'bg-canvas text-muted',
                )}
              >
                <Icon className="size-[18px]" />
              </span>
              <div className="grid min-w-0 flex-1 grid-cols-[1fr_auto] items-center gap-x-3">
                <span className="font-semibold text-navy">{EVENT_LABELS[type]}</span>
                <span className="tabular text-right text-base font-bold text-navy">
                  {entry ? entryTime(entry) : <span className="font-medium text-muted">--:--</span>}
                </span>
                <span className="text-xs text-muted">
                  {planned ? `Previsto ${planned}` : 'Sem horário previsto'}
                </span>
                <span className="flex items-center justify-end gap-1.5">
                  {entry?.clockSuspect && (
                    <span title={entry.clockNote ?? undefined}>
                      <Badge tone="warning">
                        <CircleAlert className="size-3" aria-hidden /> Relógio a conferir
                      </Badge>
                    </span>
                  )}
                  {status && (
                    <Badge tone={STORAGE_LABELS[status].tone}>{STORAGE_LABELS[status].text}</Badge>
                  )}
                </span>
                {others.map((other) => (
                  <ExtraEntry key={other.id} time={entryTime(other)}>
                    <Badge tone="danger">Repetida</Badge>
                  </ExtraEntry>
                ))}
                {others.length > 0 && (
                  <Link
                    to={`/historico?ref=${reference}&dia=${today.date}`}
                    className="col-span-2 text-xs font-semibold text-danger-ink underline"
                  >
                    Há marcação repetida. Pedir para anular a indevida
                  </Link>
                )}
                {voided
                  .filter((v) => v.entry.eventType === type)
                  .map((v) => (
                    <ExtraEntry key={v.entry.id} time={entryTime(v.entry)} struck>
                      <Badge tone="neutral">Anulada</Badge>
                    </ExtraEntry>
                  ))}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Marcação do mesmo tipo além da que abre a linha: repetida ou já anulada. */
function ExtraEntry(props: { time: string; struck?: boolean; children: ReactNode }) {
  return (
    <span className="col-span-2 mt-1 flex items-center justify-end gap-2">
      {props.children}
      <span
        className={cn(
          'tabular font-semibold',
          props.struck ? 'text-muted line-through' : 'text-danger-ink',
        )}
      >
        {props.time}
      </span>
    </span>
  );
}
