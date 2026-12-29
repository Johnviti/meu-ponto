import { Inject, Injectable } from '@nestjs/common';
import type {
  AbsenceDays,
  Calendar,
  CompanyDetails,
  CompanyInput,
  InitialPassword,
  NewAbsence,
  NewPerson,
  ProfileInput,
  ScheduleInput,
  Setup,
  UserStatus,
} from '@meuponto/shared';
import {
  addNationalHolidays,
  countSignedReports,
  createPerson,
  isCompanyConfigured,
  loadAbsences,
  loadCompany,
  registerAbsence,
  removeAbsence,
  resetPassword,
  setCompany,
  setSchedule,
  setUserStatus,
  updateProfile,
} from '../admin/operations.js';
import { generatePassword } from '../auth/password.js';
import { APP_CONFIG, NotFoundError, type AppConfig } from '../config.js';
import { DATABASE, type Database } from '../database/database.js';
import { localToday } from '../sync/report.js';
import { actorOf, type Viewer } from './access.js';

/** O cadastro que o RH faz pelo aplicativo. As senhas iniciais só existem na resposta. */
@Injectable()
export class RegistryService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async setup(viewer: Viewer): Promise<Setup> {
    const [own] = await this.db.query<Omit<Setup, 'company'>>(
      `select registration <> '' as "ownProfile",
         not tracks_time or exists (select 1 from work_schedules s where s.user_id = u.id)
           as "ownSchedule",
         exists (select 1 from day_exceptions
           where user_id is null and kind = 'holiday' and date >= $2) as holidays,
         exists (select 1 from users other where other.id <> u.id) as people
       from users u where id = $1`,
      [viewer.userId, localToday(this.config.now(), [])],
    );
    return { company: isCompanyConfigured(await loadCompany(this.db)), ...own! };
  }

  async company(): Promise<CompanyDetails> {
    const company = await loadCompany(this.db);
    return {
      company,
      configured: isCompanyConfigured(company),
      signedCards: await countSignedReports(this.db),
    };
  }

  saveCompany(viewer: Viewer, company: CompanyInput): Promise<void> {
    return setCompany(this.db, company, actorOf(viewer));
  }

  async createPerson(viewer: Viewer, person: NewPerson): Promise<InitialPassword> {
    const password = generatePassword();
    await createPerson(this.db, person, password, actorOf(viewer));
    return { username: person.username, password };
  }

  updateProfile(viewer: Viewer, userId: string, profile: ProfileInput): Promise<void> {
    return updateProfile(this.db, userId, profile, actorOf(viewer, { ownSetup: true }));
  }

  setSchedule(viewer: Viewer, userId: string, schedule: ScheduleInput): Promise<void> {
    return setSchedule(this.db, userId, schedule, actorOf(viewer, { ownSetup: true }));
  }

  async resetPassword(viewer: Viewer, userId: string): Promise<InitialPassword> {
    const username = await this.usernameOf(userId);
    const password = generatePassword();
    await resetPassword(this.db, username, password, actorOf(viewer));
    return { username, password };
  }

  async setStatus(viewer: Viewer, userId: string, status: UserStatus): Promise<void> {
    await setUserStatus(this.db, await this.usernameOf(userId), status, actorOf(viewer));
  }

  async calendar(viewer: Viewer, year: number): Promise<Calendar> {
    const items = await loadAbsences(this.db, year);
    return { items: items.map((i) => ({ ...i, self: i.userId === viewer.userId })) };
  }

  addAbsence(viewer: Viewer, absence: NewAbsence): Promise<void> {
    return registerAbsence(this.db, absence, actorOf(viewer));
  }

  removeAbsence(viewer: Viewer, days: AbsenceDays): Promise<void> {
    return removeAbsence(this.db, days, actorOf(viewer));
  }

  addNationalHolidays(viewer: Viewer, year: number): Promise<void> {
    return addNationalHolidays(this.db, year, actorOf(viewer));
  }

  private async usernameOf(userId: string): Promise<string> {
    const [user] = await this.db.query<{ username: string }>(
      'select username from users where id = $1',
      [userId],
    );
    if (!user) throw new NotFoundError('Colaborador não encontrado.');
    return user.username;
  }
}
