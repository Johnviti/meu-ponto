import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '@/hooks/use-session';
import { useSetup } from '@/hooks/use-setup';
import { viewAt, viewsFor, type ViewKey } from '@/lib/views';
import { tourOf } from './steps';
import { Tour } from './tour';

const TourContext = createContext<((view: ViewKey) => void) | null>(null);

/** Quais tours cada pessoa já viu neste computador. Perder isso só mostra o tour de novo. */
const storageKey = (userId: string) => `meuponto:tours:${userId}`;
function readSeen(userId: string): string[] {
  try {
    const seen: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) ?? '[]');
    return Array.isArray(seen) ? seen.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Abre o tour de cada visão na primeira vez em que a pessoa entra nela. */
export function TourProvider({ online, children }: { online: boolean; children: ReactNode }) {
  const { session } = useSession();
  const { user, tracksTime } = session;
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { busy: settingUp, incomplete } = useSetup();
  const [seen, setSeen] = useState(() => readSeen(user.id));
  const [running, setRunning] = useState<ViewKey | null>(null);

  // Só na página inicial da visão: quem chegou por uma notificação quer resolver outra coisa.
  // Na implantação o guia vem antes: o tour espera o básico e, no RH, onde o guia fica, o guia todo.
  // Equipe e RH dependem do servidor; sem ele o tour mostraria telas vazias.
  const { key, pages } = viewAt(pathname, viewsFor(session));
  if (
    !running &&
    !settingUp &&
    !(key === 'hr' && incomplete) &&
    pathname === pages[0].to &&
    !seen.includes(key) &&
    (key === 'employee' ? tracksTime : online)
  )
    setRunning(key);

  const close = () => {
    if (!running) return;
    const next = [...new Set([...seen, running])];
    localStorage.setItem(storageKey(user.id), JSON.stringify(next));
    setSeen(next);
    setRunning(null);
  };

  const start = useMemo(
    () => (view: ViewKey) => {
      void navigate(viewsFor(session).find((v) => v.key === view)!.pages[0].to);
      setRunning(view);
    },
    [navigate, session],
  );
  return (
    <TourContext value={start}>
      {children}
      {running && <Tour key={running} steps={tourOf(running, tracksTime)} onClose={close} />}
    </TourContext>
  );
}

export function useStartTour() {
  const start = useContext(TourContext);
  if (!start) throw new Error('useStartTour fora do TourProvider');
  return start;
}
