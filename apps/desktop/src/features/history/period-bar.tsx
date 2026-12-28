import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, FileText } from 'lucide-react';
import type { MonthlyReport } from '@meuponto/shared';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { cn } from '@/lib/cn';
import { formatPeriod, formatReference } from '@/lib/dates';
import { formatHours } from '@/lib/format';

interface PeriodBarProps {
  reference: string;
  report: MonthlyReport | null;
  /** null quando não há período anterior ou seguinte. */
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
}

export function PeriodBar({ reference, report, onPrevious, onNext }: PeriodBarProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const { busy, run } = useAction();

  const exportCsv = async () => {
    const result = await run(() => window.meuPonto.history.exportCsv({ reference }));
    if (result.ok) toast.success(`CSV salvo em ${result.data.path}`);
    else if (result.error.code !== 'CANCELLED') toast.error(result.error.message);
  };

  return (
    <section
      aria-label="Período"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-card bg-white px-5 py-4 shadow-card"
    >
      <div className="min-w-0">
        <p className="text-xs text-muted">Banco de horas</p>
        <p
          className={cn(
            'tabular text-2xl leading-8 font-bold',
            report && report.bank.finalMinutes < 0 ? 'text-danger-ink' : 'text-navy',
          )}
        >
          {report ? formatHours(report.bank.finalMinutes) : '...'}
        </p>
      </div>
      <div className="flex items-center gap-1">
        <Arrow label="Período anterior" icon={ChevronLeft} onClick={onPrevious} />
        <div className="w-52 text-center" aria-live="polite">
          <p className="tabular text-sm font-semibold text-navy">
            {report ? formatPeriod(report.period) : '...'}
          </p>
          <p className="text-xs text-muted">Referência {formatReference(reference)}</p>
        </div>
        <Arrow label="Próximo período" icon={ChevronRight} onClick={onNext} />
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" loading={busy} onClick={() => void exportCsv()}>
          {!busy && <Download className="size-4" aria-hidden />} Exportar CSV
        </Button>
        <Button variant="outline" size="sm" onClick={() => void navigate(`/cartoes/${reference}`)}>
          <FileText className="size-4" aria-hidden /> Abrir cartão
        </Button>
      </div>
    </section>
  );
}

function Arrow(props: { label: string; icon: typeof ChevronLeft; onClick: (() => void) | null }) {
  const { label, icon: Icon, onClick } = props;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="px-1.5"
      aria-label={label}
      title={label}
      disabled={!onClick}
      onClick={() => onClick?.()}
    >
      <Icon className="size-5" aria-hidden />
    </Button>
  );
}
