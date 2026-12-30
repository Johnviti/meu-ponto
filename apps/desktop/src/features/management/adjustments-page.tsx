import { useCallback, useState } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import {
  effectiveEntries,
  EVENT_LABELS,
  type AdjustmentList,
  type ManagedAdjustment,
  type ManagementScope,
} from '@meuponto/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { useFreshPending } from '@/hooks/use-pending';
import { useQuery } from '@/hooks/use-query';
import { cn } from '@/lib/cn';
import { formatDate, formatInstant, timeOf, weekdayShort } from '@/lib/dates';
import { entryTime } from '@/lib/day';
import { firstAndLast } from '@/lib/format';
import { ADJUSTMENT_KIND_LABELS, adjustmentStatusLabel } from '@/lib/labels';
import { PersonCell } from './parts';

/** excused e debit são as duas formas de aprovar uma justificativa. */
type Decision = 'approved' | 'excused' | 'debit' | 'rejected';

const DECISIONS: Record<Decision, { title: string; confirm: string; done: string }> = {
  approved: { title: 'Aprovar solicitação', confirm: 'Aprovar', done: 'aprovada' },
  excused: { title: 'Abonar as horas', confirm: 'Abonar', done: 'abonada' },
  debit: { title: 'Aceitar e descontar', confirm: 'Aceitar e descontar', done: 'aceita com desconto' },
  rejected: { title: 'Recusar solicitação', confirm: 'Recusar', done: 'recusada' },
};

const LISTS: [AdjustmentList, string][] = [
  ['pending', 'Pendentes'],
  ['decided', 'Decididas'],
];

