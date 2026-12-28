import { useCallback, useEffect, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorBoundary } from '@/app/error-boundary';
import { useQuery } from '@/hooks/use-query';
import type { Result } from '@/lib/api';
import { TimeCard } from './time-card';

const mark = (state: 'true' | 'error') => {
  document.body.dataset.ready = state;
};

export function PrintPage() {
  const { reference = '' } = useParams();
  const load = useCallback(() => window.meuPonto.reports.get({ reference }), [reference]);
  return <Printed load={load}>{(detail) => <TimeCard detail={detail} />}</Printed>;
}

/** Cartão de outra pessoa, salvo pelo gestor ou pelo RH. */
export function ManagedPrintPage() {
  const { scope, userId = '', reference = '' } = useParams();
  const load = useCallback(
    () =>
      window.meuPonto.management.card({ scope: scope === 'hr' ? 'hr' : 'team', userId, reference }),
    [scope, userId, reference],
  );
  return <Printed load={load}>{(detail) => <TimeCard detail={detail} />}</Printed>;
}

/** Só o documento. O processo principal espera data-ready antes de gerar o PDF. */
export function Printed<T>(props: {
  load: () => Promise<Result<T>>;
  children: (data: T) => ReactNode;
}) {
  const { load, children } = props;
  const { data, error } = useQuery(load);

  useEffect(() => {
    if (error) mark('error');
    // Sem requestAnimationFrame: ele não dispara em janela oculta.
    else if (data) void document.fonts.ready.then(() => mark('true'));
  }, [data, error]);

  return (
    <ErrorBoundary onError={() => mark('error')}>
      <div className="bg-white">
        {data && children(data)}
        {error && <p role="alert">{error.message}</p>}
      </div>
    </ErrorBoundary>
  );
}
