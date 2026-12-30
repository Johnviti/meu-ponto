import {
  buildMonthlyReport,
  effectiveEntries,
  journeyState,
  nationalHolidays,
  periodForDate,
  SIGNATURE_STATEMENT,
  shiftReference,
  timeToMinutes,
  type AdjustmentRequest,
  type Calendar,
  type CardStatus,
  type EventType,
  type ManagementScope,
  type Person,
  type RemoteConfig,
  type ReportSignature,
  type Role,
  type ScheduleInput,
  type Situation,
  type TimeEntry,
} from '@meuponto/shared';
import type { ErrorCode, MeuPontoApi, Result } from './api';

/** Equipe fictícia para ver as telas de gestor e RH no navegador (?cenario=gestor,rh). */

type Management = MeuPontoApi['management'];
interface Context {
  config: RemoteConfig;
  roles: Role[];
  nowLocal: () => string;
  offline: boolean;
  empty: boolean;
  /** ?cenario=configurar: a primeira pessoa do RH acabou de entrar, e nada foi cadastrado. */
  fresh: boolean;
  seed: (shift: number) => { entries: TimeEntry[]; adjustments: AdjustmentRequest[] };
  entryAt: (date: string, type: EventType, time: string, extra?: Partial<TimeEntry>) => TimeEntry;
  requestFor: (
    date: string,
    extra: Partial<AdjustmentRequest> & Pick<AdjustmentRequest, 'kind' | 'reason'>,
  ) => AdjustmentRequest;
  guarded: <T>(run: () => Promise<Result<T>>) => Promise<Result<T>>;
  ok: <T>(data: T) => Result<T>;
  fail: (code: ErrorCode, message: string) => Result<never>;
}

interface Member {
  person: Person;
  roles: Role[];
  managerId: string | null;
  entries: TimeEntry[];
  adjustments: AdjustmentRequest[];
  signed: boolean;
  username: string;
  active: boolean;
  tracksTime: boolean;
  admissionDate: string;
  trackingStartDate: string;
  schedule: ScheduleInput | null;
  /** Cadastrada durante a demonstração: aparece só no cadastro, sem ponto fictício. */
  isNew: boolean;
}

const MOCK_SCHEDULE: ScheduleInput = {
  effectiveFrom: '2026-01-05',
  workDays: [1, 2, 3, 4, 5],
  expectedStart: '08:00',
  expectedBreakStart: '12:00',
  expectedBreakEnd: '13:00',
  expectedEnd: '17:00',
};
const mockPassword = () => `demo${Math.random().toString(36).slice(2, 3)}-inicial`;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HR = uuid(1);
const OTHER_MANAGER = uuid(2);

/** Nome, cargo, área, responde a quem usa o aplicativo?, marcações de hoje, assinou o último cartão? */
const PEOPLE: [string, string, string, boolean, string[], boolean][] = [
  ['Helena Duarte Pires', 'Coordenadora de Pessoas', 'Recursos Humanos', false, ['08:10'], true],
  ['Otávio Lins Moreira', 'Gerente Comercial', 'Comercial', false, ['07:55'], true],
  ['Caio Ferraz Nogueira', 'Desenvolvedor', 'Tecnologia', true, ['08:03'], true],
  ['Lívia Sampaio Torres', 'Designer de Produto', 'Tecnologia', true, ['07:58', '12:01'], false],
  ['Bruno Teles Carvalho', 'Analista de Suporte', 'Tecnologia', true, [], false],
  [
    'Maria Antônia de Albuquerque Vasconcelos',
    'Especialista em Infraestrutura e Segurança',
    'Tecnologia',
    true,
    ['06:58', '11:00', '12:00', '16:02'],
    true,
  ],
  ['Igor Mendes Rocha', 'Executivo de Vendas', 'Comercial', false, ['08:00'], false],
  ['Sofia Prado Lemos', 'Assistente Comercial', 'Comercial', false, [], true],
];

