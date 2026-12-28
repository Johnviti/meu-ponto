import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Tone } from '@/lib/labels';

const STYLES: Record<Tone, { box: string; icon: typeof Info }> = {
  neutral: { box: 'bg-white text-ink', icon: Info },
  primary: { box: 'bg-primary-tint text-brand', icon: Info },
  success: { box: 'bg-success-tint text-success-ink', icon: CircleCheck },
  warning: { box: 'bg-warning-tint text-warning-ink', icon: TriangleAlert },
  danger: { box: 'bg-danger-tint text-danger-ink', icon: CircleAlert },
};

interface AlertProps {
  tone: Tone;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Anuncia para leitores de tela quando aparece. */
  live?: boolean;
}

export function Alert({ tone, children, action, className, live }: AlertProps) {
  const { box, icon: Icon } = STYLES[tone];
  return (
    <div
      role={live ? (tone === 'danger' ? 'alert' : 'status') : undefined}
      className={cn('flex items-center gap-3 rounded-[14px] px-4 py-3 text-[13px]', box, className)}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 break-words">{children}</div>
      </div>
      {action}
    </div>
  );
}
