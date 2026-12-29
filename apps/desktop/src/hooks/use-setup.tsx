import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { Setup } from '@meuponto/shared';
import { Loading } from '@/components/ui/states';
import { viewsFor } from '@/lib/views';
import { useQuery } from './use-query';
import { useSession } from './use-session';

/** Quanto a primeira tela espera pelo servidor; depois disso abre normalmente, sem o guia. */
const PATIENCE_MS = 4000;
const GUIDE = '/rh';
const COMPLETE: Setup = {
  company: true,
  ownProfile: true,
  ownSchedule: true,
  holidays: true,
  people: true,
};

/** Sem a empresa e a própria jornada, o ponto de quem entrou ainda não funciona direito. */
const isUrgent = (setup: Setup) => !setup.company || !setup.ownSchedule;
const isComplete = (setup: Setup) => Object.values(setup).every(Boolean);

/**
 * Até onde a implantação já foi vista neste computador: evita esperar pelo servidor a cada abertura
 * e, depois de completa, nem pergunta mais. Perder isso só refaz a pergunta.
 */
type Stage = 'usable' | 'complete';
const storageKey = (userId: string) => `meuponto:setup:${userId}`;
const stageOf = (userId: string) => localStorage.getItem(storageKey(userId)) as Stage | null;

interface SetupContextValue {
  /** null: não é do RH, ou ainda não se sabe (sem internet, por exemplo). */
  setup: Setup | null;
  /** O básico ainda falta, ou estamos perguntando: não é hora de abrir um tour. */
  busy: boolean;
  urgent: boolean;
  incomplete: boolean;
  reload: () => Promise<void>;
}
const SetupContext = createContext<SetupContextValue>({
  setup: null,
  busy: false,
  urgent: false,
  incomplete: false,
  reload: async () => {},
});

/** O que falta cadastrar para o sistema funcionar. Na primeira entrada, leva o RH direto ao guia. */
export function SetupProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const { roles, user } = session;
  const enabled = roles.includes('hr');
  const { pathname } = useLocation();

  const load = useCallback(async () => {
    if (!enabled || stageOf(user.id) === 'complete') return { ok: true as const, data: COMPLETE };
    const result = await window.meuPonto.management.getSetup();
    if (result.ok && !isUrgent(result.data))
      localStorage.setItem(storageKey(user.id), isComplete(result.data) ? 'complete' : 'usable');
    return result;
  }, [enabled, user.id]);
  const { data, error, reload } = useQuery(load);

  const [impatient, setImpatient] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setImpatient(true), PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const urgent = !!data && isUrgent(data);
  const incomplete = !!data && !isComplete(data);
  const [known] = useState(() => stageOf(user.id) !== null);
  const asking = enabled && !known && !data && !error && !impatient;

  // Quem volta de um cadastro precisa ver o passo já feito.
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    if (incomplete) void reload();
  }, [pathname, incomplete, reload]);

  // Uma vez por entrada, e só para quem abriria na página inicial: depois a pessoa anda à vontade.
  const [settled, setSettled] = useState(false);
  const home = viewsFor(session)[0].pages[0].to;
  if (!settled) {
    if (pathname !== home || home === GUIDE || (!asking && !urgent)) setSettled(true);
    else if (urgent) return <Navigate to={GUIDE} replace />;
    else
      return (
        <div className="mx-auto max-w-lg pt-24">
          <Loading />
        </div>
      );
  }

  return (
    <SetupContext
      value={{ setup: enabled ? data : null, busy: asking || urgent, urgent, incomplete, reload }}
    >
      {children}
    </SetupContext>
  );
}

export const useSetup = () => useContext(SetupContext);
