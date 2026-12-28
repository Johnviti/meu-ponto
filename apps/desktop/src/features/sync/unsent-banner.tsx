import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CloudOff, KeyRound, RefreshCw, WifiOff } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import type { SyncState } from '@/lib/api';
import { plural } from '@/lib/format';

interface UnsentBannerProps {
  sync: SyncState;
  needsReauth: boolean;
  tracksTime: boolean;
  onReauth: () => void;
}

/** Enquanto há algo só neste computador e nada está sendo enviado, o aviso ocupa o topo de todas as telas. */
export function UnsentBanner({ sync, needsReauth, tracksTime, onReauth }: UnsentBannerProps) {
  const { online, internet, pendingCount } = sync;
  const toast = useToast();
  const { busy, run } = useAction();
  const blocked = pendingCount > 0 && (!online || needsReauth);

  const wasBlocked = useRef(false);
  useEffect(() => {
    if (blocked) wasBlocked.current = true;
    else if (wasBlocked.current && pendingCount === 0) {
      wasBlocked.current = false;
      if (online) toast.success('Pronto: tudo que estava neste computador foi enviado.');
    }
  }, [blocked, pendingCount, online, toast]);

  if (!blocked) {
    if (online) return null;
    return (
      <Alert tone="warning" live>
        <strong>{internet ? 'O servidor não está respondendo.' : 'Você está sem internet.'}</strong>{' '}
        {tracksTime
          ? 'Pode marcar o ponto normalmente: fica salvo neste computador e será enviado quando a conexão voltar.'
          : 'Os dados das pessoas vêm do servidor e aparecem de novo quando a conexão voltar.'}
      </Alert>
    );
  }

  const saved = (
    <>
      <strong>
        {plural(pendingCount, 'registro está', 'registros estão')} só neste computador
      </strong>
      , com cópia de segurança.
    </>
  );
  const details = tracksTime && (
    <Link to="/sincronizacao" className={buttonVariants({ variant: 'onDanger', size: 'lg' })}>
      Ver o que falta
    </Link>
  );

  if (online)
    return (
      <Banner
        icon={<KeyRound className="size-9" aria-hidden />}
        title="Entre novamente para sincronizar"
        actions={
          <>
            {details}
            <Button variant="outline" size="lg" onClick={onReauth}>
              Entrar novamente
            </Button>
          </>
        }
      >
        {saved} O servidor pediu a sua senha para voltar a receber.
      </Banner>
    );

  return (
    <Banner
      icon={
        internet ? (
          <CloudOff className="size-9" aria-hidden />
        ) : (
          <WifiOff className="size-9" aria-hidden />
        )
      }
      title={internet ? 'O servidor não está respondendo' : 'Você está sem internet'}
      actions={
        <>
          {details}
          <Button
            variant="outline"
            size="lg"
            loading={busy || sync.running}
            onClick={() => void run(() => window.meuPonto.sync.syncNow())}
          >
            {!(busy || sync.running) && <RefreshCw className="size-4" aria-hidden />}
            {busy || sync.running ? 'Tentando...' : 'Tentar agora'}
          </Button>
        </>
      }
    >
      {saved}{' '}
      {internet
        ? 'O envio recomeça sozinho quando ele voltar.'
        : 'Conecte-se à internet para sincronizar.'}
      {tracksTime && ' Não é preciso marcar de novo.'}
    </Banner>
  );
}

function Banner({
  icon,
  title,
  children,
  actions,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <section
      role="alert"
      className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-card bg-danger-ink px-6 py-5 text-white"
    >
      <span className="flex size-16 shrink-0 items-center justify-center rounded-[18px] bg-white/15">
        {icon}
      </span>
      <div className="min-w-0 flex-[1_1_340px]">
        <h2 className="text-[26px] leading-8 font-bold tracking-tight">{title}</h2>
        <p className="mt-1 text-[15px] leading-6">{children}</p>
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </section>
  );
}