export function AdjustmentsPage({ scope }: { scope: ManagementScope }) {
  const [list, setList] = useState<AdjustmentList>('pending');
  const load = useCallback(
    () => window.meuPonto.management.adjustments({ scope, list }),
    [scope, list],
  );
  const { data, error, reload } = useQuery(load);
  const reloadPending = useFreshPending();
  const [deciding, setDeciding] = useState<{ item: ManagedAdjustment; decision: Decision }>();

  return (
    <>
      <div
        role="group"
        aria-label="Filtrar solicitações"
        className="flex w-fit rounded-control bg-white p-1 shadow-card"
      >
        {LISTS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={list === value}
            onClick={() => setList(value)}
            className={cn(
              'h-8 rounded-[9px] px-4 text-[13px] font-semibold transition-colors',
              list === value ? 'bg-lilac text-lilac-ink' : 'text-muted hover:text-navy',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data?.items.length === 0 && (
        <Card data-tour="requests">
          <Empty title={list === 'pending' ? 'Nada para decidir' : 'Nenhuma decisão ainda'}>
            {list === 'pending'
              ? 'Quando alguém pedir uma correção ou justificar um dia, o pedido aparece aqui.'
              : 'As solicitações aprovadas e recusadas ficam guardadas aqui.'}
          </Empty>
        </Card>
      )}
      {!!data?.items.length && (
        <ul data-tour="requests" className="grid gap-4 min-[1240px]:grid-cols-2">
          {data.items.map((item) => (
            <li key={item.request.id}>
              <Request item={item} onDecide={(decision) => setDeciding({ item, decision })} />
            </li>
          ))}
        </ul>
      )}
      {data?.hasMore && (
        <p className="text-center text-[13px] text-muted">
          {list === 'pending'
            ? `Estas são as ${data.items.length} mais antigas. As outras aparecem conforme você decide.`
            : `Estas são as ${data.items.length} mais recentes.`}
        </p>
      )}
      {deciding && (
        <DecisionDialog
          key={deciding.item.request.id}
          scope={scope}
          {...deciding}
          onClose={() => setDeciding(undefined)}
          onDone={() => {
            setDeciding(undefined);
            void reload();
            void reloadPending();
          }}
        />
      )}
    </>
  );
}

const dayOf = ({ request, target }: ManagedAdjustment) => target?.workDate ?? request.workDate;

function Request(props: { item: ManagedAdjustment; onDecide: (decision: Decision) => void }) {
  const { item, onDecide } = props;
  const { request, person } = item;
  const timezone = useTimezone();
  const state = adjustmentStatusLabel(request);
  const date = dayOf(item);
  return (
    <Card className="flex h-full flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <PersonCell person={person} />
        <span className="tabular shrink-0 text-right text-xs text-muted">
          Pedido em
          <span className="block">{formatInstant(request.createdAt, timezone)}</span>
        </span>
      </div>
      <div className="rounded-[14px] bg-lilac-soft px-4 py-3">
        <p className="text-xs font-semibold text-lilac-ink">
          {ADJUSTMENT_KIND_LABELS[request.kind]} · {formatDate(date)} {weekdayShort(date)}.
        </p>
        <Change item={item} />
      </div>
      <p className="text-[13px] break-words">
        <span className="text-muted">Motivo: </span>
        {request.reason}
      </p>
      <DayMarks item={item} />
      <div className="mt-auto flex flex-wrap items-center justify-end gap-2">
        {item.canDecide && (
          <>
            <Button
              variant="dangerOutline"
              aria-label={`Recusar solicitação de ${person.name}`}
              onClick={() => onDecide('rejected')}
            >
              <X className="size-4" aria-hidden /> Recusar
            </Button>
            {request.kind === 'justification' ? (
              <>
                <Button
                  variant="outline"
                  aria-label={`Aceitar e descontar a justificativa de ${person.name}`}
                  onClick={() => onDecide('debit')}
                >
                  Aceitar e descontar
                </Button>
                <Button
                  aria-label={`Abonar as horas de ${person.name}`}
                  onClick={() => onDecide('excused')}
                >
                  <Check className="size-4" aria-hidden /> Abonar horas
                </Button>
              </>
            ) : (
              <Button
                aria-label={`Aprovar solicitação de ${person.name}`}
                onClick={() => onDecide('approved')}
              >
                <Check className="size-4" aria-hidden /> Aprovar
              </Button>
            )}
          </>
        )}
        {request.status !== 'pending' && (
          <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <Badge tone={state.tone}>{state.text}</Badge>
            <span>
              por {request.reviewedBy}
              {request.reviewedAt && `, em ${formatInstant(request.reviewedAt, timezone)}`}
            </span>
            {request.reviewNote && (
              <span className="w-full break-words">Resposta: {request.reviewNote}</span>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/** O que muda no ponto se for aprovado. */
function Change({ item: { request, target } }: { item: ManagedAdjustment }) {
  const eventType = target?.eventType ?? request.eventType;
  if (request.kind === 'justification' || !eventType)
    return (
      <p className="mt-1 text-sm font-semibold text-navy">
        Não muda horários. Você decide se as horas saem do banco
      </p>
    );
  const wanted = request.requestedLocalDatetime && timeOf(request.requestedLocalDatetime);
  return (
    <p className="tabular mt-1 flex flex-wrap items-center gap-2 text-lg font-bold text-navy">
      <span className="text-sm font-semibold">{EVENT_LABELS[eventType]}</span>
      {target ? (
        <s className="font-semibold text-muted">{entryTime(target)}</s>
      ) : (
        <span className="text-sm font-semibold text-muted">sem marcação</span>
      )}
      <ArrowRight className="size-4 text-muted" aria-label="passa a" />
      {wanted ?? <span className="text-sm text-danger-ink">anulada</span>}
    </p>
  );
}

function DayMarks({ item }: { item: ManagedAdjustment }) {
  const valid = effectiveEntries(item.day);
  return (
    <p className="tabular text-xs text-muted">
      Marcações que valem no dia:{' '}
      {valid.length ? (
        valid.map((e, i) => (
          <span key={e.id}>
            {i > 0 && ' · '}
            {EVENT_LABELS[e.eventType]} <strong className="text-ink">{entryTime(e)}</strong>
          </span>
        ))
      ) : (
        <strong className="text-ink">nenhuma</strong>
      )}
    </p>
  );
}

const MIN_NOTE = 5;

function DecisionDialog(props: {
  scope: ManagementScope;
  item: ManagedAdjustment;
  decision: Decision;
  onClose: () => void;
  onDone: () => void;
}) {
  const { scope, item, decision, onClose, onDone } = props;
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const rejecting = decision === 'rejected';
  const invalid = rejecting && note.trim().length < MIN_NOTE;
  const name = firstAndLast(item.person.name);

  const confirm = async () => {
    setTouched(true);
    if (invalid) return;
    const result = await run(() =>
      window.meuPonto.management.decide({
        scope,
        id: item.request.id,
        answer: {
          decision: rejecting ? 'rejected' : 'approved',
          note: note.trim(),
          ...(decision === 'excused' || decision === 'debit'
            ? { excused: decision === 'excused' }
            : {}),
        },
      }),
    );
    if (!result.ok) return;
    toast.success(`Solicitação de ${name} ${DECISIONS[decision].done}.`);
    onDone();
  };

  return (
    <ConfirmDialog
      title={DECISIONS[decision].title}
      confirmLabel={DECISIONS[decision].confirm}
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      <p className="text-[13px] font-semibold text-navy">
        {name}, {formatDate(dayOf(item))}
      </p>
      <div className="rounded-[14px] bg-lilac-soft px-4 py-3">
        <p className="text-xs font-semibold text-lilac-ink">
          {ADJUSTMENT_KIND_LABELS[item.request.kind]}
        </p>
        {rejecting ? (
          <p className="text-[13px]">
            {item.request.kind === 'justification'
              ? 'O dia fica sem justificativa e o desconto continua.'
              : 'Nada muda no cartão.'}
          </p>
        ) : decision === 'excused' ? (
          <p className="text-[13px]">As horas que faltam neste dia não saem do banco.</p>
        ) : decision === 'debit' ? (
          <p className="text-[13px]">
            O motivo fica no cartão, e as horas que faltam saem do banco.
          </p>
        ) : (
          <Change item={item} />
        )}
      </div>
      <Field
        label={rejecting ? 'Motivo da recusa' : 'Resposta (opcional)'}
        hint={`${name} recebe este texto no aplicativo.`}
        error={touched && invalid ? `Explique com pelo menos ${MIN_NOTE} caracteres.` : null}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={3}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      <p className="text-xs text-muted">
        A decisão não pode ser desfeita e fica registrada com o seu nome.
      </p>
    </ConfirmDialog>
  );
}
