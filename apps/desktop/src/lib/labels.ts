import type {
  AdjustmentRequest,
  Allowance,
  CardStatus,
  DayException,
  DaySummary,
  EventType,
  Role,
  Situation,
  SyncStatus,
} from '@meuponto/shared';
import { formatShort } from './format';
import type { ReportStatus, SyncItem } from './api';

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
export interface Label {
  text: string;
  tone: Tone;
}

/** Na lista de sincronização: o que está acontecendo com o envio. */
export const SYNC_LABELS: Record<SyncStatus, Label> = {
  pending: { text: 'Aguardando envio', tone: 'warning' },
  syncing: { text: 'Enviando', tone: 'primary' },
  synced: { text: 'Sincronizado', tone: 'success' },
  retry: { text: 'Nova tentativa agendada', tone: 'warning' },
  conflict: { text: 'Conflito', tone: 'danger' },
  rejected: { text: 'Recusado', tone: 'danger' },
};

/** Junto de cada marcação: onde ela está guardada. */
export const STORAGE_LABELS: Record<SyncStatus, Label> = {
  pending: { text: 'Salvo neste computador', tone: 'warning' },
  syncing: { text: 'Salvo neste computador', tone: 'warning' },
  retry: { text: 'Salvo neste computador', tone: 'warning' },
  synced: { text: 'Sincronizado', tone: 'success' },
  conflict: { text: 'Conflito no servidor', tone: 'danger' },
  rejected: { text: 'Recusado pelo servidor', tone: 'danger' },
};

export const SYNC_KIND_LABELS: Record<SyncItem['kind'], string> = {
  time_entry: 'Marcação',
  adjustment_request: 'Solicitação',
  report_signature: 'Assinatura',
};

export const REPORT_STATUS_LABELS: Record<ReportStatus, Label> = {
  open: { text: 'Em aberto', tone: 'neutral' },
  awaiting_signature: { text: 'Aguardando assinatura', tone: 'warning' },
  signed: { text: 'Assinado', tone: 'success' },
  outdated: { text: 'Refazer assinatura', tone: 'danger' },
};

/** O mesmo, para quem acompanha os cartões dos outros. */
export const CARD_STATUS_LABELS: Record<CardStatus, Label> = {
  open: { text: 'Em aberto', tone: 'neutral' },
  not_applicable: { text: 'Não se aplica', tone: 'neutral' },
  awaiting_signature: { text: 'Falta assinar', tone: 'warning' },
  signed: { text: 'Assinado', tone: 'success' },
  outdated: { text: 'Assinar de novo', tone: 'danger' },
};

export const SITUATION_LABELS: Record<Situation, Label> = {
  working: { text: 'Trabalhando', tone: 'success' },
  on_break: { text: 'Em almoço', tone: 'warning' },
  finished: { text: 'Encerrou', tone: 'primary' },
  not_started: { text: 'Sem entrada', tone: 'neutral' },
  off: { text: 'De folga', tone: 'neutral' },
};

export const ROLE_LABELS: Record<Role, string> = { manager: 'Gestor', hr: 'RH' };

export const ADJUSTMENT_KIND_LABELS: Record<AdjustmentRequest['kind'], string> = {
  correction: 'Correção de marcação',
  inclusion: 'Inclusão de marcação',
  removal: 'Anulação de marcação',
  justification: 'Justificativa do dia',
};

export const ADJUSTMENT_STATUS_LABELS: Record<AdjustmentRequest['status'], Label> = {
  pending: { text: 'Em análise', tone: 'warning' },
  approved: { text: 'Aprovada', tone: 'success' },
  rejected: { text: 'Recusada', tone: 'danger' },
};

/** A justificativa aprovada diz o que aconteceu com as horas. */
export function adjustmentStatusLabel({
  status,
  excused,
}: Pick<AdjustmentRequest, 'status' | 'excused'>): Label {
  if (status !== 'approved' || excused === null) return ADJUSTMENT_STATUS_LABELS[status];
  return excused
    ? { text: 'Abonada', tone: 'success' }
    : { text: 'Aceita, com desconto', tone: 'primary' };
}

export const allowanceLabel = ({ kind, label, minutes }: Allowance): string =>
  kind === 'partial' ? `${label} (abono de ${formatShort(minutes ?? 0)})` : label;

/** O que o calendário diz sobre o dia; null num dia comum. */
export const calendarNote = (day: Pick<DaySummary, 'exception' | 'allowances'>): string | null =>
  [
    ...(day.exception ? [exceptionLabel(day.exception)] : []),
    ...day.allowances.map(allowanceLabel),
  ].join(' · ') || null;

export const exceptionLabel = (exception: DayException): string =>
  exception.kind === 'holiday' ? `Feriado: ${exception.label}` : exception.label;

/** "Entrada registrada às 08:01. Salva neste computador." */
export function punchConfirmation(eventType: EventType, time: string): string {
  const [subject, registered, saved] = {
    clock_in: ['Entrada', 'registrada', 'Salva'],
    break_start: ['Início do almoço', 'registrado', 'Salvo'],
    break_end: ['Retorno do almoço', 'registrado', 'Salvo'],
    clock_out: ['Saída', 'registrada', 'Salva'],
  }[eventType];
  return `${subject} ${registered} às ${time}. ${saved} neste computador.`;
}
