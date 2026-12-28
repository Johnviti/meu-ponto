import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CloudCheck, CloudUpload, RefreshCw, TriangleAlert, Wifi, WifiOff } from 'lucide-react';
import type { SyncState } from '@/lib/api';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';

export function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="min-w-0">
      <h1 className="truncate text-2xl leading-8 font-bold tracking-tight text-navy">{title}</h1>
      <p className="truncate text-[13px] text-muted">{subtitle}</p>
    </div>
  );
}

export function Topbar(props: {
  sync: SyncState | null;
  /** Quem não bate ponto não tem o que enviar nem a tela de sincronização. */
  tracksTime: boolean;
  children: ReactNode;
}) {
  const { sync, tracksTime, children } = props;
  return (
    <header className="mx-auto flex w-full max-w-[1480px] shrink-0 items-center justify-between gap-4 px-6 pt-5 pb-3 print:hidden">
      {children}
      {sync && (
        <div
          data-tour="connection"
          className="flex items-center gap-2 text-[13px] font-semibold whitespace-nowrap"
        >
          <span
            className={cn(
              'flex h-10 items-center gap-2 rounded-full bg-white px-4 shadow-card',
              sync.online ? 'text-success-ink' : 'text-danger-ink',
            )}
          >
            {sync.online ? (
              <Wifi className="size-4" aria-hidden />
            ) : (
              <WifiOff className="size-4" aria-hidden />
            )}
            {sync.online ? 'Conectado' : 'Sem conexão'}
          </span>
          {tracksTime && (
            <Link
              to="/sincronizacao"
              title="Ver sincronização"
              className="flex h-10 items-center gap-3 rounded-full bg-white px-4 shadow-card hover:bg-lilac-soft"
            >
              <SyncSummary sync={sync} />
            </Link>
          )}
        </div>
      )}
    </header>
  );
}

function SyncSummary({ sync }: { sync: SyncState }) {
  const { running, pendingCount, problemCount } = sync;
  return (
    <>
      {running && (
        <span className="flex items-center gap-1.5 text-brand">
          <RefreshCw className="size-4 animate-spin" aria-hidden /> Sincronizando
        </span>
      )}
      {problemCount > 0 && (
        <span className="flex items-center gap-1.5 text-danger-ink">
          <TriangleAlert className="size-4" aria-hidden /> {problemCount} com problema
        </span>
      )}
      {pendingCount > 0 && (
        <span className="flex items-center gap-1.5 text-warning-ink">
          <CloudUpload className="size-4" aria-hidden />
          {plural(pendingCount, 'pendente', 'pendentes')}
        </span>
      )}
      {!running && problemCount === 0 && pendingCount === 0 && (
        <span className="flex items-center gap-1.5 text-success-ink">
          <CloudCheck className="size-4" aria-hidden /> Tudo sincronizado
        </span>
      )}
    </>
  );
}
