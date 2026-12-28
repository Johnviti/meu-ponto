import { Link } from 'react-router-dom';
import { Badge, Seal } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, LoadError, Loading } from '@/components/ui/states';
import { useTimezone } from '@/hooks/use-dashboard';
import { useQuery } from '@/hooks/use-query';
import type { ReportListItem } from '@/lib/api';
import { formatInstant, formatPeriod, formatReference } from '@/lib/dates';
import { formatHours } from '@/lib/format';
import { REPORT_STATUS_LABELS, SYNC_LABELS } from '@/lib/labels';

const load = () => window.meuPonto.reports.list();

export function ReportsPage() {
  const { data, error, reload } = useQuery(load);
  const timezone = useTimezone();
  return (
    <>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!data && !error && <Loading />}
      {data?.length === 0 && (
        <Card>
          <Empty title="Nenhum cartão ainda">
            O primeiro cartão aparece quando houver um período com marcações.
          </Empty>
        </Card>
      )}
      {!!data?.length && (
        <Card className="p-3">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-lilac text-xs text-lilac-ink">
              <tr>
                <th className="rounded-l-control py-2.5 pr-4 pl-4 font-semibold">Referência</th>
                <th className="py-3 font-semibold">Período</th>
                <th className="py-3 text-right font-semibold">Banco de Horas</th>
                <th className="py-3 pl-6 font-semibold">Situação</th>
                <th className="py-3 font-semibold">Assinatura</th>
                <th className="rounded-r-control py-2.5 pr-4">
                  <span className="sr-only">Abrir</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((item) => (
                <Row key={item.period.reference} item={item} timezone={timezone} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function Row({ item, timezone }: { item: ReportListItem; timezone: string }) {
  const { period, status, signedAt, signatureSyncStatus } = item;
  const toSign = status === 'awaiting_signature' || status === 'outdated';
  return (
    <tr>
      <td className="tabular py-4 pr-4 pl-4 text-[15px] font-semibold text-navy">
        {formatReference(period.reference)}
      </td>
      <td className="tabular py-3 pr-3">{formatPeriod(period)}</td>
      <td className="tabular py-3 text-right font-semibold text-navy">
        {formatHours(item.bankFinalMinutes)}
      </td>
      <td className="py-3 pr-3 pl-6">
        <Seal label={REPORT_STATUS_LABELS[status]} />
      </td>
      <td className="py-3 pr-2">
        {signedAt ? (
          <span className="flex flex-col items-start gap-1">
            <span className="tabular whitespace-nowrap">{formatInstant(signedAt, timezone)}</span>
            {signatureSyncStatus && status === 'signed' && (
              <Badge tone={SYNC_LABELS[signatureSyncStatus].tone}>
                {SYNC_LABELS[signatureSyncStatus].text}
              </Badge>
            )}
            {status === 'outdated' && <span className="text-xs text-danger-ink">Sem validade</span>}
          </span>
        ) : (
          <span className="text-muted">-</span>
        )}
      </td>
      <td className="py-4 pr-4 text-right">
        <Link
          to={`/cartoes/${period.reference}`}
          data-tour={toSign ? 'card-sign' : 'card-open'}
          aria-label={`${toSign ? 'Conferir e assinar' : 'Abrir'} cartão de ${formatReference(period.reference)}`}
          className={buttonVariants({ size: 'sm', variant: toSign ? 'primary' : 'outline' })}
        >
          {toSign ? 'Conferir e assinar' : 'Abrir'}
        </Link>
      </td>
    </tr>
  );
}
