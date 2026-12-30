import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarCheck, CalendarPlus, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { diffDays, nationalHolidays, toLocal, type Calendar } from '@meuponto/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import { useSetup } from '@/hooks/use-setup';
import { formatDate, formatDayMonth, weekdayShort } from '@/lib/dates';
import { formatShort, plural } from '@/lib/format';
import { AbsenceDialog } from './absence-dialog';
import { PastDaysWarning } from './past-days-warning';

type Item = Calendar['items'][number];
type Open = { kind: 'new' | 'national' } | { kind: 'remove'; item: Item };

export function CalendarPage() {
  const today = toLocal(new Date(), useTimezone()).localDatetime.slice(0, 10);
  const thisYear = Number(today.slice(0, 4));
  // Em dezembro quem abre esta tela está preparando o ano que vem.
  const [year, setYear] = useState(today.slice(5, 7) === '12' ? thisYear + 1 : thisYear);
  const load = useCallback(() => window.meuPonto.management.getCalendar({ year }), [year]);
  const { data, error, reload } = useQuery(load);
  const [open, setOpen] = useState<Open | null>(null);
  const setup = useSetup();
  const navigate = useNavigate();
  const toast = useToast();

  const items = data?.items ?? [];
  const general = items.filter((i) => i.userId === null);
  const personal = items.filter((i) => i.userId !== null);
  const missing = nationalHolidays(year).filter(
    ({ date }) => !general.some((i) => i.from <= date && date <= i.to),
  );
  const done = async (message: string) => {
    setOpen(null);
    toast.success(message);
    if (setup.incomplete) {
      const waiting = !setup.setup?.holidays;
      await setup.reload();
      if (waiting) return navigate('/rh');
    }
    await reload();
  };

  return (
    <div data-tour="calendar" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Ano"
          className="flex items-center rounded-control bg-white px-1 py-0.5 shadow-card"
        >
          <Button
            variant="ghost"
            size="sm"
            aria-label="Ano anterior"
            onClick={() => setYear(year - 1)}
          >
            <ChevronLeft className="size-5" aria-hidden />
          </Button>
          <p
            aria-live="polite"
            className="tabular w-16 text-center text-sm font-semibold text-navy"
          >
            {year}
          </p>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Próximo ano"
            onClick={() => setYear(year + 1)}
          >
            <ChevronRight className="size-5" aria-hidden />
          </Button>
        </div>
        {data && (
          <div className="flex flex-wrap gap-2">
            {missing.length > 0 && (
              <Button
                variant={general.length ? 'outline' : 'primary'}
                onClick={() => setOpen({ kind: 'national' })}
              >
                <CalendarCheck className="size-4" aria-hidden /> Feriados nacionais de {year}
              </Button>
            )}
            <Button
              variant={missing.length > 0 && !general.length ? 'outline' : 'primary'}
              onClick={() => setOpen({ kind: 'new' })}
            >
              <CalendarPlus className="size-4" aria-hidden /> Registrar
            </Button>
          </div>
        )}
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data && (
        <div className="grid items-start gap-4 min-[1100px]:grid-cols-2">
          <Card>
            <CardTitle>Para todos</CardTitle>
            {general.length === 0 ? (
              <Empty title={`Nenhum feriado em ${year}`}>
                Sem o cadastro, o feriado conta como dia de trabalho sem marcação.
              </Empty>
            ) : (
              <List
                items={general}
                today={today}
                onRemove={(item) => setOpen({ kind: 'remove', item })}
              />
            )}
          </Card>
          <Card>
            <CardTitle>Férias, atestados, folgas e abonos</CardTitle>
            {personal.length === 0 ? (
              <Empty title={`Nenhuma ausência em ${year}`}>
                Registre aqui os dias em que alguém não vai trabalhar.
              </Empty>
            ) : (
              <List
                items={personal}
                today={today}
                onRemove={(item) => setOpen({ kind: 'remove', item })}
              />
            )}
          </Card>
        </div>
      )}
      {open?.kind === 'new' && (
        <AbsenceDialog
          today={today}
          onClose={() => setOpen(null)}
          onSaved={(from) => {
            // Quem registra fora do ano mostrado precisa ver o resultado.
            setYear(Number(from.slice(0, 4)));
            void done('Calendário atualizado.');
          }}
        />
      )}
      {open?.kind === 'national' && (
        <NationalDialog
          year={year}
          missing={missing}
          today={today}
          onClose={() => setOpen(null)}
          onSaved={() => void done(`Feriados nacionais de ${year} cadastrados.`)}
        />
      )}
      {open?.kind === 'remove' && (
        <RemoveDialog
          item={open.item}
          today={today}
          onClose={() => setOpen(null)}
          onRemoved={() => void done('Removido do calendário.')}
        />
      )}
    </div>
  );
}

