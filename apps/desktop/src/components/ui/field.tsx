import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export const controlClass =
  'h-10 w-full rounded-control border border-control bg-white px-3 text-sm text-ink placeholder:text-muted focus-visible:border-primary focus-visible:outline-1 focus-visible:outline-offset-0 disabled:bg-canvas aria-invalid:border-danger-ink';

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  /** Recebe os atributos que ligam o controle ao rótulo, à dica e ao erro. */
  children: (props: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': boolean | undefined;
  }) => ReactNode;
}

export function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-[13px] font-semibold text-ink">
        {label}
      </label>
      {children({
        id,
        'aria-describedby': note ? `${id}-note` : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {note && (
        <p
          id={`${id}-note`}
          role={error ? 'alert' : undefined}
          className={cn('mt-1 text-xs', error ? 'text-danger-ink' : 'text-muted')}
        >
          {note}
        </p>
      )}
    </div>
  );
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(controlClass, className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(controlClass, 'pr-2', className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(controlClass, 'h-auto py-2', className)} {...props} />;
}

type TimeInputProps = Omit<ComponentProps<'input'>, 'onChange' | 'value'> & {
  value: string;
  onChange: (value: string) => void;
};

/** Texto com máscara HH:mm; o type="time" nativo pode aparecer em 12 horas conforme o Windows. */
export function TimeInput({ value, onChange, ...props }: TimeInputProps) {
  return (
    <Input
      inputMode="numeric"
      placeholder="hh:mm"
      autoComplete="off"
      value={value}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, '').slice(0, 4);
        onChange(digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits);
      }}
      {...props}
    />
  );
}