export function createMockManagement(context: Context): Management {
  const { config, nowLocal, entryAt, requestFor, guarded, ok, fail } = context;
  const me = config.user;
  const today = () => nowLocal().slice(0, 10);
  const TYPES: EventType[] = ['clock_in', 'break_start', 'break_end', 'clock_out'];

  const registry = {
    active: true,
    tracksTime: true,
    admissionDate: '2025-03-10',
    trackingStartDate: '2025-03-10',
    isNew: false,
  };
  const holiday = (date: string, label: string): Calendar['items'][number] => ({
    ...{ userId: null, name: null, self: false },
    ...{ from: date, to: date, kind: 'holiday', label, minutes: null },
  });
  let calendar: Calendar['items'] = context.fresh
    ? []
    : config.exceptions.filter((e) => e.kind === 'holiday').map((e) => holiday(e.date, e.label));
  let company = config.company;
  let configured = !context.fresh;
  const members: Member[] = PEOPLE.map(([name, jobTitle, department, mine, marks, signed], i) => {
    const { entries, adjustments } = context.seed(i + 1);
    marks
      .filter((time) => timeToMinutes(time) <= timeToMinutes(nowLocal().slice(11, 16)))
      .forEach((time, k) => entries.push(entryAt(today(), TYPES[k]!, time)));
    return {
      person: {
        id: uuid(i + 1),
        name,
        jobTitle,
        department,
        registration: String(200 + i * 7).padStart(6, '0'),
      },
      roles: uuid(i + 1) === HR ? ['hr'] : uuid(i + 1) === OTHER_MANAGER ? ['manager'] : [],
      managerId: mine ? me.id : i > 1 ? OTHER_MANAGER : null,
      entries,
      adjustments,
      signed,
      ...registry,
      username: `pessoa${i + 1}`,
      schedule: name.startsWith('Igor') ? null : MOCK_SCHEDULE,
    };
  });
  const self: Member = {
    person: me,
    roles: context.roles,
    managerId: HR,
    ...context.seed(0),
    signed: true,
    ...registry,
    username: me.username,
    tracksTime: config.tracksTime,
    schedule: MOCK_SCHEDULE,
  };
  if (context.fresh) {
    self.person = { ...me, registration: '', jobTitle: '', department: '' };
    self.schedule = null;
    self.managerId = null;
  }
  members.push(self);

  // Um pedido de cada tipo esperando decisão.
  const startedOn = today();
  const lastDay = (m: Member) => m.entries.filter((e) => e.workDate < startedOn).at(-1)!.workDate;
  const on = (m: Member, type: EventType) =>
    m.entries.find((e) => e.workDate === lastDay(m) && e.eventType === type)!;
  const [, , caio, livia, bruno, , igor] = members as [
    Member,
    Member,
    Member,
    Member,
    Member,
    Member,
    Member,
  ];
  const ask = (
    m: Member,
    kind: AdjustmentRequest['kind'],
    reason: string,
    extra: Partial<AdjustmentRequest> = {},
  ) => m.adjustments.push(requestFor(lastDay(m), { kind, reason, ...extra }));
  ask(caio, 'correction', 'Comecei em uma reunião e só abri o aplicativo depois.', {
    timeEntryId: on(caio, 'clock_in').id,
    requestedLocalDatetime: `${lastDay(caio)}T07:45:00`,
  });
  ask(livia, 'justification', 'Consulta médica no fim da tarde, com atestado entregue.');
  const lost = on(bruno, 'clock_out');
  bruno.entries.splice(bruno.entries.indexOf(lost), 1);
  ask(bruno, 'inclusion', 'A internet caiu e desliguei o computador sem encerrar o expediente.', {
    eventType: 'clock_out',
    requestedLocalDatetime: `${lastDay(bruno)}T17:05:00`,
  });
  ask(igor, 'removal', 'Cliquei duas vezes por engano.', { timeEntryId: on(igor, 'clock_in').id });
  ask(self, 'justification', 'Audiência como testemunha, com declaração.');

  const inScope = (scope: ManagementScope) =>
    members.filter((m) =>
      m.isNew || context.fresh || (m === self && !config.tracksTime)
        ? false
        : scope === 'hr'
          ? true
          : m.person.id !== me.id && m.managerId === me.id && !context.empty,
    );
  const reportOf = (m: Member, reference: string) =>
    buildMonthlyReport({
      reference,
      config: { ...config, user: { ...me, ...m.person } },
      entries: m.entries,
      adjustments: m.adjustments,
      today: today(),
      nowLocal: nowLocal(),
    });
  const currentReference = () => periodForDate(today(), config.company.closingDay).reference;
  const firstReference = periodForDate(me.trackingStartDate, config.company.closingDay).reference;
  const statusOf = (m: Member, reference: string): CardStatus => {
    if (reference < firstReference) return 'not_applicable';
    if (reference >= currentReference()) return 'open';
    if (reference < shiftReference(currentReference(), -1)) return 'signed';
    if (m === igor) return 'outdated';
    return m.signed ? 'signed' : 'awaiting_signature';
  };
  const signedAt = (reference: string) => `${reference}-16T12:12:40.000Z`;

  /** Como no servidor: sem papel, sem internet ou fora da equipe não há resposta. */
  const allowed = <T>(scope: ManagementScope, run: () => Result<T>) =>
    guarded(async () => {
      if (context.offline)
        return fail(
          'OFFLINE',
          'Sem conexão com o servidor. Esta área precisa de internet; marcar o ponto, não.',
        );
      if (!context.roles.includes(scope === 'hr' ? 'hr' : 'manager'))
        return fail('FORBIDDEN', 'Você não tem acesso a esta área.');
      return run();
    });
  const notFound = () => fail('VALIDATION', 'Não encontramos este registro.');
  const changing = <T>(userId: string, run: (member: Member) => Result<T>) =>
    allowed('hr', () => {
      const member = members.find((m) => m.person.id === userId);
      return member ? run(member) : notFound();
    });

  const suspicious = (m: Member) =>
    m === caio || m === self
      ? m.entries.filter(
          (e) => e.workDate === lastDay(m) && e.eventType === 'clock_in' && e.source === 'manual',
        )
      : [];

  return {
    pending: () =>
      guarded(async () => {
        if (context.offline) return fail('OFFLINE', 'Sem conexão com o servidor.');
        const count = (scope: ManagementScope) =>
          inScope(scope)
            .flatMap((m) => m.adjustments)
            .filter((a) => a.status === 'pending').length;
        return ok({
          team: context.roles.includes('manager') ? count('team') : null,
          hr: context.roles.includes('hr') ? count('hr') : null,
        });
      }),
    overview: ({ scope }) =>
      allowed(scope, () => {
        const reference = currentReference();
        const { start, end } = reportOf(self, reference).period;
        return ok({
          generatedAt: new Date().toISOString(),
          reference,
          periodStart: start,
          periodEnd: end,
          people: inScope(scope).map((m) => {
            const { totals, bank, days, bankDue } = reportOf(m, reference);
            const marks = effectiveEntries(m.entries.filter((e) => e.workDate === today()));
            const away = m.person.name.startsWith('Sofia');
            const state = journeyState(marks);
            const situation: Situation = away ? 'off' : state === 'closed' ? 'finished' : state;
            return {
              ...m.person,
              managerName: members.find((x) => x.person.id === m.managerId)?.person.name ?? null,
              self: m === self,
              today: {
                date: today(),
                situation,
                late: situation === 'not_started' && nowLocal().slice(11, 16) > '08:05',
                exception: away ? 'Férias' : null,
                expectedStart: '08:00',
                marks: marks.map(({ eventType, localDatetime }) => ({ eventType, localDatetime })),
              },
              period: {
                workedMinutes: totals.workedMinutes,
                expectedMinutes: totals.expectedMinutes,
                bankMinutes: bank.finalMinutes,
                inconsistentDays: days.filter((d) => d.status === 'inconsistent').length,
                absences: totals.absences,
                bankDue,
              },
              pendingAdjustments: m.adjustments.filter((a) => a.status === 'pending').length,
              lastSyncAt: new Date(Date.now() - 9 * 60_000).toISOString(),
            };
          }),
        });
      }),
    cards: ({ scope, reference }) =>
      allowed(scope, () => {
        const { start, end } = reportOf(self, reference).period;
        return ok({
          reference,
          periodStart: start,
          periodEnd: end,
          currentReference: currentReference(),
          people: inScope(scope).map((m) => {
            const status = statusOf(m, reference);
            const details: Partial<Record<CardStatus, string>> = {
              open: 'o período ainda não terminou',
              not_applicable: 'o controle começou depois deste período',
              outdated: 'dia 10/12/2026',
            };
            return {
              ...m.person,
              status,
              detail: details[status] ?? '',
              signedAt: status === 'signed' || status === 'outdated' ? signedAt(reference) : null,
              suspicious: suspicious(m).filter((e) => e.workDate >= start && e.workDate <= end)
                .length,
            };
          }),
        });
      }),
    card: ({ scope, userId, reference = currentReference() }) =>
      allowed(scope, () => {
        const member = inScope(scope).find((m) => m.person.id === userId);
        const status = member && statusOf(member, reference);
        if (!member || !status || status === 'not_applicable') return notFound();
        const report = reportOf(member, reference);
        const signature: ReportSignature | null =
          status === 'signed' || status === 'outdated'
            ? {
                id: uuid(900),
                userId,
                deviceId: uuid(901),
                reference,
                periodStart: report.period.start,
                periodEnd: report.period.end,
                reportHash: 'a3f1'.repeat(16),
                reportSnapshot: '{}',
                statement: SIGNATURE_STATEMENT,
                signedAtUtc: signedAt(reference),
                localDatetime: `${reference}-16T09:12:40`,
                timezone: 'America/Sao_Paulo',
                utcOffset: -180,
              }
            : null;
        return ok({
          person: member.person,
          status,
          report,
          signature,
          firstReference,
          currentReference: currentReference(),
        });
      }),
    exportCardPdf: ({ scope }) => allowed(scope, () => fail('CANCELLED', 'Cancelado.')),
    exportTeamPdf: ({ scope }) => allowed(scope, () => fail('CANCELLED', 'Cancelado.')),
    adjustments: ({ scope, list }) =>
      allowed(scope, () => {
        const items = inScope(scope).flatMap((m) =>
          m.adjustments
            .filter((a) => (a.status === 'pending') === (list === 'pending'))
            .map((request) => ({
              request,
              person: m.person,
              target: m.entries.find((e) => e.id === request.timeEntryId) ?? null,
              day: m.entries.filter((e) => e.workDate === request.workDate),
              deviceName: 'NOTE-EXEMPLO',
              receivedAt: request.createdAt,
              canDecide: request.status === 'pending',
            })),
        );
        return ok({ items, hasMore: false });
      }),
    decide: ({ scope, id, answer }) =>
      allowed(scope, () => {
        const member = inScope(scope).find((m) => m.adjustments.some((a) => a.id === id));
        const index = member?.adjustments.findIndex((a) => a.id === id) ?? -1;
        const request = member?.adjustments[index];
        if (!member || !request) return notFound();
        if (request.status !== 'pending')
          return fail('VALIDATION', 'Esta solicitação já foi decidida.');
        const reviewedAt = new Date().toISOString();
        member.adjustments[index] = {
          ...request,
          status: answer.decision,
          excused: answer.excused ?? null,
          reviewedBy: me.name,
          reviewedAt,
          reviewNote: answer.note || null,
        };
        const target = member.entries.find((e) => e.id === request.timeEntryId);
        const type = target?.eventType ?? request.eventType;
        if (answer.decision === 'approved' && request.kind !== 'justification' && type)
          member.entries.push(
            entryAt(
              request.workDate,
              type,
              request.requestedLocalDatetime ?? target!.localDatetime,
              {
                source: 'adjustment',
                adjustsEntryId: target?.id ?? null,
                isVoid: request.kind === 'removal',
                createdAt: reviewedAt,
              },
            ),
          );
        return ok(null);
      }),
    adjustDay: ({ userId, adjustment }) =>
      changing(userId, (m) => {
        const target =
          'timeEntryId' in adjustment
            ? m.entries.find((e) => e.id === adjustment.timeEntryId)
            : undefined;
        const workDate = 'workDate' in adjustment ? adjustment.workDate : target!.workDate;
        const type =
          adjustment.kind === 'inclusion' ? adjustment.eventType : (target?.eventType ?? null);
        const local =
          'requestedTime' in adjustment ? `${workDate}T${adjustment.requestedTime}:00` : null;
        const at = new Date().toISOString();
        m.adjustments.push(
          requestFor(workDate, {
            kind: adjustment.kind,
            reason: adjustment.reason,
            timeEntryId: target?.id ?? null,
            eventType: type,
            requestedLocalDatetime: local,
            status: 'approved',
            reviewedBy: me.name,
            reviewedAt: at,
            reviewNote: 'Ajuste lançado pelo RH.',
          }),
        );
        if (type && adjustment.kind !== 'justification')
          m.entries.push(
            entryAt(workDate, type, local ?? target!.localDatetime, {
              source: 'adjustment',
              adjustsEntryId: target?.id ?? null,
              isVoid: adjustment.kind === 'removal',
              createdAt: at,
            }),
          );
        return ok(null);
      }),
    suspicious: ({ reference }) =>
      allowed('hr', () => {
        const { start, end } = reportOf(self, reference).period;
        const items = members.flatMap((m) =>
          suspicious(m)
            .filter((e) => e.workDate >= start && e.workDate <= end)
            .map((e) => {
              const valid = effectiveEntries(m.entries).some((x) => x.id === e.id);
              return {
                id: e.id,
                person: m.person,
                workDate: e.workDate,
                eventType: e.eventType,
                localDatetime: e.localDatetime,
                receivedAt: new Date(Date.parse(e.createdAt) + 30 * 3_600_000).toISOString(),
                reasons: [
                  'Relógio do computador foi alterado',
                  'Chegou com mais de um dia de atraso',
                ],
                valid,
                canVoid: valid,
              };
            }),
        );
        return ok({ periodStart: start, periodEnd: end, items });
      }),
    voidEntry: ({ id }) =>
      allowed('hr', () => {
        const member = members.find((m) => m.entries.some((e) => e.id === id));
        const target = member?.entries.find((e) => e.id === id);
        if (!member || !target) return notFound();
        member.entries.push(
          entryAt(target.workDate, target.eventType, target.localDatetime, {
            source: 'adjustment',
            adjustsEntryId: id,
            isVoid: true,
            createdAt: new Date().toISOString(),
          }),
        );
        return ok(null);
      }),
    staff: () =>
      allowed('hr', () =>
        ok({
          people: (context.fresh ? members.filter((m) => m === self || m.isNew) : members).map(
            (m) => ({
              ...m.person,
              username: m.username,
              status: m.active ? ('active' as const) : ('inactive' as const),
              roles: m.roles,
              managerId: m.managerId,
              tracksTime: m.tracksTime,
              admissionDate: m.admissionDate,
              trackingStartDate: m.trackingStartDate,
              schedule: m.schedule,
              hasRecords: !m.isNew && !context.fresh,
              signedCards: m.isNew || context.fresh || !m.signed ? 0 : 3,
              lastSyncAt: null,
              self: m === self,
            }),
          ),
        }),
      ),
    setAccess: ({ userId, access }) =>
      allowed('hr', () => {
        const member = members.find((m) => m.person.id === userId);
        if (!member) return notFound();
        if (
          !access.roles.includes('manager') &&
          members.some((m) => m.managerId === member.person.id)
        )
          return fail(
            'VALIDATION',
            'Esta pessoa ainda é gestora de alguém. Mude o gestor da equipe antes.',
          );
        member.roles = access.roles;
        member.managerId = access.managerId;
        return ok(null);
      }),
    getSetup: () =>
      allowed('hr', () =>
        ok({
          company: configured,
          ownProfile: self.person.registration !== '',
          ownSchedule: !self.tracksTime || self.schedule !== null,
          holidays: calendar.some((i) => i.kind === 'holiday' && i.from >= today()),
          people: !context.fresh || members.some((m) => m.isNew),
        }),
      ),
    getCompany: () =>
      allowed('hr', () => ok({ company, configured, signedCards: context.fresh ? 0 : 12 })),
    saveCompany: (input) =>
      allowed('hr', () => {
        company = input;
        configured = true;
        return ok(null);
      }),
    createPerson: (input) =>
      allowed('hr', () => {
        if (members.some((m) => m.username === input.username))
          return fail('VALIDATION', `Já existe uma pessoa com o usuário ${input.username}.`);
        const { name, registration, jobTitle, department } = input;
        members.push({
          person: { id: uuid(100 + members.length), name, registration, jobTitle, department },
          roles: input.roles,
          managerId: input.managerId,
          entries: [],
          adjustments: [],
          signed: false,
          username: input.username,
          active: true,
          tracksTime: input.tracksTime,
          admissionDate: input.admissionDate,
          trackingStartDate: input.trackingStartDate,
          schedule: input.tracksTime ? input.schedule : null,
          isNew: true,
        });
        return ok({ username: input.username, password: mockPassword() });
      }),
    updatePerson: ({ userId, profile }) =>
      changing(userId, (m) => {
        const { admissionDate, trackingStartDate, ...person } = profile;
        m.person = { ...m.person, ...person };
        Object.assign(m, { admissionDate, trackingStartDate });
        return ok(null);
      }),
    setSchedule: ({ userId, schedule }) =>
      changing(userId, (m) => {
        m.schedule = schedule;
        return ok(null);
      }),
    resetPassword: ({ userId }) =>
      changing(userId, (m) => ok({ username: m.username, password: mockPassword() })),
    setStatus: ({ userId, status }) =>
      changing(userId, (m) => {
        m.active = status === 'active';
        return ok(null);
      }),
    getCalendar: ({ year }) =>
      allowed('hr', () =>
        ok({
          items: calendar
            .filter((i) => i.from <= `${year}-12-31` && i.to >= `${year}-01-01`)
            .sort((a, b) => a.from.localeCompare(b.from)),
        }),
      ),
    addAbsence: (input) =>
      allowed('hr', () => {
        const taken = calendar.find(
          (i) => i.userId === input.userId && i.from <= input.to && i.to >= input.from,
        );
        if (taken) return fail('VALIDATION', `Esses dias já estão como "${taken.label}".`);
        const name = members.find((m) => m.person.id === input.userId)?.person.name ?? null;
        calendar.push({ ...input, name, self: false });
        return ok(null);
      }),
    removeAbsence: ({ userId, from, to }) =>
      allowed('hr', () => {
        calendar = calendar.filter((i) => i.userId !== userId || i.to < from || i.from > to);
        return ok(null);
      }),
    addNationalHolidays: ({ year }) =>
      allowed('hr', () => {
        for (const { date, label } of nationalHolidays(year))
          if (!calendar.some((i) => i.userId === null && i.from <= date && i.to >= date))
            calendar.push(holiday(date, label));
        return ok(null);
      }),
  };
}
