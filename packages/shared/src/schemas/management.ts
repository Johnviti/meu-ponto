import { z } from 'zod';
import type { MonthlyReport } from '../rules/report.js';
import { formatCnpj, isCnpj } from '../rules/cnpj.js';
import { diffDays } from '../rules/dates.js';
import {
  adjustmentRequestSchema,
  allowanceSchema,
  companySchema,
  dateSchema,
  dayExceptionSchema,
  eventTypeSchema,
  localDateTimeSchema,
  referenceSchema,
  reportSignatureSchema,
  roleSchema,
  timeEntrySchema,
  timeSchema,
  usernameSchema,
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
    /** Horas do banco que vencem primeiro. */
    bankDue: z
      .object({ minutes: z.number().int(), deadline: dateSchema, lastDeadline: dateSchema })
      .nullable()
      .default(null),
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
  /** false nos já decididos. */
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
    /** Em justificativa aprovada: abonar as horas ou descontar do banco. */
    excused: z.boolean().optional(),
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

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Jornada como o RH informa. Intervalo de tamanho zero é jornada corrida. */
export const scheduleInputSchema = z
  .object({
    effectiveFrom: dateSchema,
    /** 0=domingo ... 6=sábado */
    workDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    expectedStart: timeSchema,
    expectedBreakStart: timeSchema,
    expectedBreakEnd: timeSchema,
    expectedEnd: timeSchema,
  })
  .refine(
    (s) => {
      const [start, breakStart, breakEnd, end] = [
        s.expectedStart,
        s.expectedBreakStart,
        s.expectedBreakEnd,
        s.expectedEnd,
      ].map(minutesOf) as [number, number, number, number];
      return start < end && start <= breakStart && breakStart <= breakEnd && breakEnd <= end;
    },
    {
      message: 'Os horários precisam estar em ordem: entrada, almoço, retorno e saída.',
      path: ['expectedEnd'],
    },
  );

export const profileInputSchema = z.object({
  name: z.string().trim().min(3).max(150),
  registration: z.string().trim().min(1).max(30),
  jobTitle: z.string().trim().max(100),
  department: z.string().trim().max(100),
  admissionDate: dateSchema,
  /** Antes desta data não há cálculo. Só muda enquanto a pessoa não tem registros. */
  trackingStartDate: dateSchema,
});

export const newPersonSchema = profileInputSchema.extend({
  username: usernameSchema,
  /** false: só gerencia; a jornada é ignorada. */
  tracksTime: z.boolean(),
  roles: z.array(roleSchema).max(2),
  managerId: uuidSchema.nullable(),
  schedule: scheduleInputSchema.nullable(),
});

/** A senha inicial, mostrada uma única vez a quem cadastrou. */
export const initialPasswordSchema = z.object({ username: z.string(), password: z.string() });

export const userStatusSchema = z.enum(['active', 'inactive']);

export const companyInputSchema = z.object({
  name: z.string().trim().min(2).max(200),
  document: z.string().refine(isCnpj, 'CNPJ inválido.').transform(formatCnpj),
  address: z.string().trim().min(5).max(300),
  closingDay: companySchema.shape.closingDay,
});

export const companyDetailsSchema = z.object({
  company: companySchema,
  /** false: ainda com os dados provisórios da instalação. */
  configured: z.boolean(),
  /** Mudar nome, CNPJ ou fechamento pede nova assinatura destes cartões. */
  signedCards: z.number().int(),
});

/** O que falta para o sistema estar pronto para uso; quem vê é o RH. */
export const setupSchema = z.object({
  company: z.boolean(),
  /** Matrícula de quem está logado. */
  ownProfile: z.boolean(),
  /** Jornada de quem está logado; true para quem não bate ponto. */
  ownSchedule: z.boolean(),
  /** Há algum feriado daqui para a frente. */
  holidays: z.boolean(),
  /** Há mais alguém cadastrado. */
  people: z.boolean(),
});

/** Dias seguidos sem jornada. userId nulo: vale para todos. */
export const absenceDaysSchema = z.object({
  userId: uuidSchema.nullable(),
  from: dateSchema,
  to: dateSchema,
});
export const absenceSchema = absenceDaysSchema.extend({
  kind: z.enum([...dayExceptionSchema.shape.kind.options, ...allowanceSchema.shape.kind.options]),
  label: z.string(),
  /** Horas abonadas, só em partial. */
  minutes: z.number().int().min(1).max(1440).nullable().default(null),
});
export const newAbsenceSchema = absenceSchema
  .extend({ label: z.string().trim().min(2).max(60) })
  .refine((a) => a.to >= a.from, {
    message: 'A data final vem antes da inicial.',
    path: ['to'],
  })
  .refine((a) => diffDays(a.from, a.to) <= 366, {
    message: 'Intervalo maior que um ano. Confira as datas.',
    path: ['to'],
  })
  .refine(
    (a) =>
      a.kind === 'day_off' ||
      a.kind === 'compensation' ||
      (a.kind === 'holiday') === (a.userId === null),
    { message: 'Feriado vale para todos; férias e afastamentos, para uma pessoa.', path: ['userId'] },
  )
  .refine((a) => (a.kind === 'partial') === (a.minutes !== null), {
    message: 'Informe quantas horas serão abonadas.',
    path: ['minutes'],
  })
  .refine((a) => a.kind !== 'partial' || a.from === a.to, {
    message: 'O abono de horas é lançado um dia por vez.',
    path: ['to'],
  });

export const yearSchema = z.coerce.number().int().min(2000).max(2100);
export const calendarSchema = z.object({
  /** Tudo que cai no ano, mesmo que comece antes ou termine depois. */
  items: z.array(absenceSchema.extend({ name: z.string().nullable(), self: z.boolean() })),
});

export const staffSchema = z.object({
  people: z.array(
    personSchema.extend({
      username: z.string(),
      status: userStatusSchema,
      roles: z.array(roleSchema),
      managerId: uuidSchema.nullable(),
      tracksTime: z.boolean(),
      admissionDate: dateSchema,
      trackingStartDate: dateSchema,
      /** A que vale hoje ou, se ainda não começou, a primeira que vai valer. null: falta definir. */
      schedule: scheduleInputSchema.nullable(),
      /** Já marcou, pediu ajuste ou assinou. Antes disso a própria pessoa do RH pode acertar o seu cadastro. */
      hasRecords: z.boolean(),
      /** Mudar nome, matrícula, cargo, área ou admissão pede nova assinatura destes cartões. */
      signedCards: z.number().int(),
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
