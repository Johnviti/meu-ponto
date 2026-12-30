import type { ComponentProps } from 'react';
import type { Role } from '@meuponto/shared';
import { Field, Input, Select, TimeInput } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/cn';
import { firstAndLast, plural } from '@/lib/format';
import {
  maskDate,
  type AccessDraft,
  type Errors,
  type Member,
  type ProfileDraft,
  type ScheduleDraft,
} from './form';

interface FieldsProps<T> {
  draft: T;
  errors: Errors;
  disabled: boolean;
  onChange: (change: Partial<T>) => void;
}

/** Texto com máscara; o type="date" nativo muda de formato conforme o Windows. */
export function DateInput(
  props: Omit<ComponentProps<'input'>, 'onChange' | 'value'> & {
    value: string;
    onChange: (value: string) => void;
  },
) {
  const { onChange, ...rest } = props;
  return (
    <Input
      inputMode="numeric"
      placeholder="dd/mm/aaaa"
      autoComplete="off"
      {...rest}
      onChange={(event) => onChange(maskDate(event.target.value))}
    />
  );
}

/** Tudo menos o nome, que no cadastro divide a linha com o usuário, e o início das marcações. */
export function ProfileFields({ draft, errors, disabled, onChange }: FieldsProps<ProfileDraft>) {
  const text = (key: 'registration' | 'jobTitle' | 'department', label: string) => (
    <Field label={label} error={errors[key] ?? null}>
      {(field) => (
        <Input
          {...field}
          autoComplete="off"
          value={draft[key]}
          disabled={disabled}
          onChange={(event) => onChange({ [key]: event.target.value })}
        />
      )}
    </Field>
  );
  return (
    <div className="grid gap-x-4 gap-y-3 min-[620px]:grid-cols-2">
      {text('registration', 'Matrícula')}
      <Field label="Admissão" error={errors.admissionDate ?? null}>
        {(field) => (
          <DateInput
            {...field}
            value={draft.admission}
            disabled={disabled}
            onChange={(admission) => onChange({ admission })}
          />
        )}
      </Field>
      {text('jobTitle', 'Cargo (opcional)')}
      {text('department', 'Área (opcional)')}
    </div>
  );
}

export function TrackingField(props: {
  value: string;
  error: string | undefined;
  disabled: boolean;
  /** Já há registros contados a partir desta data. */
  fixed?: boolean;
  onChange: (value: string) => void;
}) {
  const { value, error, disabled, fixed = false, onChange } = props;
  return (
    <Field
      label="Começa a marcar em"
      hint={
        fixed
          ? 'Não muda mais: a pessoa já tem registros.'
          : 'Dias anteriores não contam como falta.'
      }
      error={error ?? null}
      className="max-w-72"
    >
      {(field) => (
        <DateInput {...field} value={value} disabled={disabled || fixed} onChange={onChange} />
      )}
    </Field>
  );
}

const DAYS = [
  [1, 'Seg', 'Segunda-feira'],
  [2, 'Ter', 'Terça-feira'],
  [3, 'Qua', 'Quarta-feira'],
  [4, 'Qui', 'Quinta-feira'],
  [5, 'Sex', 'Sexta-feira'],
  [6, 'Sáb', 'Sábado'],
  [0, 'Dom', 'Domingo'],
] as const;

const TIMES = [
  ['expectedStart', 'Entrada'],
  ['expectedBreakStart', 'Início do almoço'],
  ['expectedBreakEnd', 'Retorno'],
  ['expectedEnd', 'Saída'],
] as const;

export function ScheduleFields({ draft, errors, disabled, onChange }: FieldsProps<ScheduleDraft>) {
  const { workDays } = draft;
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Dias de trabalho">
        <p className="mb-1 text-[13px] font-semibold">Dias de trabalho</p>
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map(([day, short, long]) => {
            const on = workDays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                aria-label={long}
                disabled={disabled}
                onClick={() =>
                  onChange({
                    workDays: on ? workDays.filter((d) => d !== day) : [...workDays, day].sort(),
                  })
                }
                className={cn(
                  'h-9 w-12 rounded-control text-[13px] font-semibold transition-colors',
                  on ? 'bg-lilac text-lilac-ink' : 'bg-canvas text-muted hover:text-navy',
                )}
              >
                {short}
              </button>
            );
          })}
        </div>
        {errors.workDays && (
          <p role="alert" className="mt-1 text-xs text-danger-ink">
            {errors.workDays}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 min-[620px]:grid-cols-4">
        {TIMES.map(([key, label]) => (
          <Field key={key} label={label} error={errors[key] ?? null}>
            {(field) => (
              <TimeInput
                {...field}
                value={draft[key]}
                disabled={disabled}
                onChange={(value) => onChange({ [key]: value })}
              />
            )}
          </Field>
        ))}
      </div>
    </div>
  );
}

export function AccessFields(
  props: Omit<FieldsProps<AccessDraft>, 'errors'> & {
    people: Member[];
    /** null: ainda não foi cadastrada. */
    person: Member | null;
    tracksTime: boolean;
  },
) {
  const { draft, disabled, onChange, people, person, tracksTime } = props;
  const { roles, managerId } = draft;
  const team = person
    ? people.filter((p) => p.managerId === person.id && p.status === 'active').length
    : 0;
  const managers = people.filter(
    (p) =>
      p.id === person?.managerId ||
      (p.id !== person?.id && p.status === 'active' && p.roles.includes('manager')),
  );
  const toggle = (role: Role) => (on: boolean) =>
    onChange({ roles: on ? [...roles, role] : roles.filter((r) => r !== role) });
  return (
    <div className="space-y-3">
      <div className="divide-y divide-line">
        <Switch
          label="Gestor"
          hint={
            person && team > 0
              ? `${plural(team, 'pessoa responde', 'pessoas respondem')} a ${firstAndLast(person.name)}.`
              : 'Vê a própria equipe e decide os pedidos dela.'
          }
          checked={roles.includes('manager')}
          disabled={disabled}
          onChange={toggle('manager')}
        />
        <Switch
          label="RH"
          hint="Vê e cadastra todas as pessoas, anula marcações e define acessos."
          checked={roles.includes('hr')}
          disabled={disabled}
          onChange={toggle('hr')}
        />
      </div>
      {tracksTime && (
        <Field
          label="Responde a"
          hint="Quem decide os pedidos desta pessoa. Os gestores acima e o RH também podem."
        >
          {(field) => (
            <Select
              {...field}
              value={managerId}
              disabled={disabled}
              onChange={(event) => onChange({ managerId: event.target.value })}
            >
              <option value="">Sem gestor</option>
              {managers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
    </div>
  );
}
