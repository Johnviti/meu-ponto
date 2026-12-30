import { BANK_DEADLINE_DAYS, BANK_WARNING_DAYS } from '../constants/index.js';
import { addDays, diffDays } from './dates.js';

/** Horas ainda não compensadas que vencem primeiro. */
export interface BankDue {
  /** O que vence dentro da janela do aviso; sem nada nela, o crédito mais antigo. */
  minutes: number;
  /** Quando vence a parte mais antiga e a mais nova dessas horas. */
  deadline: string;
  lastDeadline: string;
}

/**
 * Cada débito abate primeiro o crédito mais antigo, e o que sobra dele vence depois do prazo. Saldo
 * negativo é coberto pelos créditos seguintes. O saldo trazido na implantação conta a partir dela.
 */
export function bankDue(
  entries: readonly { date: string; minutes: number }[],
  today: string,
): BankDue | null {
  const lots: { date: string; minutes: number }[] = [];
  let owed = 0;
  for (const { date, minutes } of entries) {
    let left = minutes;
    if (left > 0) {
      const paid = Math.min(left, owed);
      owed -= paid;
      left -= paid;
      if (left > 0) lots.push({ date, minutes: left });
      continue;
    }
    left = -left;
    while (left > 0 && lots.length > 0) {
      const used = Math.min(left, lots[0]!.minutes);
      lots[0]!.minutes -= used;
      left -= used;
      if (lots[0]!.minutes === 0) lots.shift();
    }
    owed += left;
  }
  const due = lots.map((l) => ({ minutes: l.minutes, deadline: addDays(l.date, BANK_DEADLINE_DAYS) }));
  const oldest = due[0];
  if (!oldest) return null;
  const horizon = addDays(today, BANK_WARNING_DAYS);
  const near = due.filter((d) => d.deadline <= horizon);
  const list = near.length ? near : [oldest];
  return {
    minutes: list.reduce((total, d) => total + d.minutes, 0),
    deadline: oldest.deadline,
    lastDeadline: list.at(-1)!.deadline,
  };
}

/** null: o prazo ainda está longe e não há o que avisar. */
export function bankDueState(due: BankDue, today: string): 'overdue' | 'soon' | null {
  if (due.deadline < today) return 'overdue';
  return diffDays(today, due.deadline) <= BANK_WARNING_DAYS ? 'soon' : null;
}
