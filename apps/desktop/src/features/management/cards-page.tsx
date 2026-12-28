import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import {
  shiftReference,
  type Cards,
  type CardStatus,
  type ManagementScope,
} from '@meuponto/shared';
import { Badge, Seal } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useDashboard, useTimezone } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import { cn } from '@/lib/cn';
import { formatInstant } from '@/lib/dates';
import { CARD_STATUS_LABELS } from '@/lib/labels';
import { viewBase } from '@/lib/views';
import { matches, PeriodPicker, PersonCell, SearchBox, thClass, theadClass, Tiles } from './parts';

const TILES: [CardStatus, string, string][] = [
  ['signed', 'Assinados', 'bg-success'],
  ['awaiting_signature', 'Falta assinar', 'bg-warning'],
  ['outdated', 'Assinar de novo', 'bg-danger'],
  ['open', 'Em aberto', 'bg-control'],
];

/** O período pedido no endereço; sem ele, o último encerrado, que é o que se acompanha. */
export function useReference() {
  const [params, setParams] = useSearchParams();
  const current = useDashboard().data?.period.report.period.reference ?? null;
  const wanted = params.get('ref') ?? '';
  const reference = /^\d{4}-(0[1-9]|1[0-2])$/.test(wanted)
    ? wanted
    : current && shiftReference(current, -1);
  const goTo = (months: number) =>
    setParams({ ref: shiftReference(reference!, months) }, { replace: true });
  return { reference, current, goTo };
}

export function CardsPage({ scope }: { scope: ManagementScope }) {
  const { reference, current, goTo } = useReference();
  if (!reference || !current) return <Loading />;
  return <PeriodCards scope={scope} reference={reference} current={current} goTo={goTo} />;
}

function PeriodCards(props: {
  scope: ManagementScope;
  reference: string;
  current: string;
  goTo: (months: number) => void;
}) {
  const { scope, reference, current, goTo } = props;
  const load = useCallback(
    () => window.meuPonto.management.cards({ scope, reference }),
    [scope, reference],
  );
  const { data, error, reload } = useQuery(load);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<CardStatus | null>(null);

  const people = data?.people ?? [];
  const count = (key: CardStatus) => people.filter((p) => p.status === key).length;
  const total = people.length - count('not_applicable');
  // Antes do primeiro controle não há o que mostrar em período nenhum.
  const started = !data || total > 0;
  const visible = people.filter((p) => (!status || p.status === status) && matches(p, search));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker
          reference={reference}
          period={data && { start: data.periodStart, end: data.periodEnd }}
          onPrevious={started ? () => goTo(-1) : null}
          onNext={reference < current ? () => goTo(1) : null}
        />
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox value={search} onChange={setSearch} />
          {total > 0 && <ExportTeamPdf scope={scope} reference={reference} />}
        </div>
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && total > 0 && (
        <Tiles
          label="Situação dos cartões"
          selected={status}
          onSelect={setStatus}
          tiles={TILES.filter(([key]) => (reference === current) === (key === 'open')).map(
            ([key, label, dot]) => ({ key, label, dot, count: count(key), hint: `de ${total}` }),
          )}
        />
      )}
      {data && (
        <Card data-tour="cards-people" className="overflow-x-auto p-3">
          {visible.length === 0 ? (
            <Empty title={people.length ? 'Nenhum cartão encontrado' : 'Ninguém para acompanhar'}>
              {people.length
                ? 'Mude a busca, a situação ou o período.'
                : 'Os cartões aparecem quando houver colaboradores nesta visão.'}
            </Empty>
          ) : (
            <table className="w-full min-w-[720px] table-fixed text-left text-[13px]">
              <thead className={theadClass}>
                <tr>
                  <th className={cn(thClass, 'w-[34%] rounded-l-control pl-4')}>Pessoa</th>
                  <th className={cn(thClass, 'w-[17%]')}>Situação</th>
                  <th className={thClass}>Detalhe</th>
                  <th className={cn(thClass, 'w-[92px] rounded-r-control')}>
                    <span className="sr-only">Abrir</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.map((item) => (
                  <Row key={item.id} item={item} scope={scope} reference={reference} />
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </>
  );
}

/** Sempre todos do período, mesmo com a lista filtrada. */
function ExportTeamPdf({ scope, reference }: { scope: ManagementScope; reference: string }) {
  const { busy, run } = useAction();
  const toast = useToast();
  const save = async () => {
    const result = await run(() => window.meuPonto.management.exportTeamPdf({ scope, reference }));
    if (result.ok) toast.success(`PDF salvo em ${result.data.path}`);
    else if (result.error.code !== 'CANCELLED') toast.error(result.error.message);
  };
  return (
    <Button
      variant="outline"
      loading={busy}
      title="Resumo do período e o cartão de cada pessoa, em um só arquivo"
      onClick={() => void save()}
    >
      {!busy && <Download className="size-4" aria-hidden />}{' '}
      {busy ? 'Montando o relatório...' : 'Relatório em PDF'}
    </Button>
  );
}

function Row(props: { item: Cards['people'][number]; scope: ManagementScope; reference: string }) {
  const { item, scope, reference } = props;
  const timezone = useTimezone();
  return (
    <tr className="hover:bg-lilac-soft">
      <td className="py-3 pr-3 pl-4">
        <PersonCell person={item} />
      </td>
      <td className="py-3 pr-3">
        <Seal label={CARD_STATUS_LABELS[item.status]} />
      </td>
      <td className="py-3 pr-3">
        <span className="block break-words">{describe(item, timezone)}</span>
        {scope === 'hr' && item.suspicious > 0 && (
          <Link to={`/rh/conferencia?ref=${reference}`} className="mt-1 inline-block">
            <Badge tone="warning">{item.suspicious} para conferir</Badge>
          </Link>
        )}
      </td>
      <td className="py-3 pr-3 text-right">
        {item.status !== 'not_applicable' && (
          <Link
            to={`${viewBase(scope)}/pessoas/${item.id}?ref=${reference}`}
            aria-label={`Abrir cartão de ${item.name}`}
            className={buttonVariants({ size: 'sm', variant: 'outline' })}
          >
            Abrir
          </Link>
        )}
      </td>
    </tr>
  );
}

function describe(item: Cards['people'][number], timezone: string): string {
  if (item.status === 'signed') return `Em ${formatInstant(item.signedAt!, timezone)}`;
  if (item.status === 'outdated') return `Mudou depois de assinado: ${item.detail}`;
  if (item.status === 'awaiting_signature') return 'O período encerrou e ainda não foi assinado';
  return item.detail[0]!.toUpperCase() + item.detail.slice(1);
}
