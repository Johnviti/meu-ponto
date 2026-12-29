import { useCallback, useState } from 'react';
import type { DaySummary, NewAdjustment, PersonCard } from '@meuponto/shared';
import { Alert } from '@/components/ui/alert';
import { Field, Select } from '@/components/ui/field';
import { DayDialog } from '@/features/history/day-dialog';
import { formatDate, weekdayShort } from '@/lib/dates';
import { inconsistencyOf } from '@/lib/day';

/** O RH acerta um dia sem esperar o pedido: marcação esquecida, errada ou repetida. */
export function AdjustDialog(props: {
  card: PersonCard;
  days: DaySummary[];
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { card, days, onSaved, onClose } = props;
  const { person, status } = card;
  // Começa pelo que precisa de acerto; sem nada, pelo dia mais recente.
  const [date, setDate] = useState(() => (days.findLast(needsFix) ?? days.at(-1)!).date);
  const day = days.find((d) => d.date === date) ?? days.at(-1)!;
  const direct = useCallback(
    (adjustment: NewAdjustment) =>
      window.meuPonto.management.adjustDay({ userId: person.id, adjustment }),
    [person.id],
  );
  return (
    <DayDialog
      key={day.date}
      day={day}
      direct={direct}
      title={`Ajustar o ponto de ${person.name}`}
      onCreated={onSaved}
      onClose={onClose}
      header={
        <>
          <Field label="Dia">
            {(field) => (
              <Select {...field} value={day.date} onChange={(event) => setDate(event.target.value)}>
                {days.toReversed().map((d) => (
                  <option key={d.date} value={d.date}>
                    {formatDate(d.date)} {weekdayShort(d.date)}.{needsFix(d) && ` - ${problem(d)}`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {(status === 'signed' || status === 'outdated') && (
            <Alert tone="warning">
              Este cartão já foi assinado. Depois do ajuste, a pessoa precisa assinar de novo.
            </Alert>
          )}
        </>
      }
    />
  );
}

const needsFix = (day: DaySummary) => day.status === 'inconsistent' || day.status === 'absent';
const problem = (day: DaySummary) =>
  day.status === 'absent' ? 'Sem marcação' : inconsistencyOf(day);