const period = ({ from, to }: Item) =>
  from === to
    ? `${formatDayMonth(from)}, ${weekdayShort(from)}`
    : from.slice(0, 4) === to.slice(0, 4)
      ? `${formatDayMonth(from)} a ${formatDayMonth(to)}`
      : `${formatDate(from)} a ${formatDate(to)}`;

function List(props: { items: Item[]; today: string; onRemove: (item: Item) => void }) {
  return (
    <ul className="divide-y divide-line">
      {props.items.map((item) => (
        <li key={`${item.userId}${item.from}`} className="flex items-center gap-3 py-2.5">
          <div className={item.to < props.today ? 'min-w-0 flex-1 text-muted' : 'min-w-0 flex-1'}>
            <p className="truncate text-sm font-semibold" title={item.name ?? item.label}>
              {item.name ?? item.label}
              {item.self && (
                <Badge tone="primary" className="ml-2">
                  Você
                </Badge>
              )}
            </p>
            <p className="tabular truncate text-[13px] text-muted">
              {[
                item.name && item.label,
                period(item),
                item.from !== item.to && plural(diffDays(item.from, item.to) + 1, 'dia', 'dias'),
                item.kind === 'partial' && `abono de ${formatShort(item.minutes ?? 0)}`,
                !item.name && item.kind === 'day_off' && 'folga geral',
                !item.name && item.kind === 'compensation' && 'para todos',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          {!item.self && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remover ${item.label}${item.name ? ` de ${item.name}` : ''}, ${period(item)}`}
              title="Remover"
              onClick={() => props.onRemove(item)}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function NationalDialog(props: {
  year: number;
  missing: { date: string; label: string }[];
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { year, missing, today, onClose, onSaved } = props;
  const { busy, error, run } = useAction();
  const save = async () => {
    const result = await run(() => window.meuPonto.management.addNationalHolidays({ year }));
    if (result.ok) onSaved();
  };
  return (
    <ConfirmDialog
      title={`Feriados nacionais de ${year}`}
      confirmLabel="Cadastrar"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() => void save()}
    >
      <ul className="tabular grid gap-x-6 gap-y-1.5 text-[13px] min-[560px]:grid-cols-2">
        {missing.map(({ date, label }) => (
          <li key={date}>
            <span className="font-semibold">
              {formatDayMonth(date)}, {weekdayShort(date)}
            </span>{' '}
            <span className="text-muted">{label}</span>
          </li>
        ))}
      </ul>
      <p className="text-[13px] text-muted">
        Feriados do estado e da cidade, e folgas como Carnaval e Corpus Christi, entram em
        &quot;Registrar&quot;.
      </p>
      {missing[0] && <PastDaysWarning from={missing[0].date} today={today} />}
    </ConfirmDialog>
  );
}

function RemoveDialog(props: {
  item: Item;
  today: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { item, today, onClose, onRemoved } = props;
  const { userId, from, to } = item;
  const { busy, error, run } = useAction();
  const remove = async () => {
    const result = await run(() => window.meuPonto.management.removeAbsence({ userId, from, to }));
    if (result.ok) onRemoved();
  };
  return (
    <ConfirmDialog
      title="Remover do calendário?"
      confirmLabel="Remover"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() => void remove()}
    >
      <p>
        <strong>
          {item.label}
          {item.name && ` de ${item.name}`}
        </strong>
        , {period(item)}. {from === to ? 'O dia volta' : 'Os dias voltam'} a seguir a jornada
        normal.
      </p>
      <PastDaysWarning from={from} today={today} />
    </ConfirmDialog>
  );
}
