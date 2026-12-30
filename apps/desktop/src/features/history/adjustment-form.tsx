import { useState, type FormEvent } from 'react';
import {
  EVENT_LABELS,
  EVENT_TYPES,
  timeSchema,
  type AdjustmentRequest,
  type DaySummary,
  type EventType,
  type NewAdjustment,
} from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea, TimeInput } from '@/components/ui/field';
import { useAction } from '@/hooks/use-action';
import type { Result } from '@/lib/api';
import { cn } from '@/lib/cn';
import { timeOf } from '@/lib/dates';
import { effectiveByType, entryTime, repeatedTypes } from '@/lib/day';

type Kind = AdjustmentRequest['kind'];

const KINDS: [Kind, string][] = [
  ['correction', 'Corrigir marcação'],
  ['inclusion', 'Incluir marcação esquecida'],
  ['removal', 'Anular marcação'],
  ['justification', 'Justificar o dia'],
];
const MIN_REASON = 5;

interface AdjustmentFormProps {
  day: DaySummary;
  /** O RH ajusta direto: vale na hora, sem aprovação. Sem isto, vira uma solicitação. */
  direct?: ((input: NewAdjustment) => Promise<Result<unknown>>) | undefined;
  onBusyChange: (busy: boolean) => void;
  onCreated: () => Promise<void>;
}

