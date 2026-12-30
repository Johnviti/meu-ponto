import { Inject, Injectable } from '@nestjs/common';
import {
  effectiveEntries,
  minutesFromWorkDate,
  periodForDate,
  periodOf,
  resolveWorkDate,
  scheduleFor,
  timeToMinutes,
  type AccessRequest,
  type AdjustmentList,
  type Cards,
  type DaySummary,
  type DecisionRequest,
  type ManagedAdjustments,
  type NewAdjustment,
  type Overview,
  type OverviewPerson,
  type PendingCount,
  type Person,
  type PersonCard,
  type Role,
  type ScheduleInput,
  type Situation,
  type Staff,
  type SuspiciousEntries,
} from '@meuponto/shared';
import {
  adjustDay,
  loadCompany,
  reportStatus,
  reviewAdjustment,
  setAccess,
  teamOf,
  voidEntry,
} from '../admin/operations.js';
import { suspiciousEntries } from '../admin/queries.js';
import { ApiException } from '../common/errors.js';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { DATABASE, type Database } from '../database/database.js';
import {
  loadDay,
  loadRoles,
  toAdjustment,
  toEntry,
  type AdjustmentRow,
  type EntryRow,
  type UserRow,
} from '../sync/records.js';
import {
  cardStatus,
  latestSignature,
  loadReportData,
  localNow,
  localToday,
  referenceRange,
  reportFrom,
  type ReportData,
} from '../sync/report.js';
import { actorOf, assertVisible, managerFilter, type Viewer } from './access.js';

const PAGE_SIZE = 100;

type ListedUser = UserRow & { manager_name: string | null; last_sync_at: string | null };

const toPerson = (r: UserRow): Person => ({
  id: r.id,
  name: r.name,
  registration: r.registration,
  jobTitle: r.job_title,
  department: r.department,
});

