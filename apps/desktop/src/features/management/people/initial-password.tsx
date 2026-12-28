import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { InitialPassword } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { firstAndLast } from '@/lib/format';

export interface Issued extends InitialPassword {
  name: string;
}

/** A única vez em que a senha inicial aparece: nada fecha a janela além do botão. */
export function InitialPasswordDialog({
  issued,
  onClose,
}: {
  issued: Issued;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <Dialog
      // Insistir no Esc fecha o <dialog> por conta do navegador: ele é aberto de novo.
      key={attempt}
      title={`Acesso de ${firstAndLast(issued.name)}`}
      busy
      onClose={() => setAttempt((n) => n + 1)}
      footer={<Button onClick={onClose}>Já anotei</Button>}
    >
      <div className="space-y-4">
        <Alert tone="warning">
          <strong>Anote agora: a senha não aparece de novo.</strong>
        </Alert>
        <dl className="divide-y divide-line rounded-[14px] bg-canvas px-4">
          <Copyable label="Usuário" value={issued.username} />
          <Copyable label="Senha inicial" value={issued.password} />
        </dl>
        <p className="text-[13px] text-muted">
          Entregue só a essa pessoa, em particular. No primeiro acesso o aplicativo pede que ela
          crie a própria senha.
        </p>
      </div>
    </Dialog>
  );
}

function Copyable({ label, value }: { label: string; value: string }) {
  const text = useRef<HTMLElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'selected'>('idle');
  const copy = () => {
    // O aplicativo nega ao navegador toda permissão, inclusive a de navigator.clipboard; copiar o
    // que está selecionado não precisa de nenhuma e, se falhar, basta o Ctrl+C.
    window.getSelection()?.selectAllChildren(text.current!);
    setState(document.execCommand('copy') ? 'copied' : 'selected');
  };
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <dt className="text-xs text-muted">{label}</dt>
        <dd
          ref={text}
          className="font-mono text-base font-semibold break-all text-navy select-text"
        >
          {value}
        </dd>
      </div>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Copiar ${label.toLowerCase()}`}
        onClick={copy}
      >
        {state === 'copied' ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Copy className="size-4" aria-hidden />
        )}
        <span aria-live="polite">
          {{ idle: 'Copiar', copied: 'Copiado', selected: 'Use Ctrl+C' }[state]}
        </span>
      </Button>
    </div>
  );
}
