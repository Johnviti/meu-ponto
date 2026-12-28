import { useCallback } from 'react';
import type { Settings } from '@/lib/api';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';

const load = () => window.meuPonto.settings.get();

export function useSettings() {
  const query = useQuery(load);
  const { busy, error, run } = useAction();
  const { setData } = query;
  const update = useCallback(
    async (input: Partial<Settings>) => {
      const result = await run(() => window.meuPonto.settings.update(input));
      if (result.ok) setData(result.data);
      return result.ok;
    },
    [run, setData],
  );
  return { query, busy, error, update };
}
