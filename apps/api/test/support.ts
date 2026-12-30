import { randomUUID } from 'node:crypto';
import {
  localToUtc,
  SIGNATURE_STATEMENT,
  type AdjustmentRequest,
  type EventType,
  type LoginResponse,
  type PullResponse,
  type PushResult,
  type ReportSignature,
  type TimeEntry,
} from '@meuponto/shared';
import request from 'supertest';
import { addSchedule, createUser } from '../src/admin/operations.js';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { openDatabase } from '../src/database/database.js';
import { migrate } from '../src/database/migrate.js';
import { loadReport } from '../src/sync/report.js';

export const PASSWORD = 'senha-de-teste';
export const TIMEZONE = 'America/Maceio';

/** Uma API com PGlite em memória por arquivo de teste; cada caso cria o próprio usuário. */
export async function startApi(overrides: Partial<AppConfig> = {}) {
  const config: AppConfig = {
    production: false,
    port: 0,
    host: '127.0.0.1',
    // Opcional: roda a suíte em um PostgreSQL de verdade, em um banco vazio (ver docs/api.md).
    databaseUrl: process.env.TEST_DATABASE_URL || null,
    dataDir: null,
    jwtSecret: 'segredo-de-teste',
    devicePolicy: 'warn',
    trustProxy: 0,
    clientIpHeader: null,
    loginLimit: { perAccount: 5, perIp: 1000 },
    updatesUrl: 'https://versoes.exemplo.com/ultima',
    now: () => new Date(),
    ...overrides,
  };
  const db = await openDatabase(config);
  await migrate(db);
  const app = await createApp(config, db, false);
  await app.init();
  const http = () => request(app.getHttpServer());

  const login = (username: string, deviceId: string, password = PASSWORD) =>
    http()
      .post('/auth/login')
      .send({
        username,
        password,
        device: { id: deviceId, name: 'PC', platform: 'win32', appVersion: '1' },
      });

  async function newUser(trackingStartDate = '2026-10-16') {
    const id = randomUUID();
    const username = `${id}`;
    await createUser(
      db,
      {
        id,
        name: 'Pessoa Teste',
        username,
        registration: '1',
        jobTitle: '',
        department: '',
        admissionDate: '2026-01-01',
        trackingStartDate,
        openingBankMinutes: 0,
      },
      PASSWORD,
      { temporary: false },
    );
    await addSchedule(db, id, {
      code: '01',
      workDays: [1, 2, 3, 4, 5],
      expectedStart: '08:00',
      expectedBreakStart: '12:00',
      expectedBreakEnd: '13:00',
      expectedEnd: '17:00',
      timezone: TIMEZONE,
      effectiveFrom: '2026-01-01',
      tolerancePerPunchMinutes: 5,
      toleranceDailyMinutes: 10,
    });
    return { id, username };
  }

  /** Usuário logado em um computador, com atalhos para sincronizar. */
  async function session(user?: { id: string; username: string }) {
    const owner = user ?? (await newUser());
    const deviceId = randomUUID();
    const tokens = (await login(owner.username, deviceId).expect(200)).body as LoginResponse;
    const bearer = `Bearer ${tokens.accessToken}`;
    return {
      ...owner,
      deviceId,
      tokens,
      bearer,
      async push(...operations: unknown[]): Promise<PushResult[]> {
        const res = await http()
          .post('/sync/push')
          .set('Authorization', bearer)
          .send({ operations })
          .expect(200);
        return res.body.results;
      },
      async pull(cursor?: string): Promise<PullResponse> {
        const res = await http()
          .get('/sync/pull')
          .query(cursor ? { cursor } : {})
          .set('Authorization', bearer)
          .expect(200);
        return res.body;
      },
      entry(eventType: EventType, local: string, extra: Partial<TimeEntry> = {}) {
        const localDatetime = `${local}:00`;
        const at = localToUtc(localDatetime, TIMEZONE);
        const payload: TimeEntry = {
          id: randomUUID(),
          userId: owner.id,
          deviceId,
          eventType,
          workDate: local.slice(0, 10),
          ...at,
          localDatetime,
          timezone: TIMEZONE,
          source: 'manual',
          adjustsEntryId: null,
          isVoid: false,
          clockSuspect: false,
          clockNote: null,
          createdAt: at.occurredAtUtc,
          ...extra,
        };
        return { kind: 'time_entry' as const, payload };
      },
      adjustment(extra: Partial<AdjustmentRequest>) {
        const payload: AdjustmentRequest = {
          id: randomUUID(),
          userId: owner.id,
          deviceId,
          kind: 'justification',
          workDate: '2026-11-10',
          timeEntryId: null,
          eventType: null,
          requestedLocalDatetime: null,
          reason: 'Motivo de teste',
          status: 'pending',
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          excused: null,
          createdAt: '2026-11-11T12:00:00.000Z',
          ...extra,
        };
        return { kind: 'adjustment_request' as const, payload };
      },
      async signature(reference: string, extra: Partial<ReportSignature> = {}) {
        const { report, canonical, hash } = await loadReport(db, owner.id, reference, config.now());
        const payload: ReportSignature = {
          id: randomUUID(),
          userId: owner.id,
          deviceId,
          reference,
          periodStart: report.period.start,
          periodEnd: report.period.end,
          reportHash: hash,
          reportSnapshot: canonical,
          statement: SIGNATURE_STATEMENT,
          signedAtUtc: '2026-12-20T12:00:00.000Z',
          localDatetime: '2026-12-20T09:00:00',
          timezone: TIMEZONE,
          utcOffset: -180,
          ...extra,
        };
        return { kind: 'report_signature' as const, payload };
      },
    };
  }

  return {
    config,
    db,
    http,
    login,
    newUser,
    session,
    auditOf: async (userId: string) =>
      (
        await db.query<{ action: string }>(
          'select action from audit_logs where user_id = $1 order by id',
          [userId],
        )
      ).map((r) => r.action),
    async close() {
      await app.close();
      await db.close();
    },
  };
}

export type TestApi = Awaited<ReturnType<typeof startApi>>;
