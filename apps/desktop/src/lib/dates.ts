import { toLocal, weekday, type Period } from '@meuponto/shared';

/** Tudo aqui parte de textos AAAA-MM-DD; nada passa pelo fuso do navegador. */

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;
const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

export const weekdayShort = (date: string): string => WEEKDAYS[weekday(date)]!;

/** 2026-12-28 => 28/12/2026 */
export const formatDate = (date: string): string =>
  `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

/** 2026-12-28 => 28/12 */
export const formatDayMonth = (date: string): string => formatDate(date).slice(0, 5);

/** 2026-12-28 => 28 de dezembro de 2026 - seg */
export const formatLongDate = (date: string): string =>
  `${Number(date.slice(8, 10))} de ${MONTHS[Number(date.slice(5, 7)) - 1]} de ${date.slice(0, 4)} - ${weekdayShort(date)}`;

/** 2026-12 => 12/2026 */
export const formatReference = (reference: string): string =>
  `${reference.slice(5, 7)}/${reference.slice(0, 4)}`;

export const formatPeriod = (period: Period): string =>
  `${formatDate(period.start)} a ${formatDate(period.end)}`;

/** 2026-12-28T08:01:22 => 08:01 */
export const timeOf = (localDatetime: string): string => localDatetime.slice(11, 16);

/** Instante UTC => 28/12/2026 08:01 no fuso informado. */
export function formatInstant(instant: string, timezone: string): string {
  const { localDatetime } = toLocal(new Date(instant), timezone);
  return `${formatDate(localDatetime)} ${timeOf(localDatetime)}`;
}

export function greeting(localDatetime: string): string {
  const hour = Number(localDatetime.slice(11, 13));
  if (hour < 5 || hour >= 18) return 'Boa noite';
  return hour < 12 ? 'Bom dia' : 'Boa tarde';
}
