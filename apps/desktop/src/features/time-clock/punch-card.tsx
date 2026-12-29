import { useState } from 'react';
import { CircleCheck, Sparkles } from 'lucide-react';
import {
  ACTION_LABELS,
  EVENT_LABELS,
  isBreakPending,
  minutesFromWorkDate,
  STATE_LABELS,
  timeToMinutes,
  toLocal,
  type EventType,
  type JourneyState,
} from '@meuponto/shared';
import { DeskIllustration } from '@/components/desk-illustration';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAction } from '@/hooks/use-action';
import { useDashboard } from '@/hooks/use-dashboard';
import { useNow } from '@/hooks/use-now';
import { useSession } from '@/hooks/use-session';
import type { Dashboard } from '@/lib/api';
import { timeOf } from '@/lib/dates';
import { effectiveByType, EXPECTED_KEYS, lastPunchTime, liveWorkedMinutes } from '@/lib/day';
import { formatHours } from '@/lib/format';
import { exceptionLabel, punchConfirmation, type Tone } from '@/lib/labels';

const STATE_TONES: Record<JourneyState, Tone> = {
  not_started: 'neutral',
  working: 'success',
  on_break: 'warning',
  closed: 'primary',
};

export function PunchCard({ dashboard }: { dashboard: Dashboard }) {
  const { user } = useSession().session;
  const { setData, reload } = useDashboard();
  const { busy, error, run, clearError } = useAction();
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [main, secondary] = dashboard.actions;
  const { today, timezone } = dashboard;

  const punch = async (eventType: EventType) => {
    setConfirmation(null);
    const result = await run(() => window.meuPonto.clock.punch({ eventType }));
    if (result.ok) {
      const time =
        lastPunchTime(result.data, eventType) ??
        timeOf(toLocal(new Date(), timezone).localDatetime);
      setData(result.data);
      setConfirmation(punchConfirmation(eventType, time));
      setConfirming(false);
    } else if (result.error.code === 'INVALID_ACTION') {
      // A tela estava desatualizada (ex.: a jornada de ontem expirou).
      setConfirming(false);
      void reload();
    }
  };

  const request = (eventType: EventType) => {
    clearError();
    if (eventType === 'clock_out') setConfirming(true);
    else void punch(eventType);
  };

  const noBreak = isBreakPending(dashboard.actions, dashboard.expected);
  const closeDialog = () => {
    setConfirming(false);
    clearError();
  };

  return (
    <section
      aria-label="Marcação de ponto"
      data-tour="punch"
      className="relative overflow-hidden rounded-card bg-linear-to-r from-lilac to-[#e6e8fd] p-6"
    >
      <DeskIllustration
        username={user.username}
        className="absolute right-4 bottom-0 h-[152px] w-auto min-[1160px]:h-[218px]"
      />
      <div className="relative max-w-[66%] min-[1160px]:max-w-[62%]">
        <p className="flex items-center gap-2 text-xs font-bold tracking-wide text-lilac-ink uppercase">
          <Sparkles className="size-4" aria-hidden /> Jornada de hoje
          <Badge tone={STATE_TONES[dashboard.journeyState]} className="tracking-normal normal-case">
            {STATE_LABELS[dashboard.journeyState]}
          </Badge>
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Clock timezone={timezone} />
          {dashboard.actions.length > 0 && <Next dashboard={dashboard} />}
        </div>
        {today.exception && (
          <p className="mt-1 text-[13px] font-semibold text-holiday-ink">
            {exceptionLabel(today.exception)}
          </p>
        )}
        <Progress dashboard={dashboard} />
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {main ? (
            <Button size="lg" loading={busy} onClick={() => request(main)}>
              {busy ? 'Registrando...' : ACTION_LABELS[main]}
            </Button>
          ) : (
            <p className="flex h-12 items-center gap-2 font-semibold text-success-ink">
              <CircleCheck className="size-5 shrink-0" aria-hidden />
              Expediente encerrado com {formatHours(today.workedMinutes)} trabalhadas.
            </p>
          )}
          {secondary && (
            <Button
              variant={noBreak ? 'ghost' : 'outline'}
              size={noBreak ? 'md' : 'lg'}
              className={noBreak ? undefined : 'border-transparent'}
              disabled={busy}
              onClick={() => request(secondary)}
            >
              {noBreak ? 'Encerrar sem almoço' : ACTION_LABELS[secondary]}
            </Button>
          )}
        </div>
        {noBreak && <LateBreak dashboard={dashboard} />}
        <div aria-live="polite" className="mt-3 empty:hidden">
          {confirmation && <Alert tone="success">{confirmation}</Alert>}
        </div>
        {error && !confirming && (
          <Alert tone="danger" live className="mt-3">
            {error.message}
          </Alert>
        )}
      </div>

      {confirming && noBreak && (
        <ConfirmDialog
          title="Encerrar sem almoço?"
          confirmLabel="Iniciar almoço agora"
          busy={busy}
          error={error}
          onClose={closeDialog}
          onConfirm={() => void punch('break_start')}
        >
          <Alert tone="warning">
            Você ainda não registrou o almoço. Se vai almoçar, inicie agora: ele conta a partir da
            marcação.
          </Alert>
          <p>
            Se encerrar, a saída será registrada com o horário de agora e não haverá outra marcação
            hoje. Se já almoçou, solicite depois a inclusão das marcações no Histórico.
          </p>
          <Button variant="outline" disabled={busy} onClick={() => void punch('clock_out')}>
            Encerrar sem almoço
          </Button>
        </ConfirmDialog>
      )}
      {confirming && !noBreak && (
        <ConfirmDialog
          title="Encerrar expediente?"
          confirmLabel="Encerrar expediente"
          busy={busy}
          error={error}
          onClose={closeDialog}
          onConfirm={() => void punch('clock_out')}
        >
          <p>A saída será registrada com o horário de agora e não haverá outra marcação hoje.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function Clock({ timezone }: { timezone: string }) {
  const { localDatetime } = toLocal(useNow(), timezone);
  return (
    <p
      role="timer"
      className="tabular -ml-1 text-[56px] leading-none font-bold tracking-tight text-navy"
    >
      {timeOf(localDatetime)}
      <span className="text-[#6a62b5]">{localDatetime.slice(16)}</span>
    </p>
  );
}

/** Só aparece depois do horário previsto; o almoço vale a partir da marcação, não da previsão. */
function LateBreak({ dashboard }: { dashboard: Dashboard }) {
  const { expected, timezone, workDate } = dashboard;
  const now = minutesFromWorkDate(workDate, toLocal(useNow(), timezone).localDatetime);
  if (!expected.breakStart || now <= timeToMinutes(expected.breakStart)) return null;
  return (
    <p className="mt-2 text-[13px] text-muted">O almoço começa a contar quando você marcar.</p>
  );
}

function Next({ dashboard }: { dashboard: Dashboard }) {
  // A primeira ação é a próxima esperada, mesmo com o horário previsto já passado.
  const type = dashboard.actions[0]!;
  return (
    <p className="flex items-center gap-3 rounded-[14px] bg-white px-4 py-2.5 shadow-card">
      <span className="text-xs text-muted">Próxima</span>
      <strong className="tabular text-lg leading-6 text-navy">
        {dashboard.expected[EXPECTED_KEYS[type]] ?? '--:--'}
      </strong>
      <span className="text-xs text-muted">{EVENT_LABELS[type]}</span>
    </p>
  );
}

function Progress({ dashboard }: { dashboard: Dashboard }) {
  const worked = liveWorkedMinutes(dashboard, useNow());
  const { expectedMinutes } = dashboard.today;
  const percent = expectedMinutes ? Math.round((worked / expectedMinutes) * 100) : 0;
  const [leaving] = effectiveByType(dashboard.today).clock_out;
  return (
    <div className="mt-4 max-w-xl">
      <div className="flex items-center gap-3">
        <div aria-hidden className="h-2 flex-1 rounded-full bg-white">
          <div
            className="h-full rounded-full bg-chart-3"
            style={{ width: `${Math.min(100, percent)}%` }}
          />
        </div>
        {expectedMinutes > 0 && (
          <span className="tabular text-[13px] font-bold text-navy">{percent}%</span>
        )}
      </div>
      <p className="tabular mt-2 text-[13px] text-muted">
        <strong className="text-navy">{formatHours(worked)}</strong> trabalhadas
        {expectedMinutes > 0 && ` de ${formatHours(expectedMinutes)}`}
        {!leaving && dashboard.expected.end && (
          <>
            {' '}
            · saída prevista às <strong className="text-navy">{dashboard.expected.end}</strong>
          </>
        )}
      </p>
    </div>
  );
}
