import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '@/hooks/use-session';
import { viewAt, VIEWS, type ViewKey } from '@/lib/views';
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
  const { user } = useSession().session;
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [seen, setSeen] = useState(() => readSeen(user.id));
  const [running, setRunning] = useState<ViewKey | null>(null);

  // Só na página inicial da visão: quem chegou por uma notificação quer resolver outra coisa.
  // Equipe e RH dependem do servidor; sem ele o tour mostraria telas vazias.
  const { key, pages } = viewAt(pathname);
  if (!running && pathname === pages[0].to && !seen.includes(key) && (online || key === 'employee'))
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
      void navigate(VIEWS.find((v) => v.key === view)!.pages[0].to);
      setRunning(view);
    },
    [navigate],
  );
  return (
    <TourContext value={start}>
      {children}
      {running && <Tour key={running} view={running} onClose={close} />}
    </TourContext>
  );
}

export function useStartTour() {
  const start = useContext(TourContext);
  if (!start) throw new Error('useStartTour fora do TourProvider');
  return start;
}
