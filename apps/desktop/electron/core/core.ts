import type { DeviceInfo } from '@meuponto/shared';
import { join } from 'node:path';
import { z } from 'zod';
import type { SyncState } from '../../contract/ipc';
import { AdjustmentService } from './adjustments';
import { ApiClient, type FetchLike } from './api-client';
import { ClockGuard, type Clock } from './clock';
import { reportCsv } from './csv';
import { dailyBackup, openDatabase, type RecoveryNotice } from './database';
import { JourneyService } from './journey';
import { ManagementService } from './management';
import { migrations as bundled, type Migration } from './migrations';
import { dueReminders, type Reminder } from './reminders';
import { PersonalBackup } from './personal-backup';
import { ReportService } from './reports';
import { SessionService, type Vault } from './session';
import { SettingsService } from './settings';
import { Store } from './store';
import { SyncService } from './sync';

export interface CoreOptions {
  dbPath: string;
  backupDir: string;
  clock: Clock;
  fetch: FetchLike;
  vault: Vault;
  isOnline: () => boolean;
  device: Omit<DeviceInfo, 'id'>;
  defaultApiUrl: string;
  migrations?: readonly Migration[];
  random?: () => number;
}

export interface Recovery extends RecoveryNotice {
  /** Itens não enviados que voltaram das cópias pessoais. */
  recoveredCount: number;
}

/** Abrir a janela várias vezes seguidas não vira uma rajada de chamadas. */
const WAKE_GAP_MS = 60_000;

export type Core = ReturnType<typeof createCore>;

/** Monta os serviços sem tocar em Electron; os testes usam exatamente isto. */
export function createCore(options: CoreOptions) {
  const { clock } = options;
  const { db, recovery: databaseRecovery } = openDatabase({
    path: options.dbPath,
    backupDir: options.backupDir,
    migrations: options.migrations ?? bundled,
    now: () => clock.now(),
  });
  const store = new Store(db);
  const personal = new PersonalBackup(store, join(options.backupDir, 'pessoas'), clock);
  // Antes da sessão: ela criaria outra identidade para este computador, e o servidor recusaria o
  // que foi marcado com a anterior.
  const recoveredCount =
    databaseRecovery || store.accountIds().length === 0 ? personal.restore() : 0;
  const recovery: Recovery | null =
    databaseRecovery || recoveredCount > 0
      ? { damagedPath: null, restoredFrom: null, ...databaseRecovery, recoveredCount }
      : null;
  const settings = new SettingsService(store, options.defaultApiUrl);
  const api = new ApiClient(options.fetch);
  const guard = new ClockGuard(clock);
  const session = new SessionService(store, api, settings, options.vault, options.device);
  const sync = new SyncService(
    store,
    api,
    session,
    clock,
    guard,
    options.isOnline,
    options.random ?? Math.random,
  );
  const reports = new ReportService(store, session, clock);
  const journey = new JourneyService(store, session, reports, clock, guard);
  const adjustments = new AdjustmentService(store, session, reports);
  const management = new ManagementService(api, session);

  let lastWake = -Infinity;

  const listeners = {
    dataChanged: () => {},
    syncState: (_state: SyncState) => {},
  };
  /** Algo entrou na fila: avisa a tela e envia em segundo plano. */
  const queued = <T>(result: T): T => {
    personal.flush();
    listeners.dataChanged();
    listeners.syncState(sync.state());
    void sync.request();
    return result;
  };

  store.onReportDataChanged = (userId, from) => reports.invalidate(userId, from);
  sync.onDataChanged = () => listeners.dataChanged();
  store.onRecordsChanged = (userId) => personal.markChanged(userId);
  sync.onState = (state) => {
    if (!state.running) personal.flush();
    listeners.syncState(state);
  };
  // O próximo pull traz os papéis atuais, e a tela deixa de oferecer o que não pode mais.
  management.onStale = () => void sync.request();
  session.firstPull = (s) => sync.pull(s);
  session.onChange = () => {
    sync.reset();
    listeners.dataChanged();
    listeners.syncState(sync.state());
    void sync.request();
  };

  return {
    recovery,
    listeners,
    store,
    session,
    sync,
    settings: {
      get: () => settings.get(),
      update: (input: Parameters<SettingsService['update']>[0]) => {
        const before = settings.get();
        const after = settings.update(input);
        if (after.apiUrl !== before.apiUrl) session.detach();
        return after;
      },
    },
    reports: {
      list: () => reports.list(),
      get: (reference: string) => reports.detail(reference),
      sign: async (input: Parameters<ReportService['sign']>[0]) =>
        queued(await reports.sign(input)),
    },
    management,
    journey: {
      dashboard: () => journey.dashboard(),
      punch: (eventType: Parameters<JourneyService['punch']>[0]) =>
        queued(journey.punch(eventType)),
    },
    adjustments: {
      create: (input: Parameters<AdjustmentService['create']>[0]) =>
        queued(adjustments.create(input)),
    },
    history: {
      period: (reference: string) => reports.period(reference),
      csv: (reference: string) => reportCsv(reports.period(reference).report),
    },
    /** Notificações que devem sair agora. Cada uma sai no máximo uma vez por dia, mesmo reiniciando. */
    takeReminders(): Reminder[] {
      const active = session.current();
      const preferences = settings.get();
      if (!active || !preferences.notificationsEnabled || !session.view()) return [];
      const { userId, nowLocal, today } = reports.context();
      return dueReminders({
        dashboard: journey.dashboard(),
        nowLocal,
        settings: preferences,
        items: sync.items(),
        needsReauth: active.needsReauth,
      }).filter((r) => store.claimNotification(userId, today, r.key));
    },
    /**
     * Acorda um servidor que dorme sem uso, antes que alguém precise esperar por ele. Vale também
     * sem ninguém conectado: é na tela de entrada que a espera aparece. Não consulta o banco.
     */
    async wake(): Promise<void> {
      if (clock.monotonic() - lastWake < WAKE_GAP_MS) return;
      lastWake = clock.monotonic();
      await api.request(`${settings.get().apiUrl}/health`, { schema: z.unknown() }).catch(() => {});
    },
    /** A cópia de quem está usando o app. */
    localBackup: {
      state: () => personal.state(session.require().userId),
      folder: () => personal.folder(session.require().userId),
    },
    backup: () => {
      personal.daily();
      dailyBackup(db, options.backupDir, clock.now());
    },
    close: () => {
      sync.stop();
      db.close();
    },
  };
}
