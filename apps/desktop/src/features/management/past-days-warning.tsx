import { Alert } from '@/components/ui/alert';

/** Mudar o que já passou recalcula o cartão, inclusive o que já foi assinado. */
export function PastDaysWarning({ from, today }: { from: string; today: string }) {
  if (!from || from >= today) return null;
  return (
    <Alert tone="warning">
      Inclui dias que já passaram: eles serão recalculados, e cartões assinados que mudarem pedirão
      nova assinatura.
    </Alert>
  );
}
