import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';
import type { PendingCount } from '@meuponto/shared';
import { useQuery } from './use-query';
import { useRefresh } from './use-refresh';

const NONE: PendingCount = { team: null, hr: null };
const REFRESH_MS = 5 * 60_000;

interface Pending {
  count: PendingCount;
  reload: () => Promise<void>;
}
const PendingContext = createContext<Pending>({ count: NONE, reload: async () => {} });

/** Solicitações que esperam pelo usuário. Sem internet o número só não aparece: não é um erro da tela. */
export function PendingProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const load = useCallback(
    async () =>
      enabled ? window.meuPonto.management.pending() : { ok: true as const, data: NONE },
    [enabled],
  );
  const { data, reload } = useQuery(load);
  useRefresh(reload, REFRESH_MS);
  return <PendingContext value={{ count: data ?? NONE, reload }}>{children}</PendingContext>;
}

export const usePending = () => useContext(PendingContext);

/** Quem abre a fila vê o número atual, e quem decide também. */
export function useFreshPending() {
  const { reload } = usePending();
  useEffect(() => void reload(), [reload]);
  return reload;
}
