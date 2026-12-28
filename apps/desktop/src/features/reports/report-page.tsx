import { useCallback, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { LoadError, Loading } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import type { ReportDetail } from '@/lib/api';
import { formatReference } from '@/lib/dates';
import { SignForm } from './sign-form';
import { StatusCard } from './status-card';
import { TimeCard } from './time-card';

export function ReportPage() {
  const { reference = '' } = useParams();
  // A chave descarta avisos e conferência ao trocar de cartão.
  return <Report key={reference} reference={reference} />;
}

const needsSignature = (detail: ReportDetail) =>
  detail.status === 'awaiting_signature' || detail.status === 'outdated';

function Report({ reference }: { reference: string }) {
  const load = useCallback(() => window.meuPonto.reports.get({ reference }), [reference]);
  const { data, error, reload, setData } = useQuery(load);
  const [changed, setChanged] = useState(false);
  const [justSigned, setJustSigned] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const signArea = useRef<HTMLDivElement>(null);

  // O cartão pode mudar enquanto está aberto (ex.: um ajuste aprovado chegou do servidor).
  const [seenHash, setSeenHash] = useState<string | null>(null);
  if (data && data.hash !== seenHash) {
    setSeenHash(data.hash);
    if (seenHash !== null) setChanged(true);
  }

  return (
    <>
      <div ref={top} className="flex scroll-mt-5 items-center justify-between gap-3">
        <Link to="/cartoes" className="flex items-center gap-1.5 font-semibold text-brand">
          <ArrowLeft className="size-4" aria-hidden /> Todos os cartões
        </Link>
        {data && <ExportPdf reference={reference} />}
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading label="Montando o cartão..." />}
      {data && (
        <div className="grid items-start gap-4 min-[1320px]:grid-cols-[minmax(0,1fr)_310px] min-[1320px]:grid-rows-[auto_1fr]">
          <div data-tour="report-status" className="space-y-3 min-[1320px]:col-start-2">
            {changed && needsSignature(data) && (
              <div aria-hidden className="min-[1320px]:hidden">
                <ChangedNotice />
              </div>
            )}
            <StatusCard detail={data} justSigned={justSigned} />
            {needsSignature(data) && (
              <Button
                variant="outline"
                className="w-full min-[1320px]:hidden"
                onClick={() => {
                  signArea.current?.scrollIntoView({ block: 'center' });
                  signArea.current?.querySelector('input')?.focus({ preventScroll: true });
                }}
              >
                Ir para a assinatura
              </Button>
            )}
          </div>
          <div className="paper w-full min-[1320px]:col-start-1 min-[1320px]:row-span-2 min-[1320px]:row-start-1">
            <TimeCard detail={data} />
          </div>
          {needsSignature(data) && (
            <div
              ref={signArea}
              data-tour="report-sign"
              className="sticky top-5 space-y-3 min-[1320px]:col-start-2"
            >
              <div role="alert" className="empty:hidden">
                {changed && <ChangedNotice />}
              </div>
              {/* Conteúdo novo exige nova conferência: a chave desmarca a caixa e limpa a senha. */}
              <SignForm
                key={data.hash}
                detail={data}
                onSigned={(signed) => {
                  setData(signed);
                  setChanged(false);
                  setJustSigned(true);
                }}
                onChanged={async () => {
                  setChanged(true);
                  await reload();
                  // A conferência recomeça do início do documento.
                  top.current?.scrollIntoView();
                }}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

function ChangedNotice() {
  return (
    <Alert tone="warning">
      <strong>O cartão mudou desde que você o abriu.</strong> Esta é a versão atual: confira de novo
      antes de assinar.
    </Alert>
  );
}

function ExportPdf({ reference }: { reference: string }) {
  const { busy, run } = useAction();
  const toast = useToast();
  const save = async () => {
    const result = await run(() => window.meuPonto.reports.exportPdf({ reference }));
    if (result.ok) toast.success(`PDF salvo em ${result.data.path}`);
    else if (result.error.code !== 'CANCELLED') toast.error(result.error.message);
  };
  return (
    <Button
      variant="outline"
      loading={busy}
      aria-label={`Salvar PDF do cartão de ${formatReference(reference)}`}
      onClick={() => void save()}
    >
      {!busy && <Download className="size-4" aria-hidden />} Salvar PDF
    </Button>
  );
}
