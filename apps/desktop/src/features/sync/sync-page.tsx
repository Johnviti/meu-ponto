import { useEffect, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useAction } from '@/hooks/use-action';
import { useTimezone } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import { useSyncState } from '@/hooks/use-sync-state';
import type { SyncItem } from '@/lib/api';
import { formatInstant } from '@/lib/dates';
import { SYNC_KIND_LABELS, SYNC_LABELS } from '@/lib/labels';

const loadItems = () => window.meuPonto.sync.listItems();

export function SyncPage() {
  const items = useQuery(loadItems);
  const sync = useSyncState();
  const timezone = useTimezone();
  const { busy, error, run } = useAction();
  const { reload } = items;

  // A fila muda de estado (enviando, nova tentativa) sem que os dados do ponto mudem.
  useEffect(() => window.meuPonto.events.onSyncState(() => void reload()), [reload]);

  const syncNow = async () => {
    await run(() => window.meuPonto.sync.syncNow());
    await reload();
  };

  return (
    <>
      <Card>
        <CardTitle
          aside={
            <Button onClick={() => void syncNow()} loading={busy || sync?.running}>
              {!(busy || sync?.running) && <RefreshCw className="size-4" aria-hidden />}
              {busy || sync?.running ? 'Sincronizando...' : 'Sincronizar agora'}
            </Button>
          }
        >
          Situação
        </CardTitle>
        {sync && (
          <dl className="grid grid-cols-2 gap-4 min-[860px]:grid-cols-4">
            <Fact label="Conexão com o servidor">{sync.online ? 'Conectado' : 'Sem conexão'}</Fact>
            <Fact label="Última sincronização">
              {sync.lastSyncAt ? formatInstant(sync.lastSyncAt, timezone) : 'Ainda não houve'}
            </Fact>
            <Fact label="Aguardando envio">{sync.pendingCount}</Fact>
            <Fact label="Com problema">{sync.problemCount}</Fact>
          </dl>
        )}
        <div className="mt-4 space-y-2 empty:hidden">
          {error ? (
            <Alert tone="danger" live>
              {error.message}
            </Alert>
          ) : (
            sync?.lastError && <Alert tone="warning">{sync.lastError}</Alert>
          )}
          {sync && !sync.online && (
            <Alert tone="primary">
              O envio recomeça sozinho quando a conexão voltar. Nada se perde enquanto isso.
            </Alert>
          )}
        </div>
      </Card>

      <Card>
        <CardTitle>Itens não enviados</CardTitle>
        {items.error && <LoadError error={items.error} onRetry={() => void reload()} />}
        {!items.data && items.loading && <Loading />}
        {items.data?.length === 0 && (
          <Empty title="Tudo sincronizado">
            Suas marcações, solicitações e assinaturas já estão no servidor.
          </Empty>
        )}
        {!!items.data?.length && <ItemsTable items={items.data} timezone={timezone} />}
      </Card>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="tabular text-xl font-semibold text-navy">{children}</dd>
    </div>
  );
}

function ItemsTable({ items, timezone }: { items: SyncItem[]; timezone: string }) {
  return (
    <table className="w-full text-left text-[13px]">
      <thead className="bg-lilac text-xs text-lilac-ink">
        <tr>
          <th className="rounded-l-control py-2.5 pr-3 pl-4 font-semibold">Item</th>
          <th className="py-2 pr-3 font-semibold">Situação</th>
          <th className="py-2.5 pr-8 text-right font-semibold">Tentativas</th>
          <th className="rounded-r-control py-2.5 font-semibold">Motivo</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {items.map((item) => (
          <tr key={item.id} className="align-top">
            <td className="py-3 pr-3 pl-4">
              <span className="block font-semibold text-navy">{item.description}</span>
              <span className="text-xs text-muted">{SYNC_KIND_LABELS[item.kind]}</span>
            </td>
            <td className="py-2.5 pr-3">
              <Badge tone={SYNC_LABELS[item.status].tone}>{SYNC_LABELS[item.status].text}</Badge>
            </td>
            <td className="tabular py-2.5 pr-8 text-right">{item.attempts}</td>
            <td className="py-2.5 break-words">
              {item.lastError ?? <span className="text-muted">-</span>}
              {item.status === 'retry' && item.nextAttemptAt && (
                <span className="block text-xs text-muted">
                  Próxima tentativa em {formatInstant(item.nextAttemptAt, timezone)}
                </span>
              )}
              {(item.status === 'conflict' || item.status === 'rejected') && (
                <span className="block text-xs text-muted">
                  O registro original continua guardado neste computador. Fale com o RH para
                  resolver.
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
