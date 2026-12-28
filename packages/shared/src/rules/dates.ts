/** Aritmética de datas em cima de strings, independente do fuso da máquina. */
const DAY_MS = 86_400_000;
const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

export const addDays = (date: string, days: number): string =>
  new Date(toMs(date) + days * DAY_MS).toISOString().slice(0, 10);

export const diffDays = (from: string, to: string): number => Math.round((toMs(to) - toMs(from)) / DAY_MS);

/** 0=domingo ... 6=sábado */
export const weekday = (date: string): number => new Date(toMs(date)).getUTCDay();

export function dateRange(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export const timeToMinutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Minutos desde 00:00 de workDate; passa de 1440 quando a marcação é do dia seguinte. */
export const minutesFromWorkDate = (workDate: string, localDatetime: string): number =>
  diffDays(workDate, localDatetime.slice(0, 10)) * 1440 + timeToMinutes(localDatetime.slice(11, 16));

/** 529 => "08:49"; -11 => "-00:11" */
export function formatMinutes(total: number): string {
  const abs = Math.abs(total);
  const text = `${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  return total < 0 ? `-${text}` : text;
}

/** Criar o formatador custa muito mais que usá-lo, e a conversão roda para cada marcação. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

/** Horário de parede e offset de um instante em um fuso IANA. */
export function toLocal(instant: Date, timezone: string): { localDatetime: string; utcOffset: number } {
  const parts = Object.fromEntries(
    formatterFor(timezone).formatToParts(instant).map((p) => [p.type, p.value]),
  );
  const localDatetime = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const seconds = Math.floor(instant.getTime() / 1000) * 1000;
  return { localDatetime, utcOffset: Math.round((Date.parse(`${localDatetime}Z`) - seconds) / 60_000) };
}

/** Inverso de toLocal: instante UTC de um horário de parede. */
export function localToUtc(localDatetime: string, timezone: string): { occurredAtUtc: string; utcOffset: number } {
  const wall = Date.parse(`${localDatetime}Z`);
  let offset = toLocal(new Date(wall), timezone).utcOffset;
  offset = toLocal(new Date(wall - offset * 60_000), timezone).utcOffset;
  return { occurredAtUtc: new Date(wall - offset * 60_000).toISOString(), utcOffset: offset };
}
