import { Link, useLocation } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useDashboard } from '@/hooks/use-dashboard';
import { usePending } from '@/hooks/use-pending';
import { cn } from '@/lib/cn';
import { firstAndLast, initials, plural } from '@/lib/format';
import type { Session } from '@/lib/api';
import { pageAt, settingsPath, viewAt, viewsFor } from '@/lib/views';

/** Estreita (ícone sobre o nome) em janelas pequenas; com os nomes ao lado quando há espaço. */
export function Sidebar({ session }: { session: Session }) {
  const { user } = session;
  const { pathname } = useLocation();
  const toSign = useDashboard().data?.reportsToSign.length ?? 0;
  const { count } = usePending();
  const views = viewsFor(session);
  const view = viewAt(pathname, views);
  const page = pageAt(pathname, views);
  /** O que espera por alguém em cada página do menu. */
  const badges: Record<string, [count: number, meaning: string]> = {
    '/cartoes': [toSign, 'para assinar'],
    '/equipe/solicitacoes': [count.team ?? 0, 'para decidir'],
    '/rh/solicitacoes': [count.hr ?? 0, 'para decidir'],
  };

  return (
    <aside className="flex w-[92px] shrink-0 flex-col border-r border-line bg-white px-2 py-5 min-[1160px]:w-[212px] min-[1160px]:px-4 print:hidden">
      <div className="mb-4 flex shrink-0 items-center justify-center min-[1160px]:mb-7 gap-2.5 min-[1160px]:justify-start min-[1160px]:px-2">
        <span className="flex size-9 items-center justify-center rounded-control bg-navy text-white">
          <Clock className="size-5" aria-hidden />
        </span>
        <span className="hidden whitespace-nowrap text-base font-bold tracking-tight text-navy min-[1160px]:inline">
          Meu Ponto Certo
        </span>
      </div>
      {views.length > 1 && (
        <nav
          aria-label="Trocar de visão"
          data-tour="views"
          className="mb-3 flex shrink-0 flex-col gap-1 rounded-[16px] bg-canvas p-1 min-[1160px]:mb-5"
        >
          {views.map(({ key, label, icon: Icon, pages }) => {
            const active = key === view.key;
            const waiting = key === 'employee' ? toSign : (count[key] ?? 0);
            return (
              <Link
                key={key}
                to={pages[0].to}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'relative flex flex-col items-center gap-0.5 rounded-control px-1 py-1.5 text-center text-[11px] leading-tight font-semibold transition-colors min-[1160px]:flex-row min-[1160px]:gap-2.5 min-[1160px]:px-3 min-[1160px]:py-2 min-[1160px]:text-[13px]',
                  active ? 'bg-navy text-white' : 'text-muted hover:text-navy',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {label}
                {/* Só um ponto: o número está no menu da própria visão. */}
                {!active && waiting > 0 && (
                  <span className="absolute top-1.5 right-2 size-2 rounded-full bg-primary min-[1160px]:static min-[1160px]:ml-auto">
                    <span className="sr-only">{plural(waiting, 'pendência', 'pendências')}</span>
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      )}
      <nav aria-label={view.label} className="flex flex-1 flex-col gap-1 overflow-y-auto">
        {view.pages.map(({ to, label, icon: Icon }) => {
          const active = to === page.to;
          const [waiting, meaning] = badges[to] ?? [0, ''];
          return (
            <Link
              key={to}
              to={to}
              data-tour={`nav:${to}`}
              aria-current={active ? 'page' : undefined}
              className={cn(
                views.length > 1 ? 'gap-0.5 py-1' : 'gap-1 py-2.5',
                'relative flex shrink-0 flex-col items-center rounded-[14px] text-[11px] font-semibold transition-colors min-[1160px]:flex-row min-[1160px]:gap-3 min-[1160px]:px-3 min-[1160px]:py-2.5 min-[1160px]:text-sm',
                active ? 'bg-lilac text-lilac-ink' : 'text-muted hover:bg-canvas hover:text-navy',
              )}
            >
              <Icon className="size-5" aria-hidden />
              {label}
              {waiting > 0 && (
                <span className="absolute top-1.5 right-4 min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] leading-5 font-bold text-white min-[1160px]:static min-[1160px]:ml-auto">
                  {waiting}
                  <span className="sr-only"> {meaning}</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <Link
        to={settingsPath(view)}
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
