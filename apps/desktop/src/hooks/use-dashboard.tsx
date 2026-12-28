import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { toLocal } from '@meuponto/shared';
import type { Dashboard } from '@/lib/api';
import { useQuery, type Query } from './use-query';

const DashboardContext = createContext<Query<Dashboard> | null>(null);
const loadDashboard = () => window.meuPonto.clock.getDashboard();

/** Compartilhado pela área autenticada: fuso, período corrente e cartões a assinar. */
export function DashboardProvider({ children }: { children: ReactNode }) {
  const query = useQuery(loadDashboard);
  const { data, reload } = query;
  const lastDate = useRef<string | null>(null);

  useEffect(() => {
    if (!data) return;
    const localDate = (instant: Date) => toLocal(instant, data.timezone).localDatetime.slice(0, 10);
    lastDate.current = localDate(new Date(data.now));
    const timer = window.setInterval(() => {
      const today = localDate(new Date());
      if (today === lastDate.current) return;
      lastDate.current = today;
      void reload();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [data, reload]);

  return <DashboardContext value={query}>{children}</DashboardContext>;
}

export function useDashboard() {
  const query = useContext(DashboardContext);
  if (!query) throw new Error('useDashboard fora do DashboardProvider');
  return query;
}

/** Fuso da jornada; enquanto não carrega, o do computador. */
export const useTimezone = (): string =>
  useDashboard().data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
