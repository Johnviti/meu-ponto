import type { Result } from '../../contract/ipc';

export type * from '../../contract/ipc';

const SESSION_LOST = 'meuponto:session-lost';

/** Chamada ao processo principal que nunca lança e avisa quando a sessão local deixou de existir. */
export async function request<T>(call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const result = await call();
    if (!result.ok && result.error.code === 'UNAUTHENTICATED')
      window.dispatchEvent(new Event(SESSION_LOST));
    return result;
  } catch (cause) {
    console.error(cause);
    return {
      ok: false,
      error: {
        code: 'INTERNAL',
        message: 'O aplicativo não respondeu. Tente de novo ou reinicie o Meu Ponto Certo.',
      },
    };
  }
}

export function onSessionLost(listener: () => void): () => void {
  window.addEventListener(SESSION_LOST, listener);
  return () => window.removeEventListener(SESSION_LOST, listener);
}
