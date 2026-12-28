import { diffDays } from '@meuponto/shared';
import { Card, CardTitle } from '@/components/ui/card';
import type { Dashboard } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/dates';
import { overtimeOf } from '@/lib/day';
import { formatHours, plural } from '@/lib/format';
import { Swatch } from './legend';

export function BankCard({ dashboard }: { dashboard: Dashboard }) {
  const { bank, period, days, totals } = dashboard.period.report;
  const daysLeft = diffDays(dashboard.workDate, period.end);
  const debit = -bank.debitMinutes;
  const overtime = days.reduce((sum, day) => sum + overtimeOf(day), 0);
  const moved = bank.creditMinutes + debit > 0;
  return (
    <Card data-tour="bank" className="flex flex-col">
      <CardTitle>Banco de horas</CardTitle>
      <p
        className={cn(
          'tabular text-[40px] leading-none font-bold tracking-tight',
          bank.finalMinutes < 0 ? 'text-danger-ink' : 'text-navy',
        )}
      >
        {formatHours(bank.finalMinutes)}
      </p>
      <p className="mt-1.5 text-[13px] text-muted">
        Começou o período com {formatHours(bank.initialMinutes)}
      </p>
      <div aria-hidden className="my-5 flex h-9 gap-1">
        {moved ? (
          <>
            {bank.creditMinutes > 0 && (
              <span
                className="rounded-[10px] bg-chart-1"
                style={{ flexGrow: bank.creditMinutes }}
              />
            )}
            {debit > 0 && <span className="hatch rounded-[10px]" style={{ flexGrow: debit }} />}
          </>
        ) : (
          <span className="flex-1 rounded-[10px] bg-chart-track" />
        )}
      </div>
      <dl className="space-y-2 text-[13px]">
        <Line color="bg-chart-1" label="Créditos no período" minutes={bank.creditMinutes} />
        <Line color="hatch" label="Débitos no período" minutes={bank.debitMinutes} />
      </dl>
      <dl className="mt-3 space-y-2 border-t border-line pt-3 text-[13px]">
        <div className="flex justify-between">
          <dt className="text-muted">Horas extras</dt>
          <dd className="tabular font-semibold text-navy">{formatHours(overtime)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Marcações ajustadas</dt>
          <dd className="tabular font-semibold text-navy">{totals.adjustedEntries}</dd>
        </div>
      </dl>
      <p className="mt-auto pt-4 text-xs text-muted">
        Fecha em <strong className="text-navy">{formatDate(period.end)}</strong>
        {daysLeft > 0 ? `, em ${plural(daysLeft, 'dia', 'dias')}` : ', hoje'}
      </p>
    </Card>
  );
}

function Line({ color, label, minutes }: { color: string; label: string; minutes: number }) {
  return (
    <div className="flex items-center gap-2">
      <Swatch className={color} />
      <dt className="flex-1 text-muted">{label}</dt>
      <dd className="tabular font-semibold text-navy">{formatHours(minutes)}</dd>
    </div>
  );
}
