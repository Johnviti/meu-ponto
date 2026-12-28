import { Link, NavLink } from 'react-router-dom';
import { CalendarDays, Clock, FileSignature, House, RefreshCw, Settings } from 'lucide-react';
import type { UserProfile } from '@meuponto/shared';
import { useDashboard } from '@/hooks/use-dashboard';
import { cn } from '@/lib/cn';
import { firstAndLast, initials } from '@/lib/format';

/** Um grupo por visão do aplicativo; as de gestor e RH entram aqui quando existirem. */
const VIEWS = {
  employee: [
    { to: '/', label: 'Início', icon: House },
    { to: '/historico', label: 'Histórico', icon: CalendarDays },
    { to: '/cartoes', label: 'Cartões', icon: FileSignature },
    { to: '/sincronizacao', label: 'Sincronização', icon: RefreshCw },
    { to: '/preferencias', label: 'Preferências', icon: Settings },
  ],
} as const;

/** Estreita (ícone sobre o nome) em janelas pequenas; com os nomes ao lado quando há espaço. */
export function Sidebar({ user }: { user: UserProfile }) {
  const toSign = useDashboard().data?.reportsToSign.length ?? 0;
  return (
    <aside className="flex w-[92px] shrink-0 flex-col border-r border-line bg-white px-2 py-5 min-[1160px]:w-[212px] min-[1160px]:px-4 print:hidden">
      <div className="mb-7 flex items-center justify-center gap-2.5 min-[1160px]:justify-start min-[1160px]:px-2">
        <span className="flex size-9 items-center justify-center rounded-control bg-navy text-white">
          <Clock className="size-5" aria-hidden />
        </span>
        <span className="hidden text-lg font-bold tracking-tight text-navy min-[1160px]:inline">
          Meu Ponto
        </span>
      </div>
      <nav aria-label="Principal" className="flex flex-1 flex-col gap-1">
        {VIEWS.employee.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              cn(
                'relative flex flex-col items-center gap-1 rounded-[14px] py-2.5 text-[11px] font-semibold transition-colors min-[1160px]:flex-row min-[1160px]:gap-3 min-[1160px]:px-3 min-[1160px]:text-sm',
                isActive ? 'bg-lilac text-lilac-ink' : 'text-muted hover:bg-canvas hover:text-navy',
              )
            }
          >
            <Icon className="size-5" aria-hidden />
            {label}
            {to === '/cartoes' && toSign > 0 && (
              <span className="absolute top-1.5 right-4 min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] leading-5 font-bold text-white min-[1160px]:static min-[1160px]:ml-auto">
                {toSign}
                <span className="sr-only"> para assinar</span>
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      <Link
        to="/preferencias"
        title={user.name}
        className="flex flex-col items-center gap-1.5 rounded-[14px] p-2 text-center hover:bg-canvas min-[1160px]:flex-row min-[1160px]:gap-3 min-[1160px]:text-left"
      >
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lilac text-xs font-bold text-lilac-ink"
        >
          {initials(user.name)}
        </span>
        <span className="min-w-0">
          <span className="line-clamp-2 text-[11px] leading-tight font-semibold text-navy min-[1160px]:text-[13px]">
            {firstAndLast(user.name)}
          </span>
          <span className="hidden truncate text-xs text-muted min-[1160px]:block">
            {user.jobTitle}
          </span>
        </span>
      </Link>
    </aside>
  );
}
