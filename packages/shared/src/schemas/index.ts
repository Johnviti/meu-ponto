import { z } from 'zod';
import { EVENT_TYPES, MIN_PASSWORD_LENGTH, SYNC_BATCH_SIZE } from '../constants/index.js';

export const uuidSchema = z.uuid();
/** AAAA-MM-DD */
export const dateSchema = z.iso.date();
/** Horário de parede, sem fuso: AAAA-MM-DDTHH:mm:ss */
export const localDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
  .refine((v) => z.iso.date().safeParse(v.slice(0, 10)).success, 'Data inexistente.');
/** HH:mm */
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Referência do cartão: AAAA-MM */
export const referenceSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const utcSchema = z.iso.datetime();
export const eventTypeSchema = z.enum(EVENT_TYPES);
/** nome.sobrenome */
export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{0,58}[a-z0-9]$/);

export const timeEntrySchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  deviceId: uuidSchema,
  eventType: eventTypeSchema,
  /** Dia da jornada (data local da entrada), mesmo que a saída passe da meia-noite. */
  workDate: dateSchema,
  occurredAtUtc: utcSchema,
  localDatetime: localDateTimeSchema,
  timezone: z.string().min(1).max(64),
  /** Minutos em relação ao UTC. Brasília = -180. */
  utcOffset: z.number().int().min(-840).max(840),
  source: z.enum(['manual', 'adjustment']),
  /** Preenchido só em ajustes que corrigem uma marcação; o original é preservado. */
  adjustsEntryId: uuidSchema.nullable(),
  /** Ajuste que anula a marcação apontada em adjustsEntryId (ex.: duplicada). Ela continua guardada. */
  isVoid: z.boolean().default(false),
  /** Relógio do computador suspeito no momento da marcação. Nunca altera o horário. */
  clockSuspect: z.boolean(),
  clockNote: z.string().max(300).nullable(),
  createdAt: utcSchema,
});

export const adjustmentRequestSchema = z
  .object({
    id: uuidSchema,
    userId: uuidSchema,
    deviceId: uuidSchema,
    /**
     * correction: muda uma marcação; inclusion: marcação esquecida; removal: anula uma marcação
     * indevida; justification: justifica o dia.
     */
    kind: z.enum(['correction', 'inclusion', 'removal', 'justification']),
    workDate: dateSchema,
    timeEntryId: uuidSchema.nullable(),
    eventType: eventTypeSchema.nullable(),
    requestedLocalDatetime: localDateTimeSchema.nullable(),
    reason: z.string().trim().min(5).max(500),
    status: z.enum(['pending', 'approved', 'rejected']),
    reviewedBy: z.string().nullable(),
    reviewedAt: utcSchema.nullable(),
    reviewNote: z.string().nullable(),
    /**
     * Só em justificativa aprovada. true: abonada, o débito do dia não vai para o banco; false: aceita,
     * com desconto. null: não se aplica, ou foi decidida antes de existir a escolha (desconta).
     */
    excused: z.boolean().nullable().default(null),
    createdAt: utcSchema,
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'correction' && (!v.timeEntryId || !v.requestedLocalDatetime))
      ctx.addIssue({ code: 'custom', message: 'Correção exige a marcação original e o novo horário.' });
    if (v.kind === 'removal' && !v.timeEntryId)
      ctx.addIssue({ code: 'custom', message: 'Anulação exige a marcação original.' });
    if (v.kind === 'inclusion' && (!v.eventType || !v.requestedLocalDatetime))
      ctx.addIssue({ code: 'custom', message: 'Inclusão exige o tipo e o horário da marcação.' });
  });

const adjustmentReason = z
  .string()
  .trim()
  .refine((v) => v.length >= 5 && v.length <= 500, 'O motivo precisa ter entre 5 e 500 caracteres.');

/** O que a pessoa, ou o RH por ela, preenche para acertar um dia. */
export const newAdjustmentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('correction'), timeEntryId: uuidSchema, requestedTime: timeSchema, reason: adjustmentReason }),
  z.object({
    kind: z.literal('inclusion'), workDate: dateSchema, eventType: eventTypeSchema, requestedTime: timeSchema, reason: adjustmentReason,
  }),
  z.object({ kind: z.literal('removal'), timeEntryId: uuidSchema, reason: adjustmentReason }),
  z.object({
    kind: z.literal('justification'),
    workDate: dateSchema,
    reason: adjustmentReason,
    /** Só vale no ajuste direto do RH; no pedido do colaborador quem decide é o gestor ou o RH. */
    excused: z.boolean().optional(),
  }),
]);

export const reportSignatureSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  deviceId: uuidSchema,
  reference: referenceSchema,
  periodStart: dateSchema,
  periodEnd: dateSchema,
  /** SHA-256 hex de canonicalReportJson(report). */
  reportHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** O próprio canonicalReportJson assinado, guardado como prova. */
  reportSnapshot: z.string().max(500_000),
  statement: z.string().min(1).max(500),
  signedAtUtc: utcSchema,
  localDatetime: localDateTimeSchema,
  timezone: z.string().min(1).max(64),
  utcOffset: z.number().int().min(-840).max(840),
});

