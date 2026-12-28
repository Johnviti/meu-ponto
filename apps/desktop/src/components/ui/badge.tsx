import type { ReactNode } from 'react';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/cn';
import type { Label, Tone } from '@/lib/labels';

const badge = cva(
  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-canvas text-muted',
        primary: 'bg-primary-tint text-brand',
        success: 'bg-success-tint text-success-ink',
        warning: 'bg-warning-tint text-warning-ink',
        danger: 'bg-danger-tint text-danger-ink',
      } satisfies Record<Tone, string>,
    },
  },
);

export function Badge({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: ReactNode;
  className?: string;
}) {
  return <span className={cn(badge({ tone }), className)}>{children}</span>;
}

const DOT_TONES: Record<Tone, string> = {
  neutral: 'bg-control',
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
};

/** Selo com ponto colorido, para a situação de um cartão. */
export function Seal({ label }: { label: Label }) {
  return (
    <Badge tone={label.tone} className="gap-1.5 px-2.5 py-1 text-xs">
      <span aria-hidden className={cn('size-1.5 rounded-full', DOT_TONES[label.tone])} />
      {label.text}
    </Badge>
  );
}
