import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { PasswordInput } from '@/components/ui/password-input';
import { SlowHint } from '@/components/ui/slow-hint';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useSession } from '@/hooks/use-session';
import type { Session } from '@/lib/api';
import { NewPasswordForm } from './new-password-form';

export function ReauthDialog({ onClose }: { onClose: () => void }) {
  const { session, setSession } = useSession();
  const action = useAction();
  const { busy, error, run, clearError } = action;
  const toast = useToast();
  const [password, setPassword] = useState('');
  /** A senha foi redefinida: a digitada é a inicial e falta criar a definitiva. */
  const [creating, setCreating] = useState(false);

  const enter = (next: Session) => {
    setSession(next);
    toast.success(
      next.tracksTime ? 'Acesso renovado. A sincronização vai continuar.' : 'Acesso renovado.',
    );
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await run(() =>
      window.meuPonto.auth.login({ username: session.user.username, password }),
    );
    if (result.ok) return enter(result.data);
    if (result.error.code !== 'PASSWORD_CHANGE') return setPassword('');
    clearError();
    setCreating(true);
  };

  if (creating)
    return (
      <Dialog title="Crie a sua senha" onClose={onClose} busy={busy}>
        <p className="mb-4 text-[13px] text-muted">
          A sua senha foi redefinida. Só você deve saber a nova
          {session.tracksTime && ': é com ela que você entra e assina o cartão de ponto'}.
        </p>
        <NewPasswordForm
          username={session.user.username}
          password={password}
          action={action}
          onDone={enter}
          onCancel={() => {
            clearError();
            setPassword('');
            setCreating(false);
          }}
        />
      </Dialog>
    );

  return (
    <Dialog title="Entrar novamente" onClose={onClose} busy={busy}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p className="text-[13px] text-muted">
          O servidor pediu a senha de <strong>{session.user.username}</strong> para{' '}
          {session.tracksTime ? 'voltar a receber suas marcações' : 'mostrar os dados de novo'}.
        </p>
        <Field label="Senha">
          {(props) => (
            <PasswordInput
              {...props}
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
