import { addDays } from './dates.js';

/** Domingo de Páscoa (algoritmo gregoriano anônimo). */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${year}-${pad(Math.floor(n / 31))}-${pad((n % 31) + 1)}`;
}

/** Feriados nacionais do ano. Estaduais, municipais e pontos facultativos ficam com o RH. */
export function nationalHolidays(year: number): { date: string; label: string }[] {
  return [
    { date: `${year}-01-01`, label: 'Confraternização Universal' },
    { date: addDays(easter(year), -2), label: 'Sexta-feira Santa' },
    { date: `${year}-04-21`, label: 'Tiradentes' },
    { date: `${year}-05-01`, label: 'Dia do Trabalho' },
    { date: `${year}-09-07`, label: 'Independência do Brasil' },
    { date: `${year}-10-12`, label: 'Nossa Senhora Aparecida' },
    { date: `${year}-11-02`, label: 'Finados' },
    { date: `${year}-11-15`, label: 'Proclamação da República' },
    { date: `${year}-11-20`, label: 'Consciência Negra' },
    { date: `${year}-12-25`, label: 'Natal' },
  ].sort((a, b) => a.date.localeCompare(b.date));
}
