import { useState, type FormEvent } from 'react';
import { MIN_PASSWORD_LENGTH } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { PasswordInput } from '@/components/ui/password-input';
import { SlowHint } from '@/components/ui/slow-hint';
import type { useAction } from '@/hooks/use-action';
import type { Session } from '@/lib/api';

interface NewPasswordFormProps {
  username: string;
  /** A senha inicial, que a pessoa acabou de digitar. */
  password: string;
  /** De quem mostra o formulário, que não pode fechar no meio do envio. */
  action: ReturnType<typeof useAction>;
  onDone: (session: Session) => void;
  onCancel: () => void;
}

/** Primeiro acesso, ou senha redefinida: troca a senha inicial pela definitiva e já entra. */
export function NewPasswordForm(props: NewPasswordFormProps) {
  const { username, password, action, onDone, onCancel } = props;
  const { busy, error, run } = action;
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState<{ field: 'next' | 'again'; message: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = check(next, again, password);
    setProblem(found);
    if (found) return;
    const result = await run(() =>
      window.meuPonto.auth.changePassword({ username, password, newPassword: next }),
    );
    if (result.ok) onDone(result.data);
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <Field
        label="Nova senha"
        hint={`Pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`}
        error={problem?.field === 'next' ? problem.message : null}
      >
        {(field) => (
          <PasswordInput
            {...field}
            required
            autoFocus
            maxLength={200}
            autoComplete="new-password"
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
              setProblem(null);
            }}
          />
        )}
      </Field>
      <Field
        label="Repita a nova senha"
        error={problem?.field === 'again' ? problem.message : null}
      >
        {(field) => (
          <PasswordInput
            {...field}
            required
            maxLength={200}
            autoComplete="new-password"
            value={again}
            onChange={(event) => {
              setAgain(event.target.value);
              setProblem(null);
            }}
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
        <Button variant="outline" onClick={onCancel} disabled={busy}>
          Voltar
        </Button>
        <Button type="submit" loading={busy}>
          {busy ? 'Criando...' : 'Criar senha e entrar'}
        </Button>
      </div>
    </form>
  );
}

function check(next: string, again: string, current: string) {
  if (next.length < MIN_PASSWORD_LENGTH)
    return {
      field: 'next' as const,
      message: `Use pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`,
    };
  if (next === current)
    return { field: 'next' as const, message: 'Escolha uma senha diferente da inicial.' };
  if (next !== again) return { field: 'again' as const, message: 'As senhas não são iguais.' };
  return null;
}
