import { useCallback, useEffect, useRef, useState } from 'react';
import { request, type AppError, type Result } from '@/lib/api';

export interface Query<T> {
  data: T | null;
  error: AppError | null;
  loading: boolean;
  reload: () => Promise<void>;
  /** Troca os dados sem consultar de novo (ex.: resposta de uma marcação). */
  setData: (data: T) => void;
}

/**
 * Carrega e recarrega quando os dados locais mudam. `load` precisa ser estável (useCallback):
 * quando muda, os dados anteriores são descartados. Em uma recarga com erro, os dados ficam.
 */
export function useQuery<T>(load: () => Promise<Result<T>>): Query<T> {
  const [state, setState] = useState<{
    load: typeof load;
    data: T | null;
    error: AppError | null;
    loading: boolean;
  }>({ load, data: null, error: null, loading: true });
  // Só a consulta mais recente pode gravar o resultado.
  const sequence = useRef(0);

  const reload = useCallback(async () => {
    const id = ++sequence.current;
    setState((s) =>
      s.load === load ? { ...s, loading: true } : { load, data: null, error: null, loading: true },
    );
    const result = await request(load);
    if (id !== sequence.current) return;
    setState((s) => ({
      load,
      data: result.ok ? result.data : s.data,
      error: result.ok ? null : result.error,
      loading: false,
    }));
  }, [load]);

  const setData = useCallback(
    (data: T) => {
      sequence.current++;
      setState({ load, data, error: null, loading: false });
    },
    [load],
  );

  useEffect(() => {
    void reload();
    return window.meuPonto.events.onDataChanged(() => void reload());
  }, [reload]);

  const current = state.load === load;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: current ? state.loading : true,
    reload,
    setData,
  };
}
