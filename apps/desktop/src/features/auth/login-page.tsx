import { useState, type FormEvent } from 'react';
import { Clock } from 'lucide-react';
import { DeskIllustration } from '@/components/desk-illustration';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { SlowHint } from '@/components/ui/slow-hint';
import { ServerAddress } from '@/features/settings/server-address';
import { useAction } from '@/hooks/use-action';
import { useSessionQuery } from '@/hooks/use-session';

export function LoginPage() {
  const { setData } = useSessionQuery();
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await run(() =>
      window.meuPonto.auth.login({ email: email.trim().toLowerCase(), password }),
    );
    if (result.ok) setData({ session: result.data });
    else setPassword('');
  };

  return (
    <main className="grid min-h-full min-[900px]:grid-cols-2">
      <div className="hidden p-4 min-[900px]:block">
        <div className="flex h-full flex-col justify-between rounded-[28px] bg-linear-to-br from-lilac to-[#e0e4fd] p-10">
          <p className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-navy">
            <span className="flex size-9 items-center justify-center rounded-control bg-navy text-white">
              <Clock className="size-5" aria-hidden />
            </span>
            Meu Ponto
          </p>
          <DeskIllustration className="mx-auto w-full max-w-md" />
          <p className="max-w-sm text-2xl leading-8 font-bold tracking-tight text-navy">
            Sua jornada registrada, com ou sem internet.
          </p>
        </div>
      </div>
      <div className="flex flex-col items-center justify-center gap-6 p-8">
        <div className="w-full max-w-sm">
          <h1 className="text-[28px] leading-9 font-bold tracking-tight text-navy">Entrar</h1>
          <p className="mt-1 mb-6 text-[13px] text-muted">
            O primeiro acesso precisa de internet. Depois, o ponto funciona mesmo sem conexão.
          </p>
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <Field label="E-mail">
              {(props) => (
                <Input
                  {...props}
                  type="email"
                  required
                  autoFocus
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              )}
            </Field>
            <Field label="Senha">
              {(props) => (
                <Input
                  {...props}
                  type="password"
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
        </div>
        {/* Sem isto, um endereço errado deixaria o colaborador trancado para fora das preferências. */}
        <details className="w-full max-w-sm text-[13px]">
          <summary className="font-semibold text-brand">Configurar servidor</summary>
          <div className="mt-3 rounded-card bg-white p-5 shadow-card">
            <ServerAddress />
          </div>
        </details>
      </div>
    </main>
  );
}
