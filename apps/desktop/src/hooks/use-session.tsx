import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { onSessionLost, type Session } from '@/lib/api';
import { useQuery, type Query } from './use-query';

const SessionContext = createContext<Query<{ session: Session | null }> | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  // Embrulhado em objeto para distinguir "sem sessão" de "ainda não carregou".
  const load = useCallback(async () => {
    const result = await window.meuPonto.auth.getSession();
    return result.ok ? { ok: true as const, data: { session: result.data } } : result;
  }, []);
  const query = useQuery(load);
  const { reload } = query;
  useEffect(() => onSessionLost(() => void reload()), [reload]);
  return <SessionContext value={query}>{children}</SessionContext>;
}

export function useSessionQuery() {
  const query = useContext(SessionContext);
  if (!query) throw new Error('useSessionQuery fora do SessionProvider');
  return query;
}

/** Só dentro da área autenticada. */
export function useSession() {
  const { data, setData } = useSessionQuery();
  if (!data?.session) throw new Error('useSession sem sessão');
  const session = data.session;
  return useMemo(
    () => ({ session, setSession: (next: Session | null) => setData({ session: next }) }),
    [session, setData],
  );
}
