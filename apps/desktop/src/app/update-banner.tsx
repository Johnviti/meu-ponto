import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { request } from '@/lib/api';

/** Só aparece quando a versão nova já foi baixada: atualizar leva segundos. */
export function UpdateBanner() {
  const [version, setVersion] = useState<string | null>(null);
  const { busy, run } = useAction();
  useEffect(() => {
    void request(() => window.meuPonto.app.getUpdate()).then((result) => {
      if (result.ok && result.data) setVersion(result.data);
    });
    return window.meuPonto.events.onUpdateReady(setVersion);
  }, []);
  if (!version) return null;
  return (
    <Alert
      tone="primary"
      live
      action={
        <Button
          size="sm"
          loading={busy}
          onClick={() => void run(() => window.meuPonto.app.installUpdate())}
        >
          Atualizar agora
        </Button>
      }
    >
      <strong>Versão {version} pronta.</strong> O Meu Ponto Certo fecha e abre de novo em alguns segundos.
      Nada do que você registrou se perde.
    </Alert>
  );
}
