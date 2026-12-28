import { useEffect } from 'react';
import { FolderOpen } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { LoadError, Loading } from '@/components/ui/states';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatInstant } from '@/lib/dates';
import { Fact } from './fact';

const load = () => window.meuPonto.backup.getState();

export function BackupCard({ timezone }: { timezone: string }) {
  const { data, error, reload } = useQuery(load);
  const { busy, error: folderError, run } = useAction();

  useEffect(() => window.meuPonto.events.onSyncState(() => void reload()), [reload]);

  return (
    <Card data-tour="backup">
      <CardTitle
        aside={
          <Button
            variant="outline"
            loading={busy}
            disabled={!data?.savedAt}
            onClick={() => void run(() => window.meuPonto.backup.openFolder())}
          >
            {!busy && <FolderOpen className="size-4" aria-hidden />} Abrir pasta
          </Button>
        }
      >
        Seu backup neste computador
      </CardTitle>
      {!data && (error ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />)}
      {data && (
        <>
          <dl className="grid grid-cols-3 gap-4">
            <Fact label="Última cópia">
              {data.savedAt ? formatInstant(data.savedAt, timezone) : 'Ainda não houve'}
            </Fact>
            <Fact label="Registros na cópia">{data.recordCount}</Fact>
            <Fact label="Ainda não enviados">{data.unsentCount}</Fact>
          </dl>
          <p className="mt-4 text-[13px] text-muted">
            Cada marcação, pedido de ajuste e assinatura é copiado na hora para uma pasta só sua. Se
            os dados do aplicativo se perderem, o que não foi enviado volta dela sozinho.
          </p>
        </>
      )}
      <div className="mt-3 space-y-2 empty:hidden">
        {data?.failed && (
          <Alert tone="danger" live>
            A última cópia falhou. Suas marcações continuam salvas no aplicativo. Verifique se há
            espaço livre no disco.
          </Alert>
        )}
        {folderError && (
          <Alert tone="danger" live>
            {folderError.message}
          </Alert>
        )}
      </div>
    </Card>
  );
}
