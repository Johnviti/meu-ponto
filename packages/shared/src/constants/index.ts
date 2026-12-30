export const EVENT_TYPES = ['clock_in', 'break_start', 'break_end', 'clock_out'] as const;

export const EVENT_LABELS = {
  clock_in: 'Entrada',
  break_start: 'Início do almoço',
  break_end: 'Retorno do almoço',
  clock_out: 'Saída',
} as const;

export const ACTION_LABELS = {
  clock_in: 'Iniciar expediente',
  break_start: 'Iniciar almoço',
  break_end: 'Retornar do almoço',
  clock_out: 'Encerrar expediente',
} as const;

export const SYNC_STATUSES = ['pending', 'syncing', 'synced', 'retry', 'conflict', 'rejected'] as const;

/** Máximo de operações por lote de envio. */
export const MIN_PASSWORD_LENGTH = 8;
export const SYNC_BATCH_SIZE = 50;

/** Uma jornada aberta há mais que isto deixa de receber marcações (virou esquecimento). */
export const MAX_OPEN_JOURNEY_HOURS = 16;

/**
 * Prazo para compensar as horas do banco: 6 meses no acordo individual (CLT, art. 59, § 5º). Acordo
 * coletivo pode ampliar para um ano.
 */
export const BANK_DEADLINE_DAYS = 180;
/** Antecedência do aviso ao gestor e ao RH. */
export const BANK_WARNING_DAYS = 60;

export const SIGNATURE_STATEMENT =
  'Estou em pleno acordo com o que demonstram as marcações acima, sendo que representam o ocorrido neste período.';
