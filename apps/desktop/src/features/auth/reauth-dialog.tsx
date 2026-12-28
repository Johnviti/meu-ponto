import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { SlowHint } from '@/components/ui/slow-hint';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useSession } from '@/hooks/use-session';

export function ReauthDialog({ onClose }: { onClose: () => void }) {
  const { session, setSession } = useSession();
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [password, setPassword] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await run(() =>
      window.meuPonto.auth.login({ email: session.user.email, password }),
    );
    if (!result.ok) return setPassword('');
    setSession(result.data);
    toast.success('Acesso renovado. A sincronização vai continuar.');
    onClose();
  };

  return (
    <Dialog title="Entrar novamente" onClose={onClose} busy={busy}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p className="text-[13px] text-muted">
          O servidor pediu a senha de <strong>{session.user.email}</strong> para voltar a receber
          suas marcações.
        </p>
        <Field label="Senha">
          {(props) => (
            <Input
              {...props}
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>
        {error && (
          <Alert tone="danger" live>
            {error.message}
          </Alert>
        )}
        {busy && <SlowHint />}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Agora não
          </Button>
          <Button type="submit" loading={busy}>
            Entrar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
