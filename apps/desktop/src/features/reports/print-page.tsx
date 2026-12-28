import { useCallback, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorBoundary } from '@/app/error-boundary';
import { useQuery } from '@/hooks/use-query';
import { TimeCard } from './time-card';

const mark = (state: 'true' | 'error') => {
  document.body.dataset.ready = state;
};

/** Só o documento. O processo principal espera data-ready antes de gerar o PDF. */
export function PrintPage() {
  const { reference = '' } = useParams();
  const load = useCallback(() => window.meuPonto.reports.get({ reference }), [reference]);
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
