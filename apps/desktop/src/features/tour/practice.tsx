import { useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { ACTION_LABELS, EVENT_LABELS, EVENT_TYPES } from '@meuponto/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

const TIMES = ['08:00', '12:00', '13:00', '17:00'];

/** Uma jornada de mentira: não chama o aplicativo. */
export function Practice() {
  const [done, setDone] = useState(0);
  const next = EVENT_TYPES[done];
  return (
    <div className="mt-3 rounded-[14px] bg-lilac-soft p-3">
      <p className="text-[11px] font-bold tracking-wide text-lilac-ink uppercase">
        Treino · nada é registrado
      </p>
      <ol className="mt-2 grid grid-cols-4 gap-1 text-center" aria-live="polite">
        {EVENT_TYPES.map((type, i) => (
          <li key={type}>
            <span
              className={cn(
                'tabular block text-sm font-bold',
                i < done ? 'text-success-ink' : 'text-control',
              )}
            >
              {i < done ? TIMES[i] : '--:--'}
            </span>
            <span className="block text-[10.5px] leading-tight text-muted">
              {EVENT_LABELS[type]}
            </span>
          </li>
        ))}
      </ol>
      {next ? (
        <Button size="sm" className="mt-3 w-full" onClick={() => setDone(done + 1)}>
          {ACTION_LABELS[next]}
        </Button>
      ) : (
        <p className="mt-3 flex h-8 items-center justify-center gap-1.5 text-[13px] font-semibold text-success-ink">
          <CircleCheck className="size-4" aria-hidden /> Isso! É assim todos os dias.
        </p>
      )}
    </div>
  );
}
