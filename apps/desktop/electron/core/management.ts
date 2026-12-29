import {
  absenceDaysSchema,
  accessRequestSchema,
  adjustmentListSchema,
  calendarSchema,
  cardsSchema,
  companyDetailsSchema,
  companyInputSchema,
  decisionRequestSchema,
  doneSchema,
  initialPasswordSchema,
  managedAdjustmentsSchema,
  managementScopeSchema,
  newAbsenceSchema,
  newAdjustmentSchema,
  newPersonSchema,
  overviewSchema,
  pendingCountSchema,
  personCardSchema,
  profileInputSchema,
  referenceSchema,
  scheduleInputSchema,
  setupSchema,
  staffSchema,
  suspiciousEntriesSchema,
  userStatusSchema,
  uuidSchema,
  voidRequestSchema,
  yearSchema,
} from '@meuponto/shared';
import { z } from 'zod';
import { ApiError, type ApiClient } from './api-client';
import { AppFailure } from './errors';
import type { SessionService } from './session';

const scoped = z.strictObject({ scope: managementScopeSchema });

export const managementInputs = {
  scoped,
  cards: scoped.extend({ reference: referenceSchema }),
  card: scoped.extend({ userId: uuidSchema, reference: referenceSchema.optional() }),
  adjustments: scoped.extend({ list: adjustmentListSchema }),
  decide: scoped.extend({ id: uuidSchema, answer: decisionRequestSchema }),
  suspicious: z.strictObject({ reference: referenceSchema }),
  voidEntry: z.strictObject({ id: uuidSchema, ...voidRequestSchema.shape }),
  setAccess: z.strictObject({ userId: uuidSchema, access: accessRequestSchema }),
  person: z.strictObject({ userId: uuidSchema }),
  saveCompany: companyInputSchema,
  createPerson: newPersonSchema,
  updatePerson: z.strictObject({ userId: uuidSchema, profile: profileInputSchema }),
  setSchedule: z.strictObject({ userId: uuidSchema, schedule: scheduleInputSchema }),
  setStatus: z.strictObject({ userId: uuidSchema, status: userStatusSchema }),
  year: z.strictObject({ year: yearSchema }),
  addAbsence: newAbsenceSchema,
  removeAbsence: absenceDaysSchema,
  adjustDay: z.strictObject({ userId: uuidSchema, adjustment: newAdjustmentSchema }),
};
type Input<K extends keyof typeof managementInputs> = z.output<(typeof managementInputs)[K]>;

/**
 * Visões de gestor e RH: tudo vem do servidor na hora e nada fica guardado neste computador, que pode
 * ser compartilhado. Marcar o próprio ponto não passa por aqui e segue funcionando sem internet.
 */
export class ManagementService {
  /** Uma decisão pode ser sobre alguém que também usa este computador, e o papel pode ter mudado. */
  onStale: () => void = () => {};

  constructor(
    private readonly api: ApiClient,
    private readonly session: SessionService,
  ) {}

  pending = () => this.call('pending', pendingCountSchema);
  overview = ({ scope }: Input<'scoped'>) => this.call(`${scope}/overview`, overviewSchema);
  cards = ({ scope, reference }: Input<'cards'>) =>
    this.call(`${scope}/cards?reference=${reference}`, cardsSchema);
  card = ({ scope, userId, reference }: Input<'card'>) =>
    this.call(
      `${scope}/people/${userId}/card${reference ? `?reference=${reference}` : ''}`,
      personCardSchema,
    );
  adjustments = ({ scope, list }: Input<'adjustments'>) =>
    this.call(`${scope}/adjustments?list=${list}`, managedAdjustmentsSchema);
  decide = ({ scope, id, answer }: Input<'decide'>) =>
    this.send(`${scope}/adjustments/${id}/decision`, answer);
  suspicious = ({ reference }: Input<'suspicious'>) =>
    this.call(`hr/suspicious?reference=${reference}`, suspiciousEntriesSchema);
  voidEntry = ({ id, reason }: Input<'voidEntry'>) =>
    this.send(`hr/entries/${id}/void`, { reason });
  staff = () => this.call('hr/staff', staffSchema);
  setAccess = ({ userId, access }: Input<'setAccess'>) =>
    this.send(`hr/staff/${userId}/access`, access);

  getSetup = () => this.call('hr/setup', setupSchema);
  getCompany = () => this.call('hr/company', companyDetailsSchema);
  saveCompany = (company: Input<'saveCompany'>) => this.register('hr/company', company);
  createPerson = (person: Input<'createPerson'>) =>
    this.call('hr/staff', initialPasswordSchema, person);
  updatePerson = ({ userId, profile }: Input<'updatePerson'>) =>
    this.register(`hr/staff/${userId}/profile`, profile);
  setSchedule = ({ userId, schedule }: Input<'setSchedule'>) =>
    this.register(`hr/staff/${userId}/schedule`, schedule);
  resetPassword = ({ userId }: Input<'person'>) =>
    this.call(`hr/staff/${userId}/password`, initialPasswordSchema, {});
  setStatus = ({ userId, status }: Input<'setStatus'>) =>
    this.send(`hr/staff/${userId}/status`, { status });

  getCalendar = ({ year }: Input<'year'>) => this.call(`hr/calendar?year=${year}`, calendarSchema);
  addAbsence = (absence: Input<'addAbsence'>) => this.register('hr/calendar', absence);
  removeAbsence = (days: Input<'removeAbsence'>) => this.register('hr/calendar/remove', days);
  addNationalHolidays = ({ year }: Input<'year'>) =>
    this.register('hr/calendar/national', { year });

  adjustDay = ({ userId, adjustment }: Input<'adjustDay'>) =>
    this.register(`hr/people/${userId}/adjustments`, adjustment);

  /** Pode ser sobre quem está logado: a mudança precisa chegar logo a este computador. */
  private async register(path: string, body: unknown): Promise<null> {
    await this.send(path, body);
    this.onStale();
    return null;
  }

  private async send(path: string, body: unknown): Promise<null> {
    await this.call(path, doneSchema, body);
    return null;
  }

  private async call<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const session = this.session.require();
    try {
      const data = await this.session.authorized(session, (accessToken) =>
        this.api.request(`${session.apiUrl}/management/${path}`, { accessToken, schema, body }),
      );
      // Saiu ou trocou de conta durante a espera: a resposta é de outra pessoa.
      if (!this.session.isCurrent(session))
        throw new AppFailure('UNAUTHENTICATED', 'Entre para continuar.');
      return data;
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) this.onStale();
      throw failure(error);
    }
  }
}

function failure(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  const { status, message } = error;
  if (status === null)
    return new AppFailure(
      'OFFLINE',
      'Sem conexão com o servidor. Esta área precisa de internet; marcar o ponto, não.',
    );
  if (status === 401)
    return new AppFailure('REAUTH', 'Sua sessão no servidor venceu. Entre novamente para ver.');
  if (status === 403) return new AppFailure('FORBIDDEN', message);
  if (status >= 400 && status < 500) return new AppFailure('VALIDATION', message);
  return new AppFailure('INTERNAL', message);
}
