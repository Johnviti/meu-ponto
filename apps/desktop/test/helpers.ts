import {
  localToUtc,
  loginRequestSchema,
  passwordChangeSchema,
  pushRequestSchema,
  refreshRequestSchema,
  syncOperationSchema,
  type AdjustmentRequest,
  type PushResult,
  type RemoteConfig,
  type ReportSignature,
  type SyncOperation,
  type TimeEntry,
} from '@meuponto/shared';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { createCore, type Core, type CoreOptions } from '../electron/core/core';

export const TZ = 'America/Maceio';
export const PASSWORD = 'senha-segura';
export const ANA = '11111111-1111-4111-8111-111111111111';
export const BIA = '22222222-2222-4222-8222-222222222222';

export class FakeClock {
  private wall: number;
  private mono = 1_000_000;

  constructor(local: string) {
    this.wall = Date.parse(localToUtc(`${local}:00`, TZ).occurredAtUtc);
  }
  now = () => this.wall;
  monotonic = () => this.mono;
  advance(ms: number): void {
    this.wall += ms;
    this.mono += ms;
  }
  /** O tempo passa normalmente até este horário local. */
  goTo(local: string): void {
    this.advance(Date.parse(localToUtc(`${local}:00`, TZ).occurredAtUtc) - this.wall);
  }
  /** Alguém mexe no relógio do Windows. */
  tamper(ms: number): void {
    this.wall += ms;
  }
}

export function configFor(id: string, name: string): RemoteConfig {
  return {
    company: { name: 'Empresa', document: '00.000.000/0001-00', address: 'Rua A', closingDay: 15 },
    user: {
      id,
      name,
      username: `${name.toLowerCase()}`,
      registration: '1',
      jobTitle: 'Analista',
      department: 'TI',
      admissionDate: '2026-01-01',
      trackingStartDate: '2026-11-16',
      openingBankMinutes: 0,
    },
    schedules: [
      {
        id: randomUUID(),
        code: '01',
        workDays: [1, 2, 3, 4, 5],
        expectedStart: '08:00',
        expectedBreakStart: '12:00',
        expectedBreakEnd: '13:00',
        expectedEnd: '17:00',
        timezone: TZ,
        version: 1,
        effectiveFrom: '2026-01-01',
        tolerancePerPunchMinutes: 5,
        toleranceDailyMinutes: 10,
      },
    ],
    exceptions: [],
    allowances: [],
    roles: [],
    tracksTime: true,
  };
}

type Stored = {
  userId: string;
  operation: SyncOperation;
  recordedAtServer: string;
  conflictReason: string | null;
};

/** API em memória com o comportamento descrito em docs/architecture.md. */
export class FakeServer {
  readonly configs: Record<string, RemoteConfig> = {
    [ANA]: configFor(ANA, 'Ana'),
    [BIA]: configFor(BIA, 'Bia'),
  };
  readonly log: Stored[] = [];
  readonly requests: { url: string; authorization: string | null; body: unknown }[] = [];
  online = true;
  refuseRefresh = false;
  /** Por usuário; quem não está aqui usa PASSWORD. */
  readonly passwords: Record<string, string> = {};
  /** Usuários ainda com a senha inicial. */
  readonly temporary = new Set<string>();
  /** Troca a senha, mas a resposta não chega. */
  loseNextPasswordChange = false;
  /** Processa o próximo push, mas a resposta não chega. */
  loseNextPush = false;
  /** Processa os pushes, mas a resposta nunca chega; só o cancelamento encerra a chamada. */
  hangPushes = false;
  /** Recusa por id: 'conflict' também grava; 'rejected' não. */
  verdicts = new Map<string, { status: 'conflict' | 'rejected'; reason: string }>();
  pageSize = 100;
  maxOperations = 50;
  /** Respostas de /management, por método e caminho; o que faltar dá 404, como no servidor. */
  readonly management: Record<string, { status?: number; body: unknown }> = {};
  serverTime: () => string;
  private access = new Map<string, string>();
  private refresh = new Map<string, string>();

  constructor(clock: FakeClock) {
    const start = { wall: clock.now(), mono: clock.monotonic() };
    this.serverTime = () => new Date(start.wall + clock.monotonic() - start.mono).toISOString();
  }

  expireAccessTokens(): void {
    this.access.clear();
  }

  stored(kind?: SyncOperation['kind']): Stored[] {
    return this.log.filter((s) => !kind || s.operation.kind === kind);
  }

  pushes(): SyncOperation[][] {
    return this.requests
      .filter((r) => r.url.endsWith('/sync/push'))
      .map((r) => (r.body as { operations: SyncOperation[] }).operations);
  }

