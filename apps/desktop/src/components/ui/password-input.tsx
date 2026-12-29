import { useState, type ComponentProps } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Input } from './field';

/** Campo de senha com o olho para conferir o que foi digitado. Sempre começa escondida. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  const label = visible ? 'Ocultar senha' : 'Mostrar senha';
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
        className={cn('pr-11', className)}
      />
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-controls={props.id}
        // O cursor continua no campo: depois de conferir, o Enter ainda envia.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible(!visible)}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-control text-muted hover:text-navy"
      >
        <Icon className="size-4.5" aria-hidden />
      </button>
    </div>
  );
}
