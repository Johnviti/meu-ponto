import { z } from 'zod';
import type { MonthlyReport } from '../rules/report.js';
import {
  adjustmentRequestSchema,
  dateSchema,
  eventTypeSchema,
  localDateTimeSchema,
  referenceSchema,
  reportSignatureSchema,
  roleSchema,
  timeEntrySchema,
  utcSchema,
  uuidSchema,
} from './index.js';

/** Visões de gestor e de RH. São as mesmas consultas; muda quem aparece nelas. */

/** team: só quem responde diretamente ao gestor. hr: todos. */
export const managementScopeSchema = z.enum(['team', 'hr']);

export const personSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  registration: z.string(),
  jobTitle: z.string(),
  department: z.string(),
});

/** Solicitações que a pessoa pode decidir em cada visão; null quando ela não tem o papel. */
export const pendingCountSchema = z.object({
  team: z.number().int().nullable(),
  hr: z.number().int().nullable(),
});

export const situationSchema = z.enum(['working', 'on_break', 'finished', 'not_started', 'off']);

export const overviewPersonSchema = personSchema.extend({
  managerName: z.string().nullable(),
  /** O próprio usuário, que o RH também vê na lista. */
  self: z.boolean(),
  today: z.object({
    date: dateSchema,
    situation: situationSchema,
    /** Não marcou a entrada e já passou da tolerância. */
    late: z.boolean(),
    /** Feriado, férias ou folga. */
    exception: z.string().nullable(),
    expectedStart: z.string().nullable(),
    /** Marcações que valem, na ordem. */
    marks: z.array(z.object({ eventType: eventTypeSchema, localDatetime: localDateTimeSchema })),
  }),
  period: z.object({
    workedMinutes: z.number().int(),
    expectedMinutes: z.number().int(),
    bankMinutes: z.number().int(),
    inconsistentDays: z.number().int(),
    absences: z.number().int(),
  }),
  pendingAdjustments: z.number().int(),
  /** Quem está sem internet só aparece depois de sincronizar. */
  lastSyncAt: utcSchema.nullable(),
});

export const overviewSchema = z.object({
  generatedAt: utcSchema,
  /** Período em curso. */
  reference: referenceSchema,
  periodStart: dateSchema,
  periodEnd: dateSchema,
  people: z.array(overviewPersonSchema),
});

/** not_applicable: o controle da pessoa começou depois do período. */
export const cardStatusSchema = z.enum([
  'open',
  'not_applicable',
  'awaiting_signature',
  'signed',
  'outdated',
]);

export const cardsSchema = z.object({
  reference: referenceSchema,
  periodStart: dateSchema,
  periodEnd: dateSchema,
  /** Período em curso; o seletor vai até ele. */
  currentReference: referenceSchema,
  people: z.array(
    personSchema.extend({
      status: cardStatusSchema,
      detail: z.string(),
      signedAt: utcSchema.nullable(),
      /** Marcações do período que pedem conferência. */
      suspicious: z.number().int(),
    }),
  ),
});

export const personCardSchema = z.object({
  person: personSchema,
  status: cardStatusSchema.exclude(['not_applicable']),
  // Montado pelo mesmo buildMonthlyReport do aplicativo; conferir campo a campo repetiria os tipos.
  report: z.custom<MonthlyReport>((value) => {
    const report = value as Partial<MonthlyReport> | null;
    return !!report && Array.isArray(report.days) && !!report.period && !!report.bank;
  }),
  signature: reportSignatureSchema.nullable(),
  firstReference: referenceSchema,
  currentReference: referenceSchema,
});

export const managedAdjustmentSchema = z.object({
  request: adjustmentRequestSchema,
  person: personSchema,
  /** Marcação que o pedido corrige ou anula, como está gravada. */
  target: timeEntrySchema.nullable(),
  /** Tudo que está gravado no dia, para comparar com o pedido. */
  day: z.array(timeEntrySchema),
  deviceName: z.string(),
  receivedAt: utcSchema,
  /** false nos próprios pedidos e nos já decididos. */
  canDecide: z.boolean(),
});

export const managedAdjustmentsSchema = z.object({
  items: z.array(managedAdjustmentSchema),
  /** Há mais do que coube nesta resposta. */
  hasMore: z.boolean(),
});

export const adjustmentListSchema = z.enum(['pending', 'decided']);

export const decisionRequestSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    note: z.string().trim().max(500).default(''),
  })
  .refine((v) => v.decision === 'approved' || v.note.length >= 5, {
    message: 'Explique o motivo da recusa com pelo menos 5 caracteres.',
    path: ['note'],
  });

export const suspiciousEntrySchema = z.object({
  id: uuidSchema,
  person: personSchema,
  workDate: dateSchema,
  eventType: eventTypeSchema,
  localDatetime: localDateTimeSchema,
  receivedAt: utcSchema,
  reasons: z.array(z.string()),
  /** Ainda vale no cálculo; false se já foi anulada ou substituída. */
  valid: z.boolean(),
  canVoid: z.boolean(),
});
export const suspiciousEntriesSchema = z.object({
  periodStart: dateSchema,
  periodEnd: dateSchema,
  items: z.array(suspiciousEntrySchema),
});

export const voidRequestSchema = z.object({ reason: z.string().trim().min(5).max(500) });

export const staffSchema = z.object({
  people: z.array(
    personSchema.extend({
      username: z.string(),
      status: z.enum(['active', 'inactive']),
      roles: z.array(roleSchema),
      managerId: uuidSchema.nullable(),
      tracksTime: z.boolean(),
      /** Ex.: "08:00-17:00"; null quando falta definir. */
      schedule: z.string().nullable(),
      lastSyncAt: utcSchema.nullable(),
      self: z.boolean(),
    }),
  ),
});

export const accessRequestSchema = z.object({
  roles: z.array(roleSchema).max(2),
  managerId: uuidSchema.nullable(),
});

export const doneSchema = z.object({ ok: z.literal(true) });
