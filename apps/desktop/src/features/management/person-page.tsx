import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Download, PencilLine } from 'lucide-react';
import { shiftReference, type ManagementScope, type PersonCard } from '@meuponto/shared';
import { Seal } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { TimeCard } from '@/features/reports/time-card';
import { useAction } from '@/hooks/use-action';
import { useFreshPending } from '@/hooks/use-pending';
import { useQuery } from '@/hooks/use-query';
import { cn } from '@/lib/cn';
import { formatDate, formatDayMonth, timeOf } from '@/lib/dates';
import { formatHours } from '@/lib/format';
import { CARD_STATUS_LABELS } from '@/lib/labels';
import { AdjustDialog } from './adjust-dialog';
import { PeriodPicker, PersonCell } from './parts';

/** O cartão de uma pessoa: o mesmo documento que ela vê. O RH também acerta os dias. */
export function PersonPage({ scope }: { scope: ManagementScope }) {
  const { userId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const wanted = params.get('ref');
  const navigate = useNavigate();
  const load = useCallback(
    () => window.meuPonto.management.card({ scope, userId, ...(wanted && { reference: wanted }) }),
    [scope, userId, wanted],
  );
  const { data, error, reload } = useQuery(load);
  const reloadPending = useFreshPending();
  const [adjusting, setAdjusting] = useState(false);
  const days = (data?.report.days ?? []).filter(
    (d) => d.status !== 'future' && d.status !== 'before_tracking',
  );
  const reference = data?.report.period.reference ?? wanted;
  const goTo = (months: number) =>
    setParams({ ref: shiftReference(reference!, months) }, { replace: true });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => void navigate(-1)}
          className="flex items-center gap-1.5 font-semibold text-brand"
        >
          <ArrowLeft className="size-4" aria-hidden /> Voltar
        </button>
        {reference && (
          <PeriodPicker
            reference={reference}
            period={data?.report.period ?? null}
            onPrevious={data && reference > data.firstReference ? () => goTo(-1) : null}
            onNext={data && reference < data.currentReference ? () => goTo(1) : null}
          />
        )}
        {data && (
          <div className="flex flex-wrap gap-2">
            {scope === 'hr' && days.length > 0 && (
              <Button onClick={() => setAdjusting(true)}>
                <PencilLine className="size-4" aria-hidden /> Ajustar um dia
              </Button>
            )}
            <ExportPdf scope={scope} card={data} />
          </div>
        )}
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading label="Montando o cartão..." />}
      {data && (
        <div className="grid items-start gap-4 min-[1320px]:grid-cols-[minmax(0,1fr)_310px]">
          <div className="min-[1320px]:sticky min-[1320px]:top-2 min-[1320px]:col-start-2">
            <Summary card={data} />
          </div>
          <div className="paper w-full min-[1320px]:col-start-1 min-[1320px]:row-start-1">
            <TimeCard detail={data} />
          </div>
        </div>
      )}
      {data && adjusting && (
        <AdjustDialog
          card={data}
          days={days}
          onSaved={async () => {
            await reload();
            void reloadPending();
          }}
          onClose={() => setAdjusting(false)}
        />
      )}
    </>
  );
}

function Summary({ card }: { card: PersonCard }) {
  const { person, report, signature, status } = card;
  const { totals, bank } = report;
  const toFix = report.days.filter((d) => d.status === 'inconsistent');
  const waiting = report.days.flatMap((d) => d.adjustments).filter((a) => a.status === 'pending');
  return (
    <Card data-tour="person-summary" className="space-y-4">
      <PersonCell person={person} />
      <div className="flex flex-wrap items-center gap-2">
        <Seal label={CARD_STATUS_LABELS[status]} />
        {signature && (
          <span className="tabular text-xs text-muted">
            {status === 'signed' ? 'em' : 'última em'} {formatDate(signature.localDatetime)}{' '}
            {timeOf(signature.localDatetime)}
          </span>
        )}
      </div>
      <dl className="divide-y divide-line text-[13px]">
        <Fact label="Trabalhadas">{formatHours(totals.workedMinutes)}</Fact>
        <Fact label="Previstas">{formatHours(totals.expectedMinutes)}</Fact>
        <Fact label="Crédito">{formatHours(bank.creditMinutes)}</Fact>
        <Fact label="Débito">{formatHours(bank.debitMinutes)}</Fact>
        <Fact label="Banco no fim do período" danger={bank.finalMinutes < 0}>
          {formatHours(bank.finalMinutes)}
        </Fact>
        <Fact label="Ausências" danger={totals.absences > 0}>
          {totals.absences}
        </Fact>
        <Fact label="Dias a corrigir" danger={toFix.length > 0}>
          {toFix.length ? toFix.map((d) => formatDayMonth(d.date)).join(', ') : 'nenhum'}
        </Fact>
        <Fact label="Solicitações pendentes">{waiting.length || 'nenhuma'}</Fact>
      </dl>
    </Card>
  );
}

function Fact(props: { label: string; danger?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-muted">{props.label}</dt>
      <dd
        className={cn(
          'tabular text-right font-semibold',
          props.danger ? 'text-danger-ink' : 'text-navy',
        )}
      >
        {props.children}
      </dd>
    </div>
  );
}

function ExportPdf({ scope, card }: { scope: ManagementScope; card: PersonCard }) {
  const { busy, run } = useAction();
  const toast = useToast();
  const save = async () => {
    const result = await run(() =>
      window.meuPonto.management.exportCardPdf({
        scope,
        userId: card.person.id,
        reference: card.report.period.reference,
      }),
    );
    if (result.ok) toast.success(`PDF salvo em ${result.data.path}`);
    else if (result.error.code !== 'CANCELLED') toast.error(result.error.message);
  };
  return (
    <Button variant="outline" loading={busy} onClick={() => void save()}>
      {!busy && <Download className="size-4" aria-hidden />} Salvar PDF
    </Button>
  );
}
