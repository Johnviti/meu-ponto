import { addDays } from './dates.js';

export interface Period {
  /** AAAA-MM do mês em que o período fecha. */
  reference: string;
  start: string;
  end: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function shiftReference(reference: string, months: number): string {
  const index = Number(reference.slice(0, 4)) * 12 + Number(reference.slice(5, 7)) - 1 + months;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

function endOf(reference: string, closingDay: number): string {
  return closingDay === 0 ? addDays(`${shiftReference(reference, 1)}-01`, -1) : `${reference}-${pad(closingDay)}`;
}

/** closingDay 15 e referência 2026-11 => 2026-10-16 a 2026-11-15. */
export function periodOf(reference: string, closingDay: number): Period {
  return { reference, start: addDays(endOf(shiftReference(reference, -1), closingDay), 1), end: endOf(reference, closingDay) };
}

export function periodForDate(date: string, closingDay: number): Period {
  const month = date.slice(0, 7);
  const period = periodOf(month, closingDay);
  return date <= period.end ? period : periodOf(shiftReference(month, 1), closingDay);
}
