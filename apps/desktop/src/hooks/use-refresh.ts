import { useEffect } from 'react';

/** Repete a consulta enquanto a janela está à vista, e assim que ela volta a aparecer. */
export function useRefresh(reload: () => Promise<void>, everyMs: number) {
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.hidden || Date.now() - last < everyMs) return;
      last = Date.now();
      void reload();
    };
    const timer = window.setInterval(refresh, Math.min(everyMs, 15_000));
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reload, everyMs]);
}
