import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Swatch({ className }: { className: string }) {
  return <span aria-hidden className={cn('size-2.5 shrink-0 rounded-[3px]', className)} />;
}

export function LegendItem({ color, children }: { color: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-1.5 text-xs text-muted">
      <Swatch className={color} />
      {children}
    </li>
  );
}
