import { formatMinutes } from '@meuponto/shared';

/** 529 => 08h49; -11 => -00h11 */
export const formatHours = (minutes: number): string => formatMinutes(minutes).replace(':', 'h');

/** Valores curtos em minutos: -8 => -08min; 0 => 00h00; 75 => 01h15 */
export function formatShort(minutes: number): string {
  const abs = Math.abs(minutes);
  if (abs === 0 || abs >= 60) return formatHours(minutes);
  return `${minutes < 0 ? '-' : ''}${String(abs).padStart(2, '0')}min`;
}

export const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return `${parts[0]?.[0] ?? ''}${parts.length > 1 ? parts.at(-1)![0] : ''}`.toUpperCase();
}

export function firstAndLast(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : name;
}
