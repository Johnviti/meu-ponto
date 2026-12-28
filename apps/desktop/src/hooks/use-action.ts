import { useCallback, useRef, useState } from 'react';
import { request, type AppError, type Result } from '@/lib/api';

/** Executa uma operação por vez, com estado de ocupado e erro. Desistir (CANCELLED) não é erro. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  // O estado só muda no próximo render; a ref barra o segundo clique de um duplo clique.
  const running = useRef(false);

  const run = useCallback(async <T>(call: () => Promise<Result<T>>): Promise<Result<T>> => {
    if (running.current) return { ok: false, error: { code: 'CANCELLED', message: '' } };
    running.current = true;
    setBusy(true);
    setError(null);
    const result = await request(call);
    running.current = false;
    setBusy(false);
    if (!result.ok && result.error.code !== 'CANCELLED') setError(result.error);
    return result;
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { busy, error, run, clearError };
}
