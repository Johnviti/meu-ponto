import { useState, type ComponentProps, type ReactNode } from 'react';
import {
  EVENT_LABELS,
  OCCURRENCE_LABELS,
  type AdjustmentRequest,
  type DaySummary,
  type SyncStatus,
  type TimeEntry,
} from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { formatDate, timeOf, weekdayShort } from '@/lib/dates';
import { entryTime, voidedEntries, type VoidedEntry } from '@/lib/day';
import { formatHours, formatShort } from '@/lib/format';
import {
  ADJUSTMENT_KIND_LABELS,
  adjustmentStatusLabel,
  calendarNote,
  STORAGE_LABELS,
} from '@/lib/labels';
import { AdjustmentForm } from './adjustment-form';

interface DayDialogProps {
  day: DaySummary;
  /** Só do próprio computador; no ponto dos outros tudo já está no servidor. */
  syncStatus?: Record<string, SyncStatus>;
  /** Presente quando é o RH ajustando, e não a pessoa pedindo. */
  direct?: ComponentProps<typeof AdjustmentForm>['direct'];
  /** Acima dos dados do dia. */
  header?: ReactNode;
  title?: string;
  onCreated: () => Promise<void>;
  onClose: () => void;
}

export function DayDialog(props: DayDialogProps) {
  const { day, syncStatus = {}, direct, header, onCreated, onClose } = props;
  const [created, setCreated] = useState(false);
  const [busy, setBusy] = useState(false);
  const voided = voidedEntries(day);
  const canRequest = day.status !== 'future' && day.status !== 'before_tracking';

  return (
    <Dialog
      wide
      busy={busy}
      onClose={onClose}
      title={props.title ?? `${formatDate(day.date)} ${weekdayShort(day.date)}.`}
      footer={
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-5">
        {header}
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <Fact label="Trabalhadas">{formatHours(day.workedMinutes)}</Fact>
          <Fact label="Previstas">{formatHours(day.expectedMinutes)}</Fact>
          <Fact label="Saldo do dia">{formatHours(day.balanceMinutes)}</Fact>
          {calendarNote(day) && <Fact label="Calendário">{calendarNote(day)}</Fact>}
          {day.occurrences.length > 0 && (
            <Fact label="Ocorrências">
              {day.occurrences
                .map(
                  (o) =>
                    OCCURRENCE_LABELS[o.kind] +
                    (o.minutes ? ` ${formatShort(o.minutes)}` : '') +
                    (o.excusedMinutes ? ` (abonado ${formatShort(o.excusedMinutes)})` : ''),
                )
                .join(', ')}
            </Fact>
          )}
        </dl>

        <Section title="Marcações">
          {day.entries.length === 0 ? (
            <p className="text-[13px] text-muted">Nenhuma marcação neste dia.</p>
          ) : (
            <ul className="divide-y divide-line">
              {/* O registro da anulação aparece na própria marcação anulada, não como outra marcação. */}
              {day.entries
                .filter((entry) => !entry.isVoid)
                .map((entry) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    valid={day.effectiveEntryIds.includes(entry.id)}
                    voided={voided.find((v) => v.entry.id === entry.id)}
                    status={syncStatus[entry.id]}
                  />
                ))}
            </ul>
          )}
        </Section>

        {day.adjustments.length > 0 && (
          <Section title="Solicitações">
            <ul className="divide-y divide-line">
              {day.adjustments.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  target={day.entries.find((e) => e.id === request.timeEntryId)}
                  status={syncStatus[request.id]}
                />
              ))}
            </ul>
          </Section>
        )}

        {created && (
          <Alert
            tone="success"
            live
            action={
              <Button variant="outline" size="sm" onClick={() => setCreated(false)}>
                {direct ? 'Fazer outro' : 'Fazer outra'}
              </Button>
            }
          >
            {direct
              ? 'Ajuste salvo. Ele já vale no cartão.'
              : 'Solicitação registrada e salva neste computador. Ela vale depois da aprovação do gestor ou do RH.'}
          </Alert>
        )}
        {canRequest && !created && (
          <Section title={direct ? 'Novo ajuste' : 'Nova solicitação'}>
            <AdjustmentForm
              day={day}
              direct={direct}
              onBusyChange={setBusy}
              onCreated={async () => {
                setCreated(true);
                await onCreated();
              }}
            />
          </Section>
        )}
      </div>
    </Dialog>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="tabular font-semibold text-navy">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-[13px] font-semibold text-navy">{title}</h3>
      {children}
    </section>
  );
}

function StorageBadge({ status }: { status: SyncStatus | undefined }) {
  return status && <Badge tone={STORAGE_LABELS[status].tone}>{STORAGE_LABELS[status].text}</Badge>;
}

interface EntryRowProps {
  entry: TimeEntry;
  valid: boolean;
  voided: VoidedEntry | undefined;
  status: SyncStatus | undefined;
}

function EntryRow({ entry, valid, voided, status }: EntryRowProps) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
      <span
        className={cn(
          'tabular min-w-12 text-base font-semibold text-navy',
          !valid && 'text-muted line-through',
        )}
      >
        {entryTime(entry)}
      </span>
      <span className="flex-1">
        {EVENT_LABELS[entry.eventType]}
        {!valid && !voided && (
          <span className="text-muted"> - original, substituída por ajuste</span>
        )}
        {entry.source === 'adjustment' && <span className="text-muted"> - ajuste aprovado</span>}
        {voided?.reason && (
          <span className="block text-xs break-words text-muted">Motivo: {voided.reason}</span>
        )}
        {entry.clockSuspect && (
          <span className="block text-xs text-warning-ink">
            {entry.clockNote ?? 'O relógio do computador parecia incorreto nesta marcação.'}
          </span>
        )}
      </span>
      {voided && <Badge tone="danger">Anulada</Badge>}
      <StorageBadge status={status} />
    </li>
  );
}

interface RequestRowProps {
  request: AdjustmentRequest;
  /** Marcação que a solicitação corrige ou anula. */
  target: TimeEntry | undefined;
  status: SyncStatus | undefined;
}

function RequestRow({ request, target, status }: RequestRowProps) {
  const eventType = request.eventType ?? target?.eventType;
  const details = [
    eventType && EVENT_LABELS[eventType],
    target && `das ${entryTime(target)}`,
    request.requestedLocalDatetime && `para ${timeOf(request.requestedLocalDatetime)}`,
  ].filter(Boolean);
  const state = adjustmentStatusLabel(request);
  return (
    <li className="py-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 font-semibold">
          {ADJUSTMENT_KIND_LABELS[request.kind]}
          {details.length > 0 && `: ${details.join(' ')}`}
        </span>
        <StorageBadge status={status} />
        <Badge tone={state.tone}>{state.text}</Badge>
      </div>
      <p className="break-words text-muted">{request.reason}</p>
      {request.reviewNote && (
        <p className="break-words">
          <strong>Resposta de {request.reviewedBy ?? 'quem analisou'}:</strong> {request.reviewNote}
        </p>
      )}
    </li>
  );
}
