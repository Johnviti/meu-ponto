import { useState, type FormEvent } from 'react';
import { FileSignature } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { PasswordInput } from '@/components/ui/password-input';
import { useAction } from '@/hooks/use-action';
import type { ReportDetail } from '@/lib/api';
import { formatReference } from '@/lib/dates';

interface SignFormProps {
  detail: ReportDetail;
  onSigned: (detail: ReportDetail) => void;
  /** O conteúdo não é mais o que estava na tela. */
  onChanged: () => Promise<void>;
}

export function SignForm({ detail, onSigned, onChanged }: SignFormProps) {
  const [checked, setChecked] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const { reference } = detail.report.period;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = await run(() =>
      window.meuPonto.reports.sign({ reference, hash: detail.hash, password }),
    );
    if (result.ok) return onSigned(result.data);
    setPassword('');
    if (result.error.code === 'REPORT_CHANGED') {
      setChecked(false);
      await onChanged();
    } else if (result.error.code === 'ALREADY_SIGNED') await onChanged();
  };

  return (
    <Card>
      <CardTitle>Assinar cartão de {formatReference(reference)}</CardTitle>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
          <input
            type="checkbox"
            required
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          Conferi as marcações e estou de acordo
        </label>
        <Field label="Sua senha" hint="A mesma do acesso. Funciona sem internet.">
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
        <Button
          type="submit"
          className="w-full"
          loading={busy}
          disabled={!checked || password === ''}
        >
          {!busy && <FileSignature className="size-4" aria-hidden />}
          {busy ? 'Assinando...' : 'Assinar cartão'}
        </Button>
      </form>
    </Card>
  );
}
