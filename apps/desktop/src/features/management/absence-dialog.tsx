import { useState, type FormEvent } from 'react';
import { newAbsenceSchema, timeSchema, timeToMinutes, type NewAbsence } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, TimeInput } from '@/components/ui/field';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { DateInput } from './people/fields';
import { focusFirstError, toIsoDate, type Errors } from './people/form';
import { PastDaysWarning } from './past-days-warning';

/** O que se escolhe na tela. O texto vai para o cartão de ponto; em branco, a pessoa escreve. */
const KINDS = {
  vacation: { name: 'Férias', kind: 'leave', label: 'Férias' },
  sick: { name: 'Atestado médico', kind: 'leave', label: 'Atestado médico' },
  dayOff: { name: 'Folga abonada (não desconta)', kind: 'day_off', label: 'Folga' },
  compensation: {
    name: 'Folga compensada (desconta do banco)',
    kind: 'compensation',
    label: 'Folga compensada',
  },
  partial: { name: 'Abono de horas (parte do dia)', kind: 'partial', label: '' },
  other: { name: 'Outro afastamento', kind: 'leave', label: '' },
  holiday: { name: 'Feriado', kind: 'holiday', label: '' },
} as const satisfies Record<string, Pick<NewAbsence, 'kind' | 'label'> & { name: string }>;
type Choice = keyof typeof KINDS;

const EVERYONE = 'todos';
const loadStaff = () => window.meuPonto.management.staff();

export function AbsenceDialog(props: {
  today: string;
  onClose: () => void;
  onSaved: (from: string) => void;
}) {
  const { today, onClose, onSaved } = props;
  const staff = useQuery(loadStaff);
  const { busy, error, run } = useAction();
  const [choice, setChoice] = useState<Choice>('vacation');
  const [who, setWho] = useState('');
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hours, setHours] = useState('');
  const [errors, setErrors] = useState<Errors>({});

  const { kind, label } = KINDS[choice];
  const holiday = kind === 'holiday';
  const partial = kind === 'partial';
  const forEveryone = kind === 'day_off' || kind === 'compensation';
  const people = (staff.data?.people ?? []).filter((p) => p.tracksTime && p.status === 'active');
  const others = people.filter((p) => !p.self);
  const start = toIsoDate(from);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    // Um dia só: basta a primeira data.
    const parsed = newAbsenceSchema.safeParse({
      userId: holiday || who === EVERYONE ? null : who,
      from: start,
      to: holiday || !to ? start : toIsoDate(to),
      kind,
      label: label || text,
      minutes: partial && timeSchema.safeParse(hours).success ? timeToMinutes(hours) : null,
    });
    const found: Errors = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]);
        found[field] ??= issue.code === 'custom' ? issue.message : MESSAGES[field];
      }
    // Com a primeira data errada, a segunda só repetiria o aviso.
    if (found['from'] && !to) delete found['to'];
    if (!holiday && !who) found['userId'] = MESSAGES['userId'];
    setErrors(found);
    if (!parsed.success || Object.keys(found).length > 0) return focusFirstError(form);
    const result = await run(() => window.meuPonto.management.addAbsence(parsed.data));
    if (result.ok) onSaved(parsed.data.from);
  };

  return (
    <Dialog
      title="Registrar no calendário"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" form="new-absence" loading={busy}>
            Registrar
          </Button>
        </>
      }
    >
      <form id="new-absence" noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Tipo">
          {(field) => (
            <Select
              {...field}
              value={choice}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value as Choice;
                setChoice(next);
                setErrors({});
                const { kind: nextKind } = KINDS[next];
                if (nextKind !== 'day_off' && nextKind !== 'compensation' && who === EVERYONE)
                  setWho('');
              }}
            >
              {Object.entries(KINDS).map(([key, { name }]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {!holiday && (
          <Field
            label="Quem"
            error={errors['userId'] ?? null}
            hint={
              others.length < people.length
                ? 'A sua própria ausência é registrada por outra pessoa do RH.'
                : undefined
            }
          >
            {(field) => (
              <Select
                {...field}
                value={who}
                disabled={busy || !staff.data}
                onChange={(event) => setWho(event.target.value)}
              >
                <option value="">{staff.data ? 'Escolha a pessoa' : 'Carregando...'}</option>
                {forEveryone && <option value={EVERYONE}>Todas as pessoas</option>}
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {!label && (
          <Field
            label={holiday ? 'Nome do feriado' : 'Motivo'}
            error={errors['label'] ?? null}
            hint="Aparece no cartão de ponto. Não escreva informações de saúde."
          >
            {(field) => (
              <Input
                {...field}
                maxLength={60}
                autoComplete="off"
                placeholder={
                  holiday
                    ? 'Padroeira da cidade'
                    : partial
                      ? 'Atestado médico'
                      : 'Licença, casamento, luto'
                }
                value={text}
                disabled={busy}
                onChange={(event) => setText(event.target.value)}
              />
            )}
          </Field>
        )}
        {partial && (
          <Field
            label="Horas abonadas"
            hint="Quanto do dia não deve ser descontado. Por exemplo, 04:00."
            error={errors['minutes'] ?? null}
          >
            {(field) => <TimeInput {...field} value={hours} onChange={setHours} />}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label={holiday || partial ? 'Data' : 'Primeiro dia'} error={errors['from'] ?? null}>
            {(field) => <DateInput {...field} value={from} disabled={busy} onChange={setFrom} />}
          </Field>
          {!holiday && !partial && (
            <Field label="Último dia" hint="Em branco, é um dia só." error={errors['to'] ?? null}>
              {(field) => <DateInput {...field} value={to} disabled={busy} onChange={setTo} />}
            </Field>
          )}
        </div>
        <PastDaysWarning from={start} today={today} />
        {(error ?? staff.error) && (
          <Alert tone="danger" live>
            {(error ?? staff.error)!.message}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}

const DATE = 'Informe uma data válida, como 05/01/2026.';
const MESSAGES: Record<string, string> = {
  userId: 'Escolha a pessoa.',
  label: 'Escreva de 2 a 60 caracteres.',
  minutes: 'Informe as horas abonadas, como 04:00.',
  from: DATE,
  to: DATE,
};