  add(operation: SyncOperation, conflictReason: string | null = null): void {
    this.log.push({
      userId: operation.payload.userId,
      operation,
      recordedAtServer: this.serverTime(),
      conflictReason,
    });
  }

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    await Promise.resolve();
    if (!this.online) throw new TypeError('fetch failed');
    const { pathname, searchParams } = new URL(url);
    const authorization = new Headers(init.headers).get('authorization');
    const body: unknown = init.body ? JSON.parse(init.body as string) : undefined;
    this.requests.push({ url, authorization, body });
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    const unauthorized = () => json({ code: 'UNAUTHORIZED', message: 'Não autorizado.' }, 401);

    if (pathname === '/health') return json({ status: 'ok' });
    if (pathname === '/auth/login') {
      const { username, password } = loginRequestSchema.parse(body);
      const config = Object.values(this.configs).find((c) => c.user.username === username);
      if (!config || password !== (this.passwords[username] ?? PASSWORD)) return unauthorized();
      if (this.temporary.has(username))
        return json({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Crie a sua senha.' }, 403);
      return json({ ...this.issue(config.user.id), user: config.user, deviceStatus: 'primary' });
    }
    if (pathname === '/auth/password') {
      const { username, password, newPassword } = passwordChangeSchema.parse(body);
      const config = Object.values(this.configs).find((c) => c.user.username === username);
      if (!config || password !== (this.passwords[username] ?? PASSWORD)) return unauthorized();
      this.passwords[username] = newPassword;
      this.temporary.delete(username);
      if (this.loseNextPasswordChange) {
        this.loseNextPasswordChange = false;
        throw new TypeError('connection reset');
      }
      return json({ ...this.issue(config.user.id), user: config.user, deviceStatus: 'primary' });
    }
    if (pathname === '/auth/refresh') {
      const { refreshToken } = refreshRequestSchema.parse(body);
      const userId = this.refresh.get(refreshToken);
      if (!userId || this.refuseRefresh) return unauthorized();
      this.refresh.delete(refreshToken);
      return json(this.issue(userId));
    }
    if (pathname === '/auth/logout') return json({ ok: true });

    const userId = this.access.get(authorization?.replace('Bearer ', '') ?? '');
    if (!userId) return unauthorized();
    if (pathname.startsWith('/management/')) {
      const answer = this.management[`${init.method ?? 'GET'} ${pathname.slice(12)}`];
      if (answer) return json(answer.body, answer.status);
    }
    if (pathname === '/sync/push') {
      const { operations } = pushRequestSchema.parse(body);
      if (operations.length > this.maxOperations)
        return json({ code: 'TOO_LARGE', message: 'Lote grande demais.' }, 413);
      const results = operations.map((o) => this.receive(userId, syncOperationSchema.parse(o)));
      if (this.loseNextPush) {
        this.loseNextPush = false;
        throw new TypeError('connection reset');
      }
      if (this.hangPushes)
        return new Promise((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(new TypeError('aborted'))),
        );
      return json({ results });
    }
    if (pathname === '/sync/pull') {
      const from = Number(searchParams.get('cursor') ?? 0);
      const mine = this.log
        .map((s, i) => ({ s, i }))
        .filter(({ s, i }) => s.userId === userId && i >= from);
      const page = mine.slice(0, this.pageSize).map(({ s }) => s);
      const hasMore = mine.length > this.pageSize;
      const pick = (kind: SyncOperation['kind'], key: string) =>
        page
          .filter((s) => s.operation.kind === kind)
          .map((s) => ({
            [key]: s.operation.payload,
            recordedAtServer: s.recordedAtServer,
            conflictReason: s.conflictReason,
          }));
      return json({
        serverTime: this.serverTime(),
        cursor: String(hasMore ? mine[this.pageSize]!.i : this.log.length),
        hasMore,
        config: this.configs[userId],
        entries: pick('time_entry', 'entry'),
        adjustments: pick('adjustment_request', 'request'),
        signatures: pick('report_signature', 'signature'),
      });
    }
    return json({ code: 'NOT_FOUND', message: 'Não encontrado.' }, 404);
  };

  private issue(userId: string) {
    const tokens = { accessToken: `a-${randomUUID()}`, refreshToken: `r-${randomUUID()}` };
    this.access.set(tokens.accessToken, userId);
    this.refresh.set(tokens.refreshToken, userId);
    return tokens;
  }

  private receive(userId: string, operation: SyncOperation): PushResult {
    const { id } = operation.payload;
    const existing = this.log.find((s) => s.operation.payload.id === id);
    const verdict = this.verdicts.get(id);
    if (operation.payload.userId !== userId)
      return { id, status: 'rejected', reason: 'Outro colaborador.', recordedAtServer: null };
    if (verdict?.status === 'rejected') return { id, ...verdict, recordedAtServer: null };
    if (!existing) this.add(operation, verdict?.reason ?? null);
    return {
      id,
      status: verdict?.status ?? 'synced',
      reason: verdict?.reason ?? null,
      recordedAtServer: this.serverTime(),
    };
  }
}

const dirs: string[] = [];
const open = new Set<Core>();

afterEach(() => {
  for (const core of open) core.close();
  open.clear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export class Harness {
  readonly dir = mkdtempSync(join(tmpdir(), 'meu-ponto-'));
  readonly dbPath = join(this.dir, 'data', 'meu-ponto.db');
  readonly backupDir = join(this.dir, 'data', 'backups');
  readonly clock: FakeClock;
  readonly server: FakeServer;
  vaultAvailable = true;
  apiUrl = 'https://api.exemplo.com';
  networkUp = true;
  /** Há caminho até o servidor, perceba o Windows ou não. */
  routeUp = true;
  attended = false;
  core!: Core;

  constructor(local = '2026-12-14T07:58') {
    dirs.push(this.dir);
    this.clock = new FakeClock(local);
    this.server = new FakeServer(this.clock);
  }

  open(overrides: Partial<CoreOptions> = {}): Core {
    this.core = createCore({
      dbPath: this.dbPath,
      backupDir: this.backupDir,
      clock: this.clock,
      fetch: this.server.fetch,
      vault: {
        isAvailable: () => this.vaultAvailable,
        encrypt: (text) => Buffer.from(text).map((b) => b ^ 0x5a),
        decrypt: (data) =>
          Buffer.from(data)
            .map((b) => b ^ 0x5a)
            .toString(),
      },
      isOnline: () => this.networkUp,
      connect: async () => this.routeUp,
      attended: () => this.attended,
      device: { name: 'PC-TESTE', platform: 'win32', appVersion: '0.2.0' },
      apiUrl: this.apiUrl,
      random: () => 1,
      ...overrides,
    });
    open.add(this.core);
    return this.core;
  }

  close(): void {
    this.core.close();
    open.delete(this.core);
  }

  reopen(overrides: Partial<CoreOptions> = {}): Core {
    this.close();
    return this.open(overrides);
  }

  offline(): void {
    this.server.online = false;
    this.networkUp = false;
  }

  backOnline(): void {
    this.server.online = true;
    this.networkUp = true;
  }

  /** Wi-Fi conectado, mas sem internet: o Windows não percebe. */
  dropRoute(): void {
    this.server.online = false;
    this.routeUp = false;
  }

  restoreRoute(): void {
    this.server.online = true;
    this.routeUp = true;
  }

  async login(name: 'ana' | 'bia' = 'ana'): Promise<void> {
    await this.core.session.login({ username: `${name}`, password: PASSWORD });
    await this.idle();
  }

  /** Espera a sincronização em andamento e a que estiver agendada. */
  async idle(): Promise<void> {
    while (this.core.sync.state().running) await new Promise((r) => setTimeout(r, 1));
  }

  /** Marca um dia inteiro, andando com o relógio. */
  async workDay(date: string, times = ['08:00', '12:00', '13:00', '17:00']): Promise<void> {
    const types = ['clock_in', 'break_start', 'break_end', 'clock_out'] as const;
    for (const [i, time] of times.entries()) {
      this.clock.goTo(`${date}T${time}`);
      this.core.journey.punch(types[i]!);
      await this.idle();
    }
  }
}

export function entryOf(userId: string, local: string, extra: Partial<TimeEntry> = {}): TimeEntry {
  const { occurredAtUtc, utcOffset } = localToUtc(`${local}:00`, TZ);
  return {
    id: randomUUID(),
    userId,
    deviceId: randomUUID(),
    eventType: 'clock_in',
    workDate: local.slice(0, 10),
    occurredAtUtc,
    localDatetime: `${local}:00`,
    timezone: TZ,
    utcOffset,
    source: 'manual',
    adjustsEntryId: null,
    isVoid: false,
    clockSuspect: false,
    clockNote: null,
    createdAt: occurredAtUtc,
    ...extra,
  };
}

export const payloads = {
  entries: (s: FakeServer) => s.stored('time_entry').map((x) => x.operation.payload as TimeEntry),
  adjustments: (s: FakeServer) =>
    s.stored('adjustment_request').map((x) => x.operation.payload as AdjustmentRequest),
  signatures: (s: FakeServer) =>
    s.stored('report_signature').map((x) => x.operation.payload as ReportSignature),
};
