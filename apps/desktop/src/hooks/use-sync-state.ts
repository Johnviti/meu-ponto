import { useEffect, useState } from 'react';
import { request, type SyncState } from '@/lib/api';

export function useSyncState(): SyncState | null {
  const [state, setState] = useState<SyncState | null>(null);
  useEffect(() => {
    let received = false;
    const stop = window.meuPonto.events.onSyncState((next) => {
      received = true;
      setState(next);
    });
    void request(() => window.meuPonto.sync.getState()).then((result) => {
      // Um evento que chegou antes da resposta é mais novo que ela.
      if (result.ok && !received) setState(result.data);
    });
    return stop;
  }, []);
  return state;
}