@Injectable()
export class ManagementService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private users(viewer: Viewer, inactiveToo = false): Promise<ListedUser[]> {
    return this.db.query<ListedUser>(
      `select u.*, (select name from users m where m.id = u.manager_id) as manager_name,
         (select max(last_sync_at) from devices d where d.user_id = u.id) as last_sync_at
       from users u
       where ($1::uuid is null or u.id in ${teamOf('$1')}) and (u.status = 'active' or $2)
       order by u.name, u.id`,
      [managerFilter(viewer), inactiveToo],
    );
  }

  async pendingCount(userId: string): Promise<PendingCount> {
    const roles = await loadRoles(this.db, userId);
    const count = async (role: Role, managerId: string | null) => {
      if (!roles.includes(role)) return null;
      const [row] = await this.db.query<{ total: number }>(
        `select count(*)::int as total from adjustment_requests a join users u on u.id = a.user_id
         where a.status = 'pending' and ($1::uuid is null or a.user_id <> $1)
           and ($1::uuid is null or (u.id in ${teamOf('$1')} and u.status = 'active'))`,
        [managerId],
      );
      return row!.total;
    };
    return { team: await count('manager', userId), hr: await count('hr', null) };
  }

  async overview(viewer: Viewer): Promise<Overview> {
    const now = this.config.now();
    const { closingDay } = await loadCompany(this.db);
    const period = periodForDate(localToday(now, []), closingDay);
    const people: OverviewPerson[] = [];
    for (const user of await this.users(viewer)) {
      if (!user.tracks_time) continue;
      const data = await loadReportData(this.db, user.id);
      people.push({
        ...toPerson(user),
        managerName: user.manager_name,
        self: user.id === viewer.userId,
        ...summarize(data, now),
        pendingAdjustments: data.adjustments.filter((a) => a.status === 'pending').length,
        lastSyncAt: user.last_sync_at,
      });
    }
    return {
      generatedAt: now.toISOString(),
      reference: period.reference,
      periodStart: period.start,
      periodEnd: period.end,
      people,
    };
  }

  async cards(viewer: Viewer, reference: string): Promise<Cards> {
    const now = this.config.now();
    const { closingDay } = await loadCompany(this.db);
    const period = periodOf(reference, closingDay);
    const statuses = await reportStatus(this.db, reference, now, managerFilter(viewer));
    return {
      reference,
      periodStart: period.start,
      periodEnd: period.end,
      currentReference: periodForDate(localToday(now, []), closingDay).reference,
      people: statuses.map(({ user, ...status }) => ({ ...toPerson(user), ...status })),
    };
  }

  async card(viewer: Viewer, userId: string, reference: string | null): Promise<PersonCard> {
    await assertVisible(this.db, viewer, userId);
    const [user] = await this.db.query<UserRow>('select * from users where id = $1', [userId]);
    if (!user!.tracks_time) throw new ApiException(404, 'NOT_FOUND', 'Esta pessoa não bate ponto.');
    const data = await loadReportData(this.db, userId);
    const now = this.config.now();
    const { first, current } = referenceRange(data, localToday(now, data.config.schedules));
    const wanted = reference ?? current;
    if (wanted < first || wanted > current)
      throw new ApiException(404, 'NOT_FOUND', 'Não há cartão de ponto para este período.');
    const server = reportFrom(data, wanted, now);
    const signature = await latestSignature(this.db, userId, wanted);
    return {
      person: toPerson(user!),
      status: cardStatus(server, signature),
      report: server.report,
      signature,
      firstReference: first,
      currentReference: current,
    };
  }

  async adjustments(viewer: Viewer, list: AdjustmentList): Promise<ManagedAdjustments> {
    const rows = await this.db.query<
      AdjustmentRow & { person: UserRow; target: EntryRow | null; device_name: string }
    >(
      `select a.*, d.name as device_name, to_jsonb(e) as target,
         to_jsonb(u) - 'password_hash' as person
       from adjustment_requests a join users u on u.id = a.user_id
       join devices d on d.user_id = a.user_id and d.id = a.device_id
       left join time_entries e on e.id = a.time_entry_id
       where ($1::uuid is null or (u.id in ${teamOf('$1')} and u.status = 'active'))
         and (a.status = 'pending') = $2
       order by case when $2 then a.recorded_at_server end, a.reviewed_at desc, a.id limit $3`,
      [managerFilter(viewer), list === 'pending', PAGE_SIZE + 1],
    );
    const items: ManagedAdjustments['items'] = [];
    for (const row of rows.slice(0, PAGE_SIZE))
      items.push({
        request: toAdjustment(row),
        person: toPerson(row.person),
        target: row.target && fromJson(row.target),
        day: await loadDay(this.db, row.user_id, row.target?.work_date ?? row.work_date),
        deviceName: row.device_name,
        receivedAt: row.recorded_at_server,
        canDecide:
          row.status === 'pending' && (viewer.scope === 'hr' || row.user_id !== viewer.userId),
      });
    return { items, hasMore: rows.length > PAGE_SIZE };
  }

  async decide(viewer: Viewer, id: string, answer: DecisionRequest): Promise<void> {
    const { decision, note, excused } = answer;
    await reviewAdjustment(
      this.db,
      id,
      decision,
      { ...actorOf(viewer, { ownPunches: true }), note: note || null, excused },
      this.config.now(),
    );
  }

  async suspicious(viewer: Viewer, reference: string): Promise<SuspiciousEntries> {
    const { closingDay } = await loadCompany(this.db);
    const period = periodOf(reference, closingDay);
    const people = new Map((await this.users(viewer, true)).map((u) => [u.id, toPerson(u)]));
    const items: SuspiciousEntries['items'] = [];
    for (const entry of await suspiciousEntries(this.db, period)) {
      const day = await loadDay(this.db, entry.userId, entry.workDate);
      const valid = effectiveEntries(day).some((e) => e.id === entry.id);
      items.push({
        id: entry.id,
        person: people.get(entry.userId)!,
        workDate: entry.workDate,
        eventType: entry.eventType,
        localDatetime: entry.localDatetime,
        receivedAt: entry.recordedAt,
        reasons: entry.reasons,
        valid,
        canVoid: valid,
      });
    }
    return { periodStart: period.start, periodEnd: period.end, items };
  }

  async voidEntry(viewer: Viewer, id: string, reason: string): Promise<void> {
    const actor = actorOf(viewer, { ownPunches: true });
    await voidEntry(this.db, id, { ...actor, reason }, this.config.now());
  }

  async adjust(viewer: Viewer, userId: string, input: NewAdjustment): Promise<void> {
    const actor = actorOf(viewer, { ownPunches: true });
    await adjustDay(this.db, userId, input, actor, this.config.now());
  }

  async staff(viewer: Viewer): Promise<Staff> {
    const roles = await this.db.query<{ user_id: string; role: Role }>(
      'select user_id, role from user_roles order by role desc',
    );
    // A vigente vem primeiro; sem ela, a que começa antes.
    const schedules = await this.db.query<ScheduleInput & { userId: string }>(
      `select distinct on (user_id) user_id as "userId", effective_from as "effectiveFrom",
         work_days as "workDays", expected_start as "expectedStart",
         expected_break_start as "expectedBreakStart", expected_break_end as "expectedBreakEnd",
         expected_end as "expectedEnd"
       from work_schedules
       order by user_id, effective_from <= $1 desc,
         case when effective_from <= $1 then effective_from end desc, effective_from, version desc`,
      [localToday(this.config.now(), [])],
    );
    const activity = await this.db.query<{ id: string; records: boolean; signed: number }>(
      `select id, exists (select 1 from time_entries where user_id = u.id)
           or exists (select 1 from adjustment_requests where user_id = u.id)
           or exists (select 1 from report_signatures where user_id = u.id) as records,
         (select count(distinct reference)::int from report_signatures where user_id = u.id) as signed
       from users u`,
    );
    const scheduleOf = (id: string): ScheduleInput | null => {
      const found = schedules.find((s) => s.userId === id);
      if (!found) return null;
      const { userId: _userId, ...schedule } = found;
      return schedule;
    };
    return {
      people: (await this.users(viewer, true)).map((u) => ({
        ...toPerson(u),
        username: u.username,
        status: u.status,
        roles: roles.filter((r) => r.user_id === u.id).map((r) => r.role),
        managerId: u.manager_id,
        tracksTime: u.tracks_time,
        admissionDate: u.admission_date,
        trackingStartDate: u.tracking_start_date,
        schedule: scheduleOf(u.id),
        hasRecords: activity.find((a) => a.id === u.id)?.records ?? false,
        signedCards: activity.find((a) => a.id === u.id)?.signed ?? 0,
        lastSyncAt: u.last_sync_at,
        self: u.id === viewer.userId,
      })),
    };
  }

  async setAccess(viewer: Viewer, userId: string, access: AccessRequest): Promise<void> {
    await setAccess(this.db, userId, access, actorOf(viewer));
  }
}