export function AdjustmentForm({ day, direct, onBusyChange, onCreated }: AdjustmentFormProps) {
  const byType = effectiveByType(day);
  const entries = EVENT_TYPES.flatMap((type) => byType[type]);
  const missing = EVENT_TYPES.filter((type) => byType[type].length === 0);
  const repeated = repeatedTypes(day);
  const available: Record<Kind, boolean> = {
    correction: entries.length > 0,
    inclusion: missing.length > 0,
    removal: entries.length > 0,
    justification: true,
  };

  const [kind, setKind] = useState<Kind>(() => {
    if (repeated.length > 0) return 'removal';
    if (day.status === 'inconsistent' && missing.length > 0) return 'inclusion';
    return entries.length > 0 && day.status !== 'off' ? 'correction' : 'justification';
  });
  const [entryId, setEntryId] = useState('');
  const [eventType, setEventType] = useState<EventType | ''>('');
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState<'' | 'excused' | 'debit'>('');
  const [touched, setTouched] = useState(false);
  const { busy, error, run, clearError } = useAction();

  // A lista muda quando os dados recarregam; uma escolha que sumiu volta para a primeira opção.
  const chosen = entries.find((e) => e.id === entryId);
  const entry = chosen ?? entries[0];
  const newType = missing.find((type) => type === eventType) ?? missing[0];

  const needsTime = kind === 'correction' || kind === 'inclusion';
  // Anular exige escolha explícita: um valor pré-selecionado poderia derrubar a marcação certa.
  const entryError = chosen ? null : 'Escolha qual marcação deve ser anulada.';
  const sameTime = kind === 'correction' && entry && timeOf(entry.localDatetime) === time;
  const timeError = !timeSchema.safeParse(time).success
    ? 'Informe um horário válido, como 08:00.'
    : sameTime
      ? 'Este já é o horário registrado.'
      : null;
  const reasonError =
    reason.trim().length < MIN_REASON
      ? `Explique o motivo com pelo menos ${MIN_REASON} caracteres.`
      : null;

  const asksHours = !!direct && kind === 'justification';
  const hoursError = asksHours && !hours ? 'Escolha o que fazer com as horas.' : null;

  const build = (): NewAdjustment | null => {
    const text = reason.trim();
    if (kind === 'justification')
      return {
        kind,
        workDate: day.date,
        reason: text,
        ...(asksHours ? { excused: hours === 'excused' } : {}),
      };
    if (kind === 'removal') return chosen ? { kind, timeEntryId: chosen.id, reason: text } : null;
    if (kind === 'correction')
      return entry ? { kind, timeEntryId: entry.id, requestedTime: time, reason: text } : null;
    return newType
      ? { kind, workDate: day.date, eventType: newType, requestedTime: time, reason: text }
      : null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    const input = build();
    if (!input || reasonError || hoursError || (needsTime && timeError)) return;
    onBusyChange(true);
    const result = await run(() => (direct ?? window.meuPonto.adjustments.create)(input));
    onBusyChange(false);
    if (!result.ok) return;
    setEntryId('');
    setTime('');
    setReason('');
    setHours('');
    setTouched(false);
    await onCreated();
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-3">
      <div
        role="group"
        aria-label={direct ? 'Tipo de ajuste' : 'Tipo de solicitação'}
        className="flex flex-wrap gap-1.5"
      >
        {KINDS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            disabled={!available[value] || busy}
            onClick={() => {
              setKind(value);
              setTouched(false);
              clearError();
            }}
            className={cn(
              'h-9 rounded-full px-4 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50',
              kind === value ? 'bg-lilac text-lilac-ink' : 'bg-canvas text-muted hover:text-navy',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {repeated.map((type) => (
        <Alert key={type} tone="warning">
          Há mais de uma marcação de <strong>{EVENT_LABELS[type]}</strong> neste dia:{' '}
          {byType[type].map(entryTime).join(' e ')}. Se uma delas é indevida,{' '}
          {direct ? 'anule-a' : 'peça para anular'}.
        </Alert>
      ))}

      {kind === 'removal' && (
        <Field label="Marcação a anular" error={touched ? entryError : null}>
          {(props) => (
            <Select
              {...props}
              value={chosen?.id ?? ''}
              onChange={(event) => setEntryId(event.target.value)}
            >
              <option value="">Escolha a marcação</option>
              {entries.map((e) => (
                <option key={e.id} value={e.id}>
                  {EVENT_LABELS[e.eventType]} às {entryTime(e)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      {needsTime && (
        <div className="grid grid-cols-[1fr_160px] gap-3">
          {kind === 'correction' ? (
            <Field label="Marcação">
              {(props) => (
                <Select
                  {...props}
                  value={entry?.id}
                  onChange={(event) => setEntryId(event.target.value)}
                >
                  {entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      {EVENT_LABELS[e.eventType]} às {entryTime(e)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : (
            <Field label="Marcação esquecida">
              {(props) => (
                <Select
                  {...props}
                  value={newType}
                  onChange={(event) => setEventType(event.target.value as EventType)}
                >
                  {missing.map((type) => (
                    <option key={type} value={type}>
                      {EVENT_LABELS[type]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label="Horário correto" error={touched ? timeError : null}>
            {(props) => <TimeInput {...props} value={time} onChange={setTime} />}
          </Field>
        </div>
      )}

      {asksHours && (
        <Field label="Horas que faltam neste dia" error={touched ? hoursError : null}>
          {(props) => (
            <Select
              {...props}
              value={hours}
              onChange={(event) => setHours(event.target.value as typeof hours)}
            >
              <option value="">Escolha</option>
              <option value="excused">Abonar: não saem do banco</option>
              <option value="debit">Descontar do banco</option>
            </Select>
          )}
        </Field>
      )}

      <Field label="Motivo" error={touched ? reasonError : null}>
        {(props) => (
          <Textarea
            {...props}
            required
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>

      {error && (
        <Alert tone="danger" live>
          {error.message}
        </Alert>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md flex-1 text-xs text-muted">
          {direct
            ? 'Vale na hora. O registro original é preservado, e o cartão mostra quem ajustou e o motivo.'
            : kind === 'removal'
              ? 'A marcação continua guardada e visível. Ela só deixa de valer depois de aprovada a anulação.'
              : 'A marcação original é preservada. A solicitação só muda o cartão depois de aprovada pelo gestor ou pelo RH.'}
        </p>
        <Button type="submit" loading={busy}>
          {busy ? 'Enviando...' : direct ? 'Salvar ajuste' : 'Solicitar'}
        </Button>
      </div>
    </form>
  );
}
