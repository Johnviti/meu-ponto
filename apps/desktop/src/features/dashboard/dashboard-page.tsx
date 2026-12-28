import { LoadError, Loading } from '@/components/ui/states';
import { PunchCard } from '@/features/time-clock/punch-card';
import { TodayCard } from '@/features/time-clock/today-card';
import { useDashboard } from '@/hooks/use-dashboard';
import { BankCard } from './bank-card';
import { HoursChart } from './hours-chart';
import { OccurrencesCard } from './occurrences-card';
import { PeriodCalendar } from './period-calendar';
import { Shortcuts } from './shortcuts';

export function DashboardPage() {
  const { data, error, reload } = useDashboard();
  if (!data) return error ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />;
  const { report } = data.period;
  return (
    <>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      <PunchCard dashboard={data} />
      <Shortcuts dashboard={data} />
      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(290px,1fr)] gap-4">
        <HoursChart dashboard={data} />
        <TodayCard dashboard={data} />
      </div>
      <div className="grid grid-cols-3 gap-4">
        <BankCard dashboard={data} />
        <OccurrencesCard report={report} />
        <PeriodCalendar report={report} />
      </div>
    </>
  );
}
