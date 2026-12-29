import { useState, type FormEvent } from 'react';
import { Clock } from 'lucide-react';
import { DeskIllustration } from '@/components/desk-illustration';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { PasswordInput } from '@/components/ui/password-input';
import { SlowHint } from '@/components/ui/slow-hint';
import { useAction } from '@/hooks/use-action';
import { useSessionQuery } from '@/hooks/use-session';
import { NewPasswordForm } from './new-password-form';

export function LoginPage() {
  const { setData } = useSessionQuery();
  const action = useAction();
  const { busy, error, run, clearError } = action;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  /** Entrou com a senha inicial: falta criar a definitiva. */
  const [creating, setCreating] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await run(() => window.meuPonto.auth.login({ username, password }));
    if (result.ok) return setData({ session: result.data });
    if (result.error.code !== 'PASSWORD_CHANGE') return setPassword('');
    clearError();
    setCreating(true);
  };

  return (
    <main className="grid min-h-full min-[900px]:grid-cols-2">
      <div className="hidden p-4 min-[900px]:block">
        <div className="flex h-full flex-col justify-between rounded-[28px] bg-linear-to-br from-lilac to-[#e0e4fd] p-10">
          <p className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-navy">
            <span className="flex size-9 items-center justify-center rounded-control bg-navy text-white">
              <Clock className="size-5" aria-hidden />
            </span>
            Meu Ponto Certo
          </p>
          <DeskIllustration className="mx-auto w-full max-w-md" />
          <p className="max-w-sm text-2xl leading-8 font-bold tracking-tight text-navy">
            Sua jornada registrada, com ou sem internet.
          </p>
        </div>
      </div>
      <div className="flex flex-col items-center justify-center gap-6 p-8">
        <div className="w-full max-w-sm">
          <h1 className="text-[28px] leading-9 font-bold tracking-tight text-navy">
            {creating ? 'Crie a sua senha' : 'Entrar'}
          </h1>
          <p className="mt-1 mb-6 text-[13px] text-muted">
            {creating
              ? 'Só você deve saber esta senha: é com ela que você entra e assina o cartão de ponto.'
              : 'O primeiro acesso precisa de internet. Depois, o ponto funciona mesmo sem conexão.'}
          </p>
          {creating ? (
            <NewPasswordForm
              username={username}
              password={password}
              action={action}
              onDone={(session) => setData({ session })}
              onCancel={() => {
                clearError();
                setPassword('');
                setCreating(false);
              }}
            />
          ) : (
            <form onSubmit={(event) => void submit(event)} className="space-y-4">
              <Field label="Usuário" hint="nome.sobrenome">
                {(props) => (
                  <Input
                    {...props}
                    type="text"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    autoFocus
                    autoComplete="username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Senha">
                {(props) => (
                  <PasswordInput
                    {...props}
                    required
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
              <Button type="submit" size="lg" className="w-full" loading={busy}>
                {busy ? 'Entrando...' : 'Entrar'}
              </Button>
              {busy && <SlowHint />}
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
