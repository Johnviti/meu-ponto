import { useCallback, useState } from 'react';
import { EVENT_LABELS, type SuspiciousEntry } from '@meuponto/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import { cn } from '@/lib/cn';
import { formatDate, formatInstant, timeOf, weekdayShort } from '@/lib/dates';
import { firstAndLast } from '@/lib/format';
import { useReference } from './cards-page';
import { matches, PeriodPicker, PersonCell, SearchBox } from './parts';

export function SuspiciousPage() {
  const { reference, current, goTo } = useReference();
  if (!reference || !current) return <Loading />;
  return <Period reference={reference} current={current} goTo={goTo} />;
}

function Period(props: { reference: string; current: string; goTo: (months: number) => void }) {
  const { reference, current, goTo } = props;
  const load = useCallback(() => window.meuPonto.management.suspicious({ reference }), [reference]);
  const { data, error, reload } = useQuery(load);
  const [search, setSearch] = useState('');
  const [voiding, setVoiding] = useState<SuspiciousEntry>();
  const visible = data?.items.filter((i) => matches(i.person, search)) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker
          reference={reference}
          period={data && { start: data.periodStart, end: data.periodEnd }}
          onPrevious={() => goTo(-1)}
          onNext={reference < current ? () => goTo(1) : null}
        />
        <SearchBox value={search} onChange={setSearch} />
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && visible.length === 0 && (
        <Card data-tour="suspicious">
          <Empty title="Nada para conferir">
            Aparecem aqui marcações com relógio suspeito, repetidas em dois computadores ou enviadas
            com mais de um dia de atraso.
          </Empty>
        </Card>
      )}
      {visible.length > 0 && (
        <>
          <Card data-tour="suspicious" className="p-3">
            <ul className="divide-y divide-line">
              {visible.map((item) => (
                <Row key={item.id} item={item} onVoid={() => setVoiding(item)} />
              ))}
            </ul>
          </Card>
          <p className="text-center text-xs text-muted">
            Aviso não é prova: enviar com atraso é normal para quem ficou sem internet. Fale com a
            pessoa antes de anular.
          </p>
        </>
      )}
      {voiding && (
        <VoidDialog
          key={voiding.id}
          item={voiding}
          onClose={() => setVoiding(undefined)}
          onDone={() => {
            setVoiding(undefined);
            void reload();
          }}
        />
      )}
    </>
  );
}

function Row({ item, onVoid }: { item: SuspiciousEntry; onVoid: () => void }) {
  const timezone = useTimezone();
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_150px_minmax(0,1.4fr)_88px] items-center gap-4 px-3 py-3 text-[13px]">
      <PersonCell person={item.person} />
      <div>
        <p
          className={cn(
            'tabular text-base font-bold text-navy',
            !item.valid && 'text-muted line-through',
          )}
        >
          {timeOf(item.localDatetime)}
        </p>
        <p className="tabular text-xs text-muted">
          {EVENT_LABELS[item.eventType]}
          <span className="block">
            {formatDate(item.workDate)} {weekdayShort(item.workDate)}.
          </span>
        </p>
      </div>
      <div className="min-w-0">
        <ul className="space-y-0.5 break-words">
          {item.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        <p className="tabular mt-0.5 text-xs text-muted">
          Recebida em {formatInstant(item.receivedAt, timezone)}
        </p>
      </div>
      <div className="text-right">
        {item.canVoid && (
          <Button
            variant="dangerOutline"
            size="sm"
            aria-label={`Anular marcação das ${timeOf(item.localDatetime)} de ${item.person.name}`}
            onClick={onVoid}
          >
            Anular
          </Button>
        )}
        {!item.valid && <Badge tone="neutral">Sem efeito</Badge>}
        {item.valid && !item.canVoid && <Badge tone="primary">É sua</Badge>}
      </div>
    </li>
  );
}

const MIN_REASON = 5;

function VoidDialog(props: { item: SuspiciousEntry; onClose: () => void; onDone: () => void }) {
  const { item, onClose, onDone } = props;
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const invalid = reason.trim().length < MIN_REASON;
  const name = firstAndLast(item.person.name);

  const confirm = async () => {
    setTouched(true);
    if (invalid) return;
    const result = await run(() =>
      window.meuPonto.management.voidEntry({ id: item.id, reason: reason.trim() }),
    );
    if (!result.ok) return;
    toast.success(`Marcação de ${name} anulada.`);
    onDone();
  };

  return (
    <ConfirmDialog
      title="Anular marcação"
      confirmLabel="Anular marcação"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      <p className="text-[13px]">
        <strong className="text-navy">
          {EVENT_LABELS[item.eventType]} das {timeOf(item.localDatetime)}
        </strong>{' '}
        de {name}, em {formatDate(item.workDate)}. Ela deixa de contar no cartão, mas continua
        guardada e visível. Se o cartão já foi assinado, será preciso assinar de novo.
      </p>
      <Field
        label="Motivo"
        hint={`${name} recebe este texto no aplicativo.`}
        error={touched && invalid ? `Explique com pelo menos ${MIN_REASON} caracteres.` : null}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}
