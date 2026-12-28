import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { useSettings } from './use-settings';

const isHttpUrl = (value: string) => /^https?:\/\/[^\s/]+/i.test(value) && URL.canParse(value);

export function ServerAddress() {
  const { query, busy, error, update } = useSettings();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [saved, setSaved] = useState(false);
  const value = draft ?? query.data?.apiUrl ?? '';
  const failure = error ?? query.error;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const apiUrl = value.trim();
    if (!isHttpUrl(apiUrl)) return setInvalid(true);
    if (await update({ apiUrl })) {
      setDraft(null);
      setSaved(true);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-2">
      <Field
        label="Endereço do servidor"
        hint="Fornecido pela empresa."
        error={invalid ? 'Informe um endereço que comece com https:// ou http://.' : null}
      >
        {(props) => (
          <div className="flex gap-2">
            <Input
              {...props}
              value={value}
              spellCheck={false}
              onChange={(event) => {
                setDraft(event.target.value);
                setInvalid(false);
                setSaved(false);
              }}
            />
            <Button type="submit" variant="outline" loading={busy} disabled={draft === null}>
              Salvar
            </Button>
          </div>
        )}
      </Field>
      {failure && (
        <Alert tone="danger" live>
          {failure.message}
        </Alert>
      )}
      {saved && (
        <Alert tone="success" live>
          Endereço salvo.
        </Alert>
      )}
    </form>
  );
}