/** to_jsonb escreve os instantes com +00:00; o resto do sistema usa Z com milissegundos. */
const fromJson = (row: EntryRow) => {
  const entry = toEntry(row);
  return {
    ...entry,
    occurredAtUtc: new Date(entry.occurredAtUtc).toISOString(),
    createdAt: new Date(entry.createdAt).toISOString(),
  };
};

function summarize(data: ReportData, now: Date): Pick<OverviewPerson, 'today' | 'period'> {
  const { config, entries } = data;
  const nowLocal = localNow(now, config.schedules);
  // Uma jornada que passou da meia-noite continua sendo a de ontem.
  const date = resolveWorkDate(nowLocal, entries);
  const { current } = referenceRange(data, nowLocal.slice(0, 10));
  const { report } = reportFrom(data, current, now);
  const day =
    report.days.find((d) => d.date === date) ??
    reportFrom(
      data,
      periodForDate(date, config.company.closingDay).reference,
      now,
    ).report.days.find((d) => d.date === date)!;
  const schedule = day.scheduleCode === null ? null : scheduleFor(date, config.schedules);
  const situation = situationOf(day);
  const past = report.days.filter((d) => d.date < date);
  // Folga compensada não é atraso: não se espera a pessoa.
  const compensation = day.allowances.find((a) => a.kind === 'compensation');
  return {
    today: {
      date,
      situation: compensation && situation === 'not_started' ? 'off' : situation,
      late:
        !compensation &&
        situation === 'not_started' &&
        !!schedule &&
        minutesFromWorkDate(date, nowLocal) >
          timeToMinutes(schedule.expectedStart) + schedule.tolerancePerPunchMinutes,
      exception: day.exception?.label ?? compensation?.label ?? null,
      expectedStart: schedule?.expectedStart ?? null,
      marks: day.entries
        .filter((e) => day.effectiveEntryIds.includes(e.id))
        .map((e) => ({ eventType: e.eventType, localDatetime: e.localDatetime })),
    },
    period: {
      workedMinutes: report.totals.workedMinutes,
      expectedMinutes: report.totals.expectedMinutes,
      bankMinutes: report.bank.finalMinutes,
      inconsistentDays: past.filter((d) => d.status === 'inconsistent').length,
      absences: report.totals.absences,
      bankDue: report.bankDue,
    },
  };
}

function situationOf(day: DaySummary): Situation {
  if (day.journeyState === 'closed') return 'finished';
  if (day.journeyState !== 'not_started') return day.journeyState;
  return day.expectedMinutes > 0 ? 'not_started' : 'off';
}
