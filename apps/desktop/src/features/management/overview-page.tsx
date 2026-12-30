import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import {
  bankDueState,
  toLocal,
  type ManagementScope,
  type OverviewPerson,
  type Situation,
} from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Badge, Seal } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { SetupGuide } from '@/features/setup/setup-guide';
import { useTimezone } from '@/hooks/use-dashboard';
import { usePending } from '@/hooks/use-pending';
import { useQuery } from '@/hooks/use-query';
import { useRefresh } from '@/hooks/use-refresh';
import { useSession } from '@/hooks/use-session';
import { cn } from '@/lib/cn';
import { formatDate, formatInstant, formatReference, timeOf } from '@/lib/dates';
import { formatHours, formatShort, plural } from '@/lib/format';
import { SITUATION_LABELS } from '@/lib/labels';
import { viewBase } from '@/lib/views';
import { WelcomeCard } from './welcome-card';
import { matches, PersonCell, RefreshButton, SearchBox, thClass, theadClass, Tiles } from './parts';

/** A do RH recalcula todos os colaboradores: menos frequente. */
const REFRESH_MS: Record<ManagementScope, number> = { team: 60_000, hr: 5 * 60_000 };

const TILES: [Situation, string, string][] = [
  ['working', 'Trabalhando', 'bg-success'],
  ['on_break', 'Em almoço', 'bg-warning'],
  ['finished', 'Encerraram', 'bg-primary'],
  ['not_started', 'Sem entrada', 'bg-danger'],
  ['off', 'De folga', 'bg-control'],
];

