import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section className={cn('rounded-card bg-white p-5 shadow-card', className)} {...props} />;
}

export function CardTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex min-h-7 items-center justify-between gap-3">
      <h2 className="text-base font-semibold text-navy">{children}</h2>
      {aside}
    </div>
  );
}
