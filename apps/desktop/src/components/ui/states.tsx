import type { ReactNode } from 'react';
import { Inbox, LoaderCircle } from 'lucide-react';
import type { AppError } from '@/lib/api';
import { Alert } from './alert';
import { Button } from './button';
import { SlowHint } from './slow-hint';

export function Loading({ label = 'Carregando...' }: { label?: string }) {
  return (
    <div className="space-y-3 py-16">
      <div role="status" className="flex items-center justify-center gap-2 text-muted">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
        {label}
      </div>
      <SlowHint />
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
      <Inbox className="mb-2 size-12 rounded-2xl bg-lilac p-3 text-lilac-ink" aria-hidden />
      <p className="font-semibold text-navy">{title}</p>
      {children && <div className="max-w-md text-[13px] text-muted">{children}</div>}
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: AppError; onRetry: () => void }) {
  return (
    <Alert
      tone="danger"
      live
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          Tentar de novo
        </Button>
      }
    >
      {error.message || 'Não foi possível carregar os dados.'}
    </Alert>
  );
}
