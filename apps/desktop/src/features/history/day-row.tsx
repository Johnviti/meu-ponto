import type { ReactNode } from 'react';
import { CloudUpload, TriangleAlert } from 'lucide-react';
import type { DaySummary, SyncStatus } from '@meuponto/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { formatDate, weekdayShort } from '@/lib/dates';
import {
  absenceNote,
  effectiveByType,
  entryTime,
  inconsistencyOf,
  overtimeOf,
  unsyncedStatus,
  voidedEntries,
} from '@/lib/day';
import { formatShort } from '@/lib/format';
import { calendarNote, STORAGE_LABELS } from '@/lib/labels';
import { dayAction } from './filters';

const PUNCHES = [
  ['clock_in', 'Entrada'],
  ['break_start', 'Almoço'],
  ['break_end', 'Retorno'],
  ['clock_out', 'Saída'],
] as const;

const COLUMNS =
  'grid grid-cols-[132px_repeat(4,minmax(0,1fr))_minmax(0,1.1fr)_minmax(0,1.1fr)_124px] gap-2 px-3';

/** Só visual: cada valor da linha leva o próprio rótulo para leitores de tela. */
export function DayListHeader() {
  return (
    <div
      aria-hidden
      className={cn(
        COLUMNS,
        'rounded-control bg-lilac py-2.5 text-xs font-semibold text-lilac-ink',
      )}
    >
      <span>Dia</span>
      {PUNCHES.map(([type, label]) => (
        <span key={type}>{label}</span>
      ))}
      <span>Horas extras</span>
      <span>Ausências</span>
      <span />
    </div>
  );
}

interface DayRowProps {
  day: DaySummary;
  syncStatus: Record<string, SyncStatus>;
  onOpen: () => void;
}

export function DayRow({ day, syncStatus, onOpen }: DayRowProps) {
  const entries = effectiveByType(day);
  const voided = voidedEntries(day);
  const overtime = overtimeOf(day);
  const unsynced = unsyncedStatus(day, syncStatus);
  const action = dayAction(day);
  const date = `${formatDate(day.date)} ${weekdayShort(day.date)}.`;

  return (
    <li className={cn(COLUMNS, 'min-h-14 items-center py-2 hover:bg-lilac-soft')}>
      <div>
        <p className="tabular text-[13px] font-semibold whitespace-nowrap text-navy">{date}</p>
        <DayNote day={day} />
      </div>
      {PUNCHES.map(([type, label]) => {
        const valid = entries[type];
        const repeated = valid.length > 1;
        return (
          <Block
            key={type}
            label={repeated ? `${label} (${valid.length})` : label}
            className={repeated ? 'text-danger-ink' : undefined}
          >
            {valid.length === 0 && <span className="font-normal text-muted">-</span>}
            {valid.map((entry) => (
              <span key={entry.id} className="block">
                {entryTime(entry)}
                {entry.source === 'adjustment' && <span title="Marcação ajustada">*</span>}
              </span>
            ))}
            {voided
              .filter((v) => v.entry.eventType === type)
              .map(({ entry }) => (
                <span key={entry.id} className="block text-[11px] font-normal text-muted">
                  <s>{entryTime(entry)}</s> anulada
                </span>
              ))}
          </Block>
        );
      })}
      <Block label="Horas extras" className={overtime > 0 ? 'text-brand' : 'text-muted'}>
        {overtime > 0 ? formatShort(overtime) : '-'}
      </Block>
      <Block label="Ausências" className={day.debitMinutes < 0 ? 'text-danger-ink' : 'text-muted'}>
        {day.debitMinutes < 0 ? formatShort(day.debitMinutes) : '-'}
      </Block>
      <div className="flex items-center justify-end gap-1.5">
        {unsynced && (
          <span title={STORAGE_LABELS[unsynced].text}>
            {STORAGE_LABELS[unsynced].tone === 'danger' ? (
              <TriangleAlert className="size-4 text-danger-ink" aria-hidden />
            ) : (
              <CloudUpload className="size-4 text-warning-ink" aria-hidden />
            )}
            <span className="sr-only">{STORAGE_LABELS[unsynced].text}</span>
          </span>
        )}
        <Button
          variant={action.variant}
          size="sm"
          className="w-[98px] px-0"
          aria-label={`${action.text}: ${date}`}
          onClick={onOpen}
        >
          {action.text}
        </Button>
      </div>
    </li>
  );
}

function DayNote({ day }: { day: DaySummary }) {
  const calendar = calendarNote(day);
  if (calendar)
    return (
      <p
        className={cn(
          'text-xs font-semibold',
          day.exception?.kind === 'holiday' || day.exception?.kind === 'day_off'
            ? 'text-holiday-ink'
            : 'text-leave-ink',
        )}
      >
        {calendar}
      </p>
    );
  if (day.status === 'off') return <p className="text-xs text-muted">Folga</p>;
  if (day.status === 'in_progress') return <p className="text-xs text-success-ink">Em andamento</p>;
  if (day.status === 'inconsistent')
    return <p className="text-xs font-semibold text-danger-ink">{inconsistencyOf(day)}</p>;
  if (day.status === 'absent')
    return (
      <p
        className={cn(
          'text-xs font-semibold',
          day.debitMinutes < 0 ? 'text-danger-ink' : 'text-leave-ink',
        )}
      >
        {absenceNote(day)}
      </p>
    );
  return null;
}

function Block(props: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="sr-only">{props.label}</p>
      <div className={cn('tabular text-sm font-semibold whitespace-nowrap', props.className)}>
        {props.children}
      </div>
    </div>
  );
}