export function OverviewPage({ scope }: { scope: ManagementScope }) {
  const load = useCallback(() => window.meuPonto.management.overview({ scope }), [scope]);
  const { data, error, loading, reload } = useQuery(load);
  useRefresh(reload, REFRESH_MS[scope]);
  const { session } = useSession();
  // Só no início de quem não bate ponto; o RH dessa mesma pessoa não repete.
  const welcome = !session.tracksTime && (scope === 'team' || !session.roles.includes('manager'));
  const waiting = usePending().count[scope] ?? 0;
  const timezone = useTimezone();
  const [search, setSearch] = useState('');
  const [situation, setSituation] = useState<Situation | null>(null);

  const people = data?.people ?? [];
  const late = people.filter((p) => p.today.late).length;
  const expiring = people
    .flatMap((person) => {
      const due = person.period.bankDue;
      const state = due && bankDueState(due, person.today.date);
      return due && state ? [{ person, due, state }] : [];
    })
    .sort((a, b) => a.due.deadline.localeCompare(b.due.deadline));
  const visible = people.filter(
    (p) => (!situation || p.today.situation === situation) && matches(p, search),
  );

  return (
    <>
      {scope === 'hr' && <SetupGuide />}
      {welcome && data && <WelcomeCard people={people} />}
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && people.length === 0 && (
        <Card>
          {scope === 'hr' ? (
            <Empty title="Ninguém para acompanhar ainda">
              Quem for cadastrado para bater ponto aparece aqui.
            </Empty>
          ) : (
            <Empty title="Ninguém na sua equipe ainda">
              O RH define quem responde a você. Assim que isso acontecer, a equipe aparece aqui.
            </Empty>
          )}
        </Card>
      )}
      {data && people.length > 0 && (
        <>
          <Tiles
            label="Situação agora"
            selected={situation}
            onSelect={setSituation}
            tiles={TILES.map(([key, label, dot]) => ({
              key,
              label,
              dot,
              count: people.filter((p) => p.today.situation === key).length,
              hint:
                key === 'not_started' && late > 0
                  ? plural(late, 'passou do horário', 'passaram do horário')
                  : undefined,
            }))}
          />
          {waiting > 0 && (
            <Alert
              tone="warning"
              action={
                <Link
                  to={`${viewBase(scope)}/solicitacoes`}
                  className={buttonVariants({ size: 'sm' })}
                >
                  <Inbox className="size-4" aria-hidden /> Decidir
                </Link>
              }
            >
              <strong>
                {plural(waiting, 'solicitação espera', 'solicitações esperam')} a sua decisão.
              </strong>{' '}
              O cartão de quem pediu só muda depois dela.
            </Alert>
          )}
          {expiring.length > 0 && (
            <Alert tone={expiring.some((e) => e.state === 'overdue') ? 'danger' : 'warning'}>
              <strong>Banco de horas: folga a programar.</strong>
              <ul className="tabular mt-1 space-y-0.5">
                {expiring.map(({ person, due, state }) => (
                  <li key={person.id}>
                    {state === 'overdue'
                      ? `${person.name}: há horas vencidas desde ${formatDate(due.deadline)}; ${formatShort(due.minutes)} para compensar.`
                      : due.lastDeadline === due.deadline
                        ? `${person.name} precisa folgar ${formatShort(due.minutes)} até ${formatDate(due.deadline)}.`
                        : `${person.name} precisa folgar ${formatShort(due.minutes)} até ${formatDate(due.lastDeadline)}; a parte mais antiga vence em ${formatDate(due.deadline)}.`}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SearchBox value={search} onChange={setSearch} />
            <RefreshButton
              loading={loading}
              at={timeOf(toLocal(new Date(data.generatedAt), timezone).localDatetime)}
              onClick={() => void reload()}
            />
          </div>
          <Card className="overflow-x-auto p-3">
            {visible.length === 0 ? (
              <Empty title="Ninguém encontrado">Mude a busca ou a situação escolhida.</Empty>
            ) : (
              <table className="w-full min-w-[780px] table-fixed text-left text-[13px]">
                <thead className={theadClass}>
                  <tr>
                    <th className={cn(thClass, 'w-[29%] rounded-l-control pl-4')}>Pessoa</th>
                    <th className={cn(thClass, 'w-[23%]')}>Agora</th>
                    <th className={cn(thClass, 'w-[13%] text-right')}>
                      Horas em {formatReference(data.reference)}
                    </th>
                    <th className={cn(thClass, 'w-[13%] text-right')}>Banco</th>
                    <th className={cn(thClass, 'pl-5')}>Atenção</th>
                    <th className={cn(thClass, 'w-[92px] rounded-r-control')}>
                      <span className="sr-only">Abrir</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visible.map((person) => (
                    <Row key={person.id} person={person} scope={scope} timezone={timezone} />
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <p className="text-center text-xs text-muted">
            Quem está sem internet só aparece aqui depois de sincronizar.
          </p>
        </>
      )}
    </>
  );
}

function Row(props: { person: OverviewPerson; scope: ManagementScope; timezone: string }) {
  const { person, scope, timezone } = props;
  const { today, period } = person;
  return (
    <tr className="hover:bg-lilac-soft">
      <td className="py-3 pr-3 pl-4">
        <PersonCell person={person} self={person.self} />
        {scope === 'hr' && (
          <span className="mt-0.5 block truncate pl-12 text-xs text-muted">
            {person.managerName ? `Gestor: ${person.managerName}` : 'Sem gestor'}
          </span>
        )}
      </td>
      <td className="py-3 pr-3">
        <Seal
          label={
            today.late ? { text: 'Sem entrada', tone: 'danger' } : SITUATION_LABELS[today.situation]
          }
        />
        <span className="tabular mt-1 block truncate text-xs text-muted" title={lastSync()}>
          {today.marks.length > 0
            ? today.marks.map((m) => timeOf(m.localDatetime)).join(' · ')
            : (today.exception ??
              (today.expectedStart ? `Previsto às ${today.expectedStart}` : 'Sem jornada hoje'))}
        </span>
      </td>
      <td className="tabular py-3 pr-3 text-right">
        <span className="block text-sm font-semibold text-navy">
          {formatHours(period.workedMinutes)}
        </span>
        <span className="text-xs text-muted">de {formatHours(period.expectedMinutes)}</span>
      </td>
      <td
        className={cn(
          'tabular py-3 pr-3 text-right text-sm font-semibold',
          period.bankMinutes < 0 ? 'text-danger-ink' : 'text-navy',
        )}
      >
        {formatHours(period.bankMinutes)}
        {period.bankDue && (
          <span className="block text-xs font-normal text-muted">
            folgar até {formatDate(period.bankDue.deadline)}
          </span>
        )}
      </td>
      <td className="py-3 pr-3 pl-5">
        <span className="flex flex-wrap gap-1.5">
          {person.pendingAdjustments > 0 && (
            <Badge tone="warning">
              {plural(person.pendingAdjustments, 'solicitação', 'solicitações')}
            </Badge>
          )}
          {period.inconsistentDays > 0 && (
            <Badge tone="danger">
              {plural(period.inconsistentDays, 'dia a corrigir', 'dias a corrigir')}
            </Badge>
          )}
          {period.absences > 0 && (
            <Badge tone="danger">{plural(period.absences, 'ausência', 'ausências')}</Badge>
          )}
        </span>
      </td>
      <td className="py-3 pr-3 text-right">
        <Link
          to={`${viewBase(scope)}/pessoas/${person.id}`}
          data-tour="person-open"
          aria-label={`Ver cartão de ${person.name}`}
          className={buttonVariants({ size: 'sm', variant: 'outline' })}
        >
          Cartão
        </Link>
      </td>
    </tr>
  );

  function lastSync() {
    return person.lastSyncAt
      ? `Última sincronização: ${formatInstant(person.lastSyncAt, timezone)}`
      : 'Ainda não sincronizou';
  }
}
