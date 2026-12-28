import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { X } from 'lucide-react';
import { Alert } from './alert';

type ToastTone = 'success' | 'danger';
interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
}
interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const SUCCESS_MS = 7000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((t) => t.id !== id)),
    [],
  );
  const show = useCallback(
    (tone: ToastTone, message: string) => {
      const id = nextId.current++;
      setToasts((all) => [...all.slice(-2), { id, tone, message }]);
      // Erros ficam até serem dispensados.
      if (tone === 'success') window.setTimeout(() => dismiss(id), SUCCESS_MS);
    },
    [dismiss],
  );
  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => show('success', message),
      error: (message) => show('danger', message),
    }),
    [show],
  );
  return (
    <ToastContext value={api}>
      {children}
      <div
        aria-live="polite"
        className="fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-32px)] flex-col gap-2 print:hidden"
      >
        {toasts.map((toast) => (
          <Alert
            key={toast.id}
            tone={toast.tone}
            className="shadow-lg"
            action={
              <button
                type="button"
                aria-label="Dispensar aviso"
                onClick={() => dismiss(toast.id)}
                className="rounded p-0.5"
              >
                <X className="size-4" aria-hidden />
              </button>
            }
          >
            {toast.message}
          </Alert>
        ))}
      </div>
    </ToastContext>
  );
}

export function useToast() {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast fora do ToastProvider');
  return api;
}
