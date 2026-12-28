import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  OCCURRENCE_LABELS,
  periodForDate,
  shiftReference,
  type OccurrenceKind,
} from '@meuponto/shared';
import { Select } from '@/components/ui/field';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useDashboard } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';
import { DayDialog } from './day-dialog';
import { DayListHeader, DayRow } from './day-row';
import { HISTORY_TABS, hasOccurrence, inTab, type HistoryTab } from './filters';
import { PeriodBar } from './period-bar';

export function HistoryPage() {
  const dashboard = useDashboard();
  if (!dashboard.data)
    return dashboard.error ? (
      <LoadError error={dashboard.error} onRetry={() => void dashboard.reload()} />
    ) : (
      <Loading />
    );
  const { period, company, user } = dashboard.data.period.report;
  return (
    <History
      current={period.reference}
      first={periodForDate(user.trackingStartDate, company.closingDay).reference}
    />
  );
}

function History({ current, first }: { current: string; first: string }) {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('ref') ?? '';
  const reference = /^\d{4}-(0[1-9]|1[0-2])$/.test(wanted) ? wanted : current;
  const load = useCallback(() => window.meuPonto.history.getPeriod({ reference }), [reference]);
  const { data, error, reload } = useQuery(load);
  const [tab, setTab] = useState<HistoryTab>('all');
  const [kind, setKind] = useState<OccurrenceKind | ''>('');

  // Período e dia ficam no endereço: a tela inicial e as notificações abrem direto no lugar certo.
  const setDay = (date: string | null) =>
    setParams({ ref: reference, ...(date && { dia: date }) }, { replace: true });
  const goTo = (months: number) => setParams({ ref: shiftReference(reference, months) });

  const days = useMemo(
    () =>
      data?.report.days.filter((d) => d.status !== 'future' && d.status !== 'before_tracking') ??
      [],
    [data],
  );
  const syncStatus = data?.syncStatus ?? {};
  const visible = days.filter((d) => inTab(d, tab, syncStatus) && hasOccurrence(d, kind));
  const selected = data?.report.days.find((d) => d.date === params.get('dia'));
  const future = data?.report.days.filter((d) => d.status === 'future').length ?? 0;

  return (
    <>
      <PeriodBar
        reference={reference}
        report={data?.report ?? null}
        onPrevious={reference > first ? () => goTo(-1) : null}
        onNext={reference < current ? () => goTo(1) : null}
      />
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filtrar dias"
              className="flex flex-wrap rounded-control bg-white p-1 shadow-card"
            >
              {HISTORY_TABS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={tab === value}
                  onClick={() => setTab(value)}
                  className={cn(
                    'h-8 rounded-[9px] px-3 text-[13px] font-semibold transition-colors',
                    tab === value ? 'bg-lilac text-lilac-ink' : 'text-muted hover:text-navy',
                  )}
                >
                  {label}{' '}
                  <span className="tabular font-normal">
                    ({days.filter((d) => inTab(d, value, syncStatus)).length})
                  </span>
                </button>
              ))}
            </div>
            <Select
              aria-label="Tipo de ocorrência"
              value={kind}
              onChange={(event) => setKind(event.target.value as OccurrenceKind | '')}
              className="w-52 border-transparent shadow-card"
            >
              <option value="">Todas as ocorrências</option>
              {Object.entries(OCCURRENCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>

          {visible.length > 0 ? (
            <div data-tour="history-days" className="rounded-card bg-white p-3 shadow-card">
              <DayListHeader />
              <ul className="divide-y divide-line">
                {visible.map((day) => (
                  <DayRow
                    key={day.date}
                    day={day}
                    syncStatus={syncStatus}
                    onOpen={() => setDay(day.date)}
                  />
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-card bg-white shadow-card">
              <Empty title="Nenhum dia encontrado">
                {days.length > 0
                  ? 'Nenhum dia deste período corresponde aos filtros escolhidos.'
                  : 'Ainda não há dias para mostrar neste período.'}
              </Empty>
            </div>
          )}
          {future > 0 && (
            <p className="text-center text-[13px] text-muted">
              {plural(future, 'dia ainda por vir', 'dias ainda por vir')} neste período.
            </p>
          )}
        </>
      )}
      {selected && data && (
        <DayDialog
          key={selected.date}
          day={selected}
          syncStatus={data.syncStatus}
          onCreated={reload}
          onClose={() => setDay(null)}
        />
      )}
    </>
  );
}
