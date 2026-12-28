import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  CalendarCheck2,
  CloudCheck,
  CloudUpload,
  FileSignature,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { periodForDate } from '@meuponto/shared';
import { useSyncState } from '@/hooks/use-sync-state';
import type { Dashboard } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatReference } from '@/lib/dates';
import { inconsistencyOf } from '@/lib/day';
import { plural } from '@/lib/format';

/** O que depende do colaborador: um cartão e um dia por vez, do mais antigo ao mais novo. */
export function Shortcuts({ dashboard }: { dashboard: Dashboard }) {
  return (
    <div data-tour="shortcuts" className="grid grid-cols-3 gap-4">
      <SignShortcut dashboard={dashboard} />
      <FixShortcut dashboard={dashboard} />
      <SyncShortcut />
    </div>
  );
}

function SignShortcut({ dashboard: { reportsToSign } }: { dashboard: Dashboard }) {
  const [report] = reportsToSign;
  if (!report)
    return (
      <Shortcut
        to="/cartoes"
        icon={FileSignature}
        color="bg-success-tint text-success-ink"
        title="Cartões em dia"
      >
        Nenhuma assinatura pendente
      </Shortcut>
    );
  const reference = formatReference(report.period.reference);
  const outdated = report.status === 'outdated';
  return (
    <Shortcut
      to={`/cartoes/${report.period.reference}`}
      icon={FileSignature}
      color={outdated ? 'bg-danger-tint text-danger-ink' : 'bg-lilac text-lilac-ink'}
      title={outdated ? `Cartão ${reference} mudou` : `Assinar cartão ${reference}`}
      count={reportsToSign.length}
      attention
    >
      {outdated ? 'Assine a versão atual' : 'Confira e assine'}
    </Shortcut>
  );
}

function FixShortcut({ dashboard: { daysToFix, period } }: { dashboard: Dashboard }) {
  const [day] = daysToFix;
  if (!day)
    return (
      <Shortcut
        to="/historico"
        icon={CalendarCheck2}
        color="bg-success-tint text-success-ink"
        title="Marcações em ordem"
      >
        Nenhum dia para corrigir
      </Shortcut>
    );
  // Um dia de período anterior não vem no painel; aí o texto fica genérico.
  const summary = period.report.days.find((d) => d.date === day);
  const { reference } = periodForDate(day, period.report.company.closingDay);
  return (
    <Shortcut
      to={`/historico?ref=${reference}&dia=${day}`}
      icon={CalendarCheck2}
      color="bg-warning-tint text-warning-ink"
      title={`Corrigir ${formatDate(day)}`}
      count={daysToFix.length}
      attention
    >
      {summary ? inconsistencyOf(summary) : 'Marcação inconsistente'}
    </Shortcut>
  );
}

function SyncShortcut() {
  const sync = useSyncState();
  const waiting = sync?.pendingCount ?? 0;
  const problems = sync?.problemCount ?? 0;
  if (problems > 0)
    return (
      <Shortcut
        to="/sincronizacao"
        icon={CloudUpload}
        color="bg-danger-tint text-danger-ink"
        title="Sincronização"
        attention
      >
        {plural(problems, 'item com problema', 'itens com problema')}
      </Shortcut>
    );
  return (
    <Shortcut
      to="/sincronizacao"
      icon={waiting ? CloudUpload : CloudCheck}
      color={waiting ? 'bg-warning-tint text-warning-ink' : 'bg-primary-tint text-brand'}
      title="Sincronização"
    >
      {waiting
        ? `${plural(waiting, 'item salvo', 'itens salvos')} aqui, a enviar`
        : 'Tudo no servidor'}
    </Shortcut>
  );
}

interface ShortcutProps {
  to: string;
  icon: LucideIcon;
  color: string;
  title: string;
  count?: number;
  attention?: boolean;
  children: ReactNode;
}

function Shortcut({ to, icon: Icon, color, title, count = 0, attention, children }: ShortcutProps) {
  return (
    <Link
      to={to}
      className="group flex min-w-0 items-center gap-3 rounded-card bg-white p-4 shadow-card transition-shadow hover:shadow-md"
    >
      <span
        className={cn('flex size-11 shrink-0 items-center justify-center rounded-[14px]', color)}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-navy">{title}</span>
        <span className="block truncate text-[13px] text-muted">
          {children}
          {count > 1 && ` · mais ${count - 1}`}
        </span>
      </span>
      <ArrowUpRight
        aria-hidden
        className={cn(
          'hidden size-8 shrink-0 rounded-full p-2 min-[1160px]:block',
          attention ? 'bg-navy text-white' : 'bg-canvas text-muted group-hover:text-navy',
        )}
      />
    </Link>
  );
}
