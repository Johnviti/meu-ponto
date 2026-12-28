import { effectiveEntries, EVENT_LABELS, type EventType, type TimeEntry } from '@meuponto/shared';
import type { Queryable } from '../database/database.js';
import { loadDay, toEntry, type AdjustmentRow, type EntryRow } from '../sync/records.js';
import { formatDate } from '../sync/report.js';

const dateTime = (iso: string) => iso.slice(0, 19).replace('T', ' ');

type AdjustmentView = AdjustmentRow & {
  name: string;
  username: string;
  registration: string;
  device_name: string;
  original: EntryRow | null;
};

const KINDS = {
  correction: 'Correção',
  inclusion: 'Inclusão',
  removal: 'Anulação',
  justification: 'Justificativa',
};
const STATUS = { pending: 'pendente', approved: 'aprovada', rejected: 'recusada' };

export async function findAdjustments(
  q: Queryable,
  filter: { id?: string; status?: AdjustmentRow['status'] },
): Promise<AdjustmentView[]> {
  return q.query<AdjustmentView>(
    `select a.*, u.name, u.username, u.registration, d.name as device_name, to_jsonb(e) as original
     from adjustment_requests a join users u on u.id = a.user_id
     join devices d on d.user_id = a.user_id and d.id = a.device_id
     left join time_entries e on e.id = a.time_entry_id
     where ($1::uuid is null or a.id = $1) and ($2::text is null or a.status = $2)
     order by a.recorded_at_server, a.id`,
    [filter.id ?? null, filter.status ?? null],
  );
}

/** O que está gravado, e não o que o texto do pedido diz. Uma string por linha. */
export function describeAdjustment(a: AdjustmentView): string[] {
  const workDate = a.original?.work_date ?? a.work_date;
  const type = a.original?.event_type ?? a.event_type;
  return [
    `${a.id}  [${STATUS[a.status]}]`,
    `  Colaborador: ${a.name} (${a.username}, matrícula ${a.registration})`,
    `  Pedido: ${KINDS[a.kind]}, jornada de ${formatDate(workDate)}`,
    ...(a.original && a.original.work_date !== a.work_date
      ? [`  Atenção: o pedido cita ${formatDate(a.work_date)}, mas a marcação é de outro dia.`]
      : []),
    ...(a.requested_local_datetime
      ? [
          `  ${EVENT_LABELS[type!]}: ${a.original ? dateTime(a.original.local_datetime) : 'sem marcação'} -> ${dateTime(a.requested_local_datetime)}`,
        ]
      : []),
    ...(a.kind === 'removal'
      ? [`  Anular: ${EVENT_LABELS[type!]} ${dateTime(a.original!.local_datetime)}`]
      : []),
    `  Motivo informado: ${a.reason}`,
    `  Recebido em ${dateTime(a.recorded_at_server)} UTC, do computador ${a.device_name}`,
    ...(a.reviewed_by
      ? [`  Decidido por ${a.reviewed_by}${a.review_note ? `: ${a.review_note}` : ''}`]
      : []),
  ];
}

export const adjustmentDay = (a: AdjustmentView) => ({
  userId: a.user_id,
  workDate: a.original?.work_date ?? a.work_date,
});

export async function describeDay(
  q: Queryable,
  { userId, workDate }: Pick<TimeEntry, 'userId' | 'workDate'>,
): Promise<string> {
  const entries = await loadDay(q, userId, workDate);
  const effective = new Set(effectiveEntries(entries).map((e) => e.id));
  const items = entries.map((e) => {
    const notes = [
      ...(e.isVoid ? ['anulação'] : e.source === 'adjustment' ? ['ajuste'] : []),
      ...(effective.has(e.id) || e.isVoid ? [] : ['sem efeito']),
    ];
    return `${EVENT_LABELS[e.eventType]} ${dateTime(e.localDatetime)}${notes.length ? ` (${notes.join(', ')})` : ''}`;
  });
  return `  Marcações gravadas no dia: ${items.join('; ') || 'nenhuma'}`;
}

export async function findEntry(
  q: Queryable,
  id: string,
): Promise<{ entry: TimeEntry; description: string[] } | null> {
  const [row] = await q.query<EntryRow & { name: string; username: string; device_name: string }>(
    `select e.*, u.name, u.username, d.name as device_name from time_entries e
     join users u on u.id = e.user_id join devices d on d.user_id = e.user_id and d.id = e.device_id
     where e.id = $1`,
    [id],
  );
  if (!row) return null;
  return {
    entry: toEntry(row),
    description: [
      `${EVENT_LABELS[row.event_type]} ${dateTime(row.local_datetime)}, jornada de ${formatDate(row.work_date)}`,
      `  Colaborador: ${row.name} (${row.username})`,
      `  Recebida em ${dateTime(row.recorded_at_server)} UTC, do computador ${row.device_name}`,
      ...(row.conflict_reason ? [`  Conflito: ${row.conflict_reason}`] : []),
    ],
  };
}

export interface SuspiciousEntry {
  userId: string;
  name: string;
  username: string;
  id: string;
  workDate: string;
  eventType: EventType;
  localDatetime: string;
  recordedAt: string;
  reasons: string[];
}

/** Marcações aceitas que merecem conferência; range filtra pelo dia da jornada. */
export async function suspiciousEntries(
  q: Queryable,
  range?: { start: string; end: string },
): Promise<SuspiciousEntry[]> {
  const rows = await q.query<
    EntryRow & {
      name: string;
      username: string;
      logs: { action: string; warnings: string[] | null }[];
    }
  >(
    `select e.*, u.name, u.username, l.logs
     from time_entries e join users u on u.id = e.user_id
     cross join lateral (
       select coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'warnings', a.detail -> 'warnings')
         order by a.id), '[]') as logs
       from audit_logs a where a.entity_id = e.id and a.user_id = e.user_id
         and a.action in ('time_entry.clock_warning', 'sync.content_mismatch')
     ) l
     where ($1::date is null or e.work_date between $1 and $2)
       and (e.clock_suspect or e.conflict_reason is not null or l.logs <> '[]')
     order by u.name, u.username, e.work_date, e.local_datetime`,
    [range?.start ?? null, range?.end ?? null],
  );
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.name,
    username: r.username,
    id: r.id,
    workDate: r.work_date,
    eventType: r.event_type,
    localDatetime: r.local_datetime,
    recordedAt: r.recorded_at_server,
    reasons: [
      ...r.logs.flatMap((log) => log.warnings ?? []),
      ...(r.clock_suspect
        ? [`Relógio suspeito no computador${r.clock_note ? `: ${r.clock_note}` : '.'}`]
        : []),
      ...(r.conflict_reason ? [`Conflito: ${r.conflict_reason}`] : []),
      ...(r.logs.some((log) => log.action === 'sync.content_mismatch')
        ? ['Reenvio do mesmo registro com outro conteúdo; o original foi mantido.']
        : []),
    ],
  }));
}

export const describeSuspicious = (e: SuspiciousEntry): string[] => [
  `${e.name} (${e.username}), jornada de ${formatDate(e.workDate)}`,
  `  ${EVENT_LABELS[e.eventType]} ${dateTime(e.localDatetime)}, recebida em ${dateTime(e.recordedAt)} UTC  [${e.id}]`,
  ...e.reasons.map((reason) => `  - ${reason}`),
];
