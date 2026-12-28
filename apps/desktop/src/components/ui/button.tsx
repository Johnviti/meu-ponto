import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-control font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60',
  {
    variants: {
      variant: {
        primary: 'bg-navy text-white not-disabled:hover:bg-navy-soft',
        outline: 'border border-[#d3d7e6] bg-white text-navy enabled:hover:bg-canvas',
        soft: 'bg-lilac text-lilac-ink enabled:hover:bg-[#dedafa]',
        ghost: 'text-muted enabled:hover:bg-canvas enabled:hover:text-navy',
        danger: 'bg-danger-ink text-white enabled:hover:bg-[#9c1f24]',
        success: 'bg-success-tint text-success-ink enabled:hover:bg-[#d0efe3]',
        warning: 'bg-warning-tint text-warning-ink enabled:hover:bg-[#fae8bd]',
        onDanger: 'bg-white/15 text-white hover:bg-white/25',
        dangerOutline: 'bg-danger-tint text-danger-ink enabled:hover:bg-[#fadadb]',
      },
      size: { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm', lg: 'h-12 px-6 text-[15px]' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { loading?: boolean };

export function Button({
  className,
  variant,
  size,
  loading,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
