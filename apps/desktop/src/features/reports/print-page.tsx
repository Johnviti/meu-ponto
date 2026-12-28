import { useCallback, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorBoundary } from '@/app/error-boundary';
import { useQuery } from '@/hooks/use-query';
import type { Result } from '@/lib/api';
import { TimeCard, type TimeCardContent } from './time-card';

const mark = (state: 'true' | 'error') => {
  document.body.dataset.ready = state;
};

export function PrintPage() {
  const { reference = '' } = useParams();
  const load = useCallback(() => window.meuPonto.reports.get({ reference }), [reference]);
  return <PrintedCard load={load} />;
}

/** Cartão de outra pessoa, salvo pelo gestor ou pelo RH. */
export function ManagedPrintPage() {
  const { scope, userId = '', reference = '' } = useParams();
  const load = useCallback(
    () =>
      window.meuPonto.management.card({ scope: scope === 'hr' ? 'hr' : 'team', userId, reference }),
    [scope, userId, reference],
  );
  return <PrintedCard load={load} />;
}

/** Só o documento. O processo principal espera data-ready antes de gerar o PDF. */
function PrintedCard({ load }: { load: () => Promise<Result<TimeCardContent>> }) {
  const { data, error } = useQuery(load);

  useEffect(() => {
    if (error) mark('error');
    // Sem requestAnimationFrame: ele não dispara em janela oculta.
    else if (data) void document.fonts.ready.then(() => mark('true'));
  }, [data, error]);

  return (
    <ErrorBoundary onError={() => mark('error')}>
      <div className="bg-white">
        {data && <TimeCard detail={data} />}
        {error && <p role="alert">{error.message}</p>}
      </div>
    </ErrorBoundary>
  );
}
