import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

interface DialogProps {
  title: ReactNode;
  onClose: () => void;
  /** Impede fechar durante uma gravação. */
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

/** <dialog> modal nativo: prende o foco e fecha com Esc. Existe enquanto estiver renderizado. */
export function Dialog({ title, onClose, busy, wide, children, footer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      // O navegador pode fechar por conta própria no segundo Esc; o estado da tela precisa acompanhar.
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
      className={cn(
        'm-auto max-h-[calc(100vh-32px)] w-[calc(100vw-32px)] flex-col overflow-hidden rounded-card bg-white text-ink shadow-xl open:flex',
        wide ? 'max-w-3xl' : 'max-w-md',
      )}
    >
      <header className="flex items-center justify-between gap-4 px-6 pt-5 pb-2">
        <h2 id={titleId} className="text-lg font-semibold text-navy">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Fechar"
          className="rounded-full bg-canvas p-1.5 text-muted hover:text-navy"
        >
          <X className="size-5" aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3">{children}</div>
      {footer && (
        <footer className="flex flex-wrap justify-end gap-2 px-6 pt-2 pb-5">{footer}</footer>
      )}
    </dialog>
  );
}
