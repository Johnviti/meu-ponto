import {
  isBreakPending,
  minutesFromWorkDate,
  timeToMinutes,
  type EventType,
} from '@meuponto/shared';
import type { Dashboard, Settings, SyncItem } from '../../contract/ipc';
import { formatDate } from './format';

export interface Reminder {
  /** Identifica a notificação no dia, para não repetir. */
  key: string;
  title: string;
  body: string;
  route: string;
}

export interface ReminderInput {
  dashboard: Dashboard;
  nowLocal: string;
  settings: Pick<Settings, 'reminderMinutes'>;
  items: readonly SyncItem[];
  needsReauth: boolean;
}

/** Até quando o lembrete normal ainda faz sentido; depois disso vira aviso de esquecimento. */
const GRACE_MINUTES = 15;
const FORGOTTEN_UNTIL_MINUTES = 240;
const STALE_ITEM_MS = 60 * 60_000;
const PERSISTENT_FAILURES = 10;

const TEXTS: Record<
  EventType,
  { name: string; title: string; expected: (time: string) => string }
> = {
  clock_in: {
    name: 'Entrada',
    title: 'Hora da entrada',
    expected: (t) => `Entrada prevista para ${t}.`,
  },
  break_start: {
    name: 'Almoço',
    title: 'Hora do almoço',
    expected: (t) => `Almoço previsto para ${t}.`,
  },
  break_end: {
    name: 'Retorno',
    title: 'Retorno do almoço',
    expected: (t) => `Retorno previsto para ${t}.`,
  },
  clock_out: {
    name: 'Saída',
    title: 'Fim do expediente',
    expected: (t) => `Saída prevista para ${t}.`,
  },
};

export function dueReminders(input: ReminderInput): Reminder[] {
  return [...punchReminders(input), ...pendingReminders(input)];
}

function punchReminders({ dashboard, nowLocal, settings }: ReminderInput): Reminder[] {
  const { expected, actions, workDate } = dashboard;
  if (expected.start === null) return [];
  const startMinutes = timeToMinutes(expected.start);
  const now = minutesFromWorkDate(workDate, nowLocal);
  const times: Record<EventType, string> = {
    clock_in: expected.start,
    break_start: expected.breakStart!,
    break_end: expected.breakEnd!,
    clock_out: expected.end!,
  };
  const noBreak = isBreakPending(actions, expected);
  // `actions` só traz o que ainda não foi marcado.
  const due = actions.flatMap((type) => {
    const time = times[type];
    let target = timeToMinutes(time);
    if (target < startMinutes) target += 1440;
    const text = TEXTS[type];
    const leavingWithoutBreak = noBreak && type === 'clock_out';
    if (now >= target - settings.reminderMinutes && now < target + GRACE_MINUTES)
      return [
        {
          key: `punch:${workDate}:${type}`,
          title: now < target ? `${text.name} em ${target - now} min` : text.title,
          body: `${text.expected(time)} ${leavingWithoutBreak ? 'Você ainda não registrou o almoço.' : 'Registre quando acontecer.'}`,
          route: '/',
        },
      ];
    if (now >= target + GRACE_MINUTES && now < target + FORGOTTEN_UNTIL_MINUTES)
      return [
        {
          key: `forgotten:${workDate}:${type}`,
          title: 'Marcação pendente',
          body: `${text.expected(time)} ${
            type === 'break_start'
              ? 'Ele começa a contar quando você marcar.'
              : leavingWithoutBreak
                ? 'Falta registrar a saída e o almoço.'
                : 'Ainda não há registro.'
          }`,
          route: '/',
        },
      ];
    return [];
  });
  // Almoço e saída podem vencer juntos: vai só o da saída, que já diz que falta o almoço.
  return due.slice(-1);
}

function pendingReminders({ dashboard, items, needsReauth }: ReminderInput): Reminder[] {
  const out: Reminder[] = [];
  const day = dashboard.daysToFix.at(-1);
  if (day)
    out.push({
      key: 'days-to-fix',
      title: 'Marcação esquecida',
      body: `Falta marcação em ${formatDate(day)}. Peça o ajuste no histórico.`,
      route: '/historico',
    });

  const now = Date.parse(dashboard.now);
  const waiting = items.filter(
    (i) => i.status === 'pending' || i.status === 'retry' || i.status === 'syncing',
  );
  const stale = waiting.some(
    (i) => now - Date.parse(i.createdAt) > STALE_ITEM_MS || i.attempts >= PERSISTENT_FAILURES,
  );
  if (stale || (needsReauth && waiting.length > 0))
    out.push({
      key: 'sync',
      title: 'Sincronização pendente',
      body: needsReauth
        ? 'Entre novamente para enviar suas marcações. Elas estão guardadas neste computador.'
        : `${waiting.length} ${waiting.length === 1 ? 'registro está' : 'registros estão'} só neste computador. Conecte-se à internet para sincronizar.`,
      route: '/sincronizacao',
    });

  const report = dashboard.reportsToSign[0];
  if (report) {
    const { reference } = report.period;
    const label = `${reference.slice(5)}/${reference.slice(0, 4)}`;
    out.push({
      key: `report:${reference}`,
      title: 'Cartão de ponto para assinar',
      body:
        report.status === 'outdated'
          ? `O cartão ${label} mudou e precisa de nova assinatura.`
          : `O cartão ${label} fechou. Confira e assine.`,
      route: `/cartoes/${reference}`,
    });
  }
  return out;
}
