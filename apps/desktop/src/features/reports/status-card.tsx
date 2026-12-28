import { addDays, type ReportSignature, type SyncStatus } from '@meuponto/shared';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Seal } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { useQuery } from '@/hooks/use-query';
import type { ReportDetail } from '@/lib/api';
import { formatDate, timeOf } from '@/lib/dates';
import { formatHours } from '@/lib/format';
import { REPORT_STATUS_LABELS } from '@/lib/labels';

export function StatusCard({ detail, justSigned }: { detail: ReportDetail; justSigned: boolean }) {
  const { status, signature, signatureSyncStatus, warnings, report } = detail;
  return (
    <Card>
      <CardTitle aside={<Seal label={REPORT_STATUS_LABELS[status]} />}>Situação</CardTitle>
      <div className="space-y-3 text-[13px]">
        <p className="flex justify-between gap-3">
          <span className="text-muted">Saldo final do banco</span>
          <strong className="tabular text-navy">{formatHours(report.bank.finalMinutes)}</strong>
        </p>

        {status === 'open' && (
          <p>
            Período em curso. O cartão poderá ser assinado a partir de{' '}
            <strong>{formatDate(addDays(report.period.end, 1))}</strong>.
          </p>
        )}
        {status === 'awaiting_signature' && (
          <p>Confira o documento e assine com a sua senha para concluir este mês.</p>
        )}
        {status === 'outdated' && signature && (
          <Alert tone="danger">
            <strong>A assinatura anterior não vale mais.</strong> O cartão mudou depois de{' '}
            {signedAt(signature)}. Confira a versão atual e assine de novo. A assinatura antiga
            continua guardada.
          </Alert>
        )}

        {status === 'signed' && signature && (
          <div role={justSigned ? 'status' : undefined} className="space-y-3">
            {justSigned && <Alert tone="success">Cartão assinado. Obrigado por conferir!</Alert>}
            <dl className="space-y-2">
              <div>
                <dt className="text-muted">Assinado em</dt>
                <dd className="tabular font-semibold">{signedAt(signature)}</dd>
              </div>
              <div>
                <dt className="text-muted">Código de verificação</dt>
                <dd className="text-[11.5px] font-semibold tracking-tight break-all select-all">
                  {signature.id.toUpperCase()}
                </dd>
              </div>
            </dl>
            {signatureSyncStatus && (
              <Confirmation status={signatureSyncStatus} signatureId={signature.id} />
            )}
          </div>
        )}

        {warnings.length > 0 && (
          <Alert tone="warning">
            <strong>{status === 'signed' ? 'Avisos' : 'Antes de assinar, veja'}</strong>
            <ul className="ml-4 list-disc">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
            <Link
              to={`/historico?ref=${report.period.reference}`}
              className="font-semibold underline"
            >
              Abrir no Histórico
            </Link>
          </Alert>
        )}
      </div>
    </Card>
  );
}

const signedAt = (s: ReportSignature) =>
  `${formatDate(s.localDatetime)} ${timeOf(s.localDatetime)}`;

function Confirmation({ status, signatureId }: { status: SyncStatus; signatureId: string }) {
  if (status === 'synced')
    return <Alert tone="success">Assinatura confirmada pelo servidor.</Alert>;
  if (status === 'conflict' || status === 'rejected')
    return <Problem rejected={status === 'rejected'} signatureId={signatureId} />;
  return (
    <Alert tone="warning">
      Assinatura salva neste computador. A confirmação do servidor chega quando ela for enviada.
    </Alert>
  );
}

const loadItems = () => window.meuPonto.sync.listItems();

function Problem({ rejected, signatureId }: { rejected: boolean; signatureId: string }) {
  // O motivo do servidor só existe na fila de sincronização.
  const { data } = useQuery(loadItems);
  const reason = data?.find((item) => item.id === signatureId)?.lastError;
  return (
    <Alert tone="danger">
      <strong>
        {rejected
          ? 'O servidor recusou esta assinatura.'
          : 'O servidor encontrou diferença neste cartão.'}
      </strong>{' '}
      {!rejected &&
        'Os dados que ele tem não são iguais aos que você assinou. Isso acontece, por exemplo, quando há marcação feita em outro computador ou ajuste recente. '}
      Sua assinatura está guardada. Sincronize e abra o cartão novamente; se continuar assim, fale
      com o RH.
      {reason && <span className="mt-1 block">Motivo informado: {reason}</span>}
      <Link to="/sincronizacao" className="mt-1 block font-semibold underline">
        Ver sincronização
      </Link>
    </Alert>
  );
}