export const workScheduleSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  /** 0=domingo ... 6=sábado */
  workDays: z.array(z.number().int().min(0).max(6)),
  expectedStart: timeSchema,
  expectedBreakStart: timeSchema,
  expectedBreakEnd: timeSchema,
  expectedEnd: timeSchema,
  timezone: z.string(),
  version: z.number().int(),
  effectiveFrom: dateSchema,
  /** Variações de até X min por marcação, somando até Y no dia, são desconsideradas. */
  tolerancePerPunchMinutes: z.number().int().min(0),
  toleranceDailyMinutes: z.number().int().min(0),
});

export const dayExceptionSchema = z.object({
  id: uuidSchema,
  date: dateSchema,
  kind: z.enum(['holiday', 'leave', 'day_off']),
  label: z.string(),
});

/**
 * Lançamentos que mexem no banco sem tirar a jornada do dia. partial: abona até `minutes` do débito
 * (atestado de algumas horas). compensation: folga paga com o banco, então o dia continua debitando.
 * Ficam fora de exceptions para as versões antigas do aplicativo continuarem sincronizando.
 */
export const allowanceSchema = z.object({
  id: uuidSchema,
  date: dateSchema,
  kind: z.enum(['partial', 'compensation']),
  label: z.string(),
  /** Só em partial. */
  minutes: z.number().int().nullable(),
});

export const companySchema = z.object({
  name: z.string(),
  document: z.string(),
  address: z.string(),
  /** Último dia do período. 15 => cartão de 16 a 15. 0 => último dia do mês. */
  closingDay: z.number().int().min(0).max(28),
});

export const userProfileSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  username: z.string(),
  registration: z.string(),
  jobTitle: z.string(),
  department: z.string(),
  admissionDate: dateSchema,
  /** Antes desta data não há cálculo (evita faltas retroativas). */
  trackingStartDate: dateSchema,
  /** Saldo do banco de horas trazido na implantação. */
  openingBankMinutes: z.number().int(),
});

/** Papéis além de colaborador, que todos têm. */
export const roleSchema = z.enum(['manager', 'hr']);

export const remoteConfigSchema = z.object({
  company: companySchema,
  user: userProfileSchema,
  schedules: z.array(workScheduleSchema),
  exceptions: z.array(dayExceptionSchema),
  allowances: z.array(allowanceSchema).default([]),
  /** Ausente em configurações guardadas antes de os papéis existirem. */
  roles: z.array(roleSchema).default([]),
  /** false: conta só de gestão, que não marca ponto nem assina cartão. */
  tracksTime: z.boolean().default(true),
});

// ---------- HTTP ----------

export const deviceInfoSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(200),
  platform: z.string().max(100),
  appVersion: z.string().max(50),
});

export const loginRequestSchema = z.object({
  // Sem conferir o formato: um usuário impossível é só um usuário que não existe.
  username: z.string().trim().toLowerCase().min(1).max(200),
  password: z.string().min(1).max(200),
  device: deviceInfoSchema,
});

/** Troca a senha e já entra. É o único uso que a senha inicial tem. */
export const passwordChangeSchema = loginRequestSchema.extend({
  newPassword: z.string().min(MIN_PASSWORD_LENGTH).max(200),
});

export const refreshRequestSchema = z.object({ refreshToken: z.string().min(1), deviceId: uuidSchema });

export const tokensSchema = z.object({ accessToken: z.string(), refreshToken: z.string() });

export const loginResponseSchema = tokensSchema.extend({
  user: userProfileSchema,
  /** secondary: já existe outro computador principal; a interface deve alertar. */
  deviceStatus: z.enum(['primary', 'secondary']),
});

export const syncOperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('time_entry'), payload: timeEntrySchema }),
  z.object({ kind: z.literal('adjustment_request'), payload: adjustmentRequestSchema }),
  z.object({ kind: z.literal('report_signature'), payload: reportSignatureSchema }),
]);

/** operations é unknown[] para que um item inválido seja rejeitado sozinho, sem derrubar o lote. */
export const pushRequestSchema = z.object({
  operations: z.array(z.unknown()).min(1).max(SYNC_BATCH_SIZE),
});

export const pushResultSchema = z.object({
  /** payload.id da operação. */
  id: z.string(),
  status: z.enum(['synced', 'conflict', 'rejected']),
  reason: z.string().nullable(),
  recordedAtServer: utcSchema.nullable(),
});
/** results na mesma ordem de operations. */
export const pushResponseSchema = z.object({ results: z.array(pushResultSchema) });

const serverMeta = { recordedAtServer: utcSchema, conflictReason: z.string().nullable() };
export const pullResponseSchema = z.object({
  serverTime: utcSchema,
  /** Opaco; enviar em ?cursor= na próxima chamada. */
  cursor: z.string(),
  hasMore: z.boolean(),
  config: remoteConfigSchema,
  entries: z.array(z.object({ entry: timeEntrySchema, ...serverMeta })),
  adjustments: z.array(z.object({ request: adjustmentRequestSchema, ...serverMeta })),
  signatures: z.array(z.object({ signature: reportSignatureSchema, ...serverMeta })),
});

export const apiErrorSchema = z.object({ code: z.string(), message: z.string() });
