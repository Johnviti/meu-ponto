import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { toLocal } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ReauthDialog } from '@/features/auth/reauth-dialog';
import { SetupReminder } from '@/features/setup/setup-guide';
import { UnsentBanner } from '@/features/sync/unsent-banner';
import { TourProvider } from '@/features/tour/tour-provider';
import { useTimezone } from '@/hooks/use-dashboard';
import { useNow } from '@/hooks/use-now';
import { useSession } from '@/hooks/use-session';
import { useSyncState } from '@/hooks/use-sync-state';
import { formatLongDate, greeting } from '@/lib/dates';
import { pageAt, viewsFor } from '@/lib/views';
import { ErrorBoundary } from './error-boundary';
import { Sidebar } from './sidebar';
import { Heading, Topbar } from './topbar';
import { UpdateBanner } from './update-banner';

/** Separado para que o relógio não redesenhe a página inteira a cada segundo. */
function Greeting() {
  const { user } = useSession().session;
  const { localDatetime } = toLocal(useNow(), useTimezone());
  return (
    <Heading
      title={`${greeting(localDatetime)}, ${user.name.split(' ')[0]}`}
      subtitle={formatLongDate(localDatetime.slice(0, 10))}
    />
  );
}

export function Layout() {
  const { session } = useSession();
  const sync = useSyncState();
  const [reauth, setReauth] = useState(false);
  const { pathname } = useLocation();
  const scroller = useRef<HTMLElement>(null);
  const { to, title, subtitle } = pageAt(pathname, viewsFor(session));
  const { tracksTime } = session;

  useEffect(() => {
    document.title = `${title} - Meu Ponto Certo`;
    scroller.current?.scrollTo(0, 0);
  }, [title, pathname]);

  return (
    <TourProvider online={sync?.online ?? false}>
      <div className="flex h-full print:block">
        <Sidebar session={session} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar sync={sync} tracksTime={tracksTime}>
            {to === '/' ? <Greeting /> : <Heading title={title} subtitle={subtitle} />}
          </Topbar>
          <main ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1480px] space-y-4 px-6 pt-2 pb-6">
              {sync && (
                <UnsentBanner
                  sync={sync}
                  needsReauth={session.needsReauth}
                  tracksTime={tracksTime}
                  onReauth={() => setReauth(true)}
                />
              )}
              {session.needsReauth && !sync?.pendingCount && (
                <Alert
                  tone="warning"
                  live
                  action={
                    <Button size="sm" onClick={() => setReauth(true)}>
                      Entrar novamente
                    </Button>
                  }
                >
                  {tracksTime ? (
                    <>
                      <strong>Entre novamente para sincronizar.</strong> Você pode continuar
                      marcando o ponto: tudo fica salvo neste computador.
                    </>
                  ) : (
                    <>
                      <strong>Sua sessão venceu.</strong> Entre novamente para acompanhar as
                      pessoas.
                    </>
                  )}
                </Alert>
              )}
              {tracksTime && session.deviceStatus === 'secondary' && (
                <Alert tone="primary">
                  Este não é o seu computador principal. As marcações feitas aqui valem normalmente,
                  mas evite marcar o mesmo horário nos dois.
                </Alert>
              )}
              <UpdateBanner />
              {pathname !== '/rh' && <SetupReminder />}
              <ErrorBoundary key={pathname}>
                <Outlet />
              </ErrorBoundary>
            </div>
          </main>
        </div>
        {reauth && <ReauthDialog onClose={() => setReauth(false)} />}
      </div>
    </TourProvider>
  );
}
