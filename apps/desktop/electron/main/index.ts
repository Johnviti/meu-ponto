import { app, dialog, Menu, net, Notification, powerMonitor, safeStorage } from 'electron';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { EVENTS } from '../channels';
import { systemClock } from '../core/clock';
import { createCore, type Core, type Recovery } from '../core/core';
import { windowIcon } from './icons';
import { registerIpc } from './ipc';
import { registerScheme, serveRenderer } from './renderer';
import { AppTray } from './tray';
import { lockDown, MainWindow } from './window';

const MINIMIZED_FLAG = '--minimizado';
const SYNC_TICK_MS = 60_000;
/**
 * Sem nada para enviar, só busca novidades de vez em quando e com alguém no computador: um banco em
 * plano gratuito cobra pelo tempo acordado, e cada consulta o acorda.
 */
const REFRESH_INTERVAL_MS = 15 * 60_000;
const IDLE_AFTER_SECONDS = 5 * 60;
/** O Render gratuito dorme depois de 15 minutos sem chamadas. */
const KEEP_AWAKE_INTERVAL_MS = 10 * 60_000;
const NETWORK_POLL_MS = 5_000;
const REMINDER_INTERVAL_MS = 30_000;
const BACKUP_INTERVAL_MS = 60 * 60_000;

// Fora do pacote os dados ficam em outra pasta: desenvolver nunca toca no ponto de quem usa o app instalado.
if (!app.isPackaged)
  app.setPath(
    'userData',
    process.env['MEUPONTO_USER_DATA'] || join(app.getPath('appData'), 'Meu Ponto (dev)'),
  );
app.setAppUserModelId('br.meuponto.desktop');
registerScheme();

// A trava depende do userData, por isso vem depois dele.
if (app.requestSingleInstanceLock()) app.whenReady().then(start).catch(fail);
else app.quit();

function fail(error: unknown): void {
  console.error(error);
  dialog.showErrorBox(
    'Meu Ponto',
    `Não foi possível abrir o Meu Ponto. Seus dados não foram apagados.\n\n${error instanceof Error ? error.message : ''}`,
  );
  app.exit(1);
}

function start(): void {
  let core: Core;
  try {
    const data = join(app.getPath('userData'), 'data');
    core = createCore({
      dbPath: join(data, 'meu-ponto.db'),
      backupDir: join(data, 'backups'),
      clock: systemClock,
      fetch: (url, init) => net.fetch(url, init),
      vault: {
        isAvailable: () => safeStorage.isEncryptionAvailable(),
        encrypt: (text) => safeStorage.encryptString(text),
        decrypt: (bytes) => safeStorage.decryptString(Buffer.from(bytes)),
      },
      isOnline: () => net.isOnline(),
      device: {
        name: hostname() || 'Computador',
        platform: process.platform,
        appVersion: app.getVersion(),
      },
      // No aplicativo instalado, só vale o endereço gravado no instalador.
      apiUrl:
        (!app.isPackaged && process.env['MEUPONTO_API_URL']) ||
        __DEFAULT_API_URL__ ||
        'http://localhost:3333',
    });
  } catch (error) {
    fail(error);
    return;
  }

  serveRenderer();
  lockDown();
  if (app.isPackaged) Menu.setApplicationMenu(null);

  const window = new MainWindow({
    closeToTray: () => core.settings.get().closeToTray,
    onShow: () => void core.wake(),
    onHidden: () => {
      if (core.store.getMeta('trayNoticeShown')) return;
      core.store.setMeta('trayNoticeShown', '1');
      notify(
        'O Meu Ponto continua aberto',
        'Ele fica na bandeja, ao lado do relógio. Para encerrar, use Sair.',
      );
    },
  });

  // Sem a referência, o coletor de lixo pode levar a notificação antes do clique.
  const notifications = new Set<Notification>();
  function notify(title: string, body: string, route?: string): void {
    if (!Notification.isSupported()) return;
    const notification = new Notification({ title, body, icon: windowIcon });
    notifications.add(notification);
    const release = () => notifications.delete(notification);
    notification.on('click', () => {
      release();
      window.show(route);
    });
    notification.on('close', release);
    notification.on('failed', release);
    notification.show();
  }

  const applyLoginItem = () => {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({
      openAtLogin: core.settings.get().startWithWindows,
      name: 'Meu Ponto',
      args: [MINIMIZED_FLAG],
    });
  };

  // Uma falha na bandeja ou em um lembrete não pode virar erro de uma marcação já gravada.
  const guarded = (task: () => void) => () => {
    try {
      task();
    } catch (error) {
      console.error(error);
    }
  };
  const tray = new AppTray(core, () => window.show());
  const updateTray = guarded(() => tray.update());
  core.listeners.dataChanged = () => {
    window.send(EVENTS.dataChanged);
    updateTray();
  };
  core.listeners.syncState = (state) => {
    window.send(EVENTS.syncState, state);
    updateTray();
  };
  registerIpc(core, window, { settingsChanged: applyLoginItem });
  applyLoginItem();

  const remind = guarded(() => {
    for (const r of core.takeReminders()) notify(r.title, r.body, r.route);
    updateTray();
  });
  const backup = guarded(() => core.backup());
  let online = net.isOnline();
  const watchNetwork = guarded(() => {
    if (net.isOnline() === online) return;
    online = !online;
    core.listeners.syncState(core.sync.state());
    if (online) void core.sync.request();
  });
  let lastPeriodicSync = Date.now();
  const periodicSync = guarded(() => {
    const waiting = core.sync.state().pendingCount > 0;
    const stale = Date.now() - lastPeriodicSync >= REFRESH_INTERVAL_MS;
    if (!waiting && !(stale && inUse())) return;
    lastPeriodicSync = Date.now();
    void core.sync.request(false);
  });
  const inUse = () => powerMonitor.getSystemIdleTime() < IDLE_AFTER_SECONDS;
  const keepAwake = guarded(() => {
    if (inUse()) void core.wake();
  });
  const timers = [
    setInterval(keepAwake, KEEP_AWAKE_INTERVAL_MS),
    setInterval(periodicSync, SYNC_TICK_MS),
    setInterval(watchNetwork, NETWORK_POLL_MS),
    setInterval(remind, REMINDER_INTERVAL_MS),
    setInterval(backup, BACKUP_INTERVAL_MS),
  ];
  powerMonitor.on('resume', () => {
    void core.wake();
    void core.sync.request();
  });

  app.on('second-instance', (_event, argv) => {
    if (!argv.includes(MINIMIZED_FLAG)) window.show();
  });
  app.on('will-quit', () => {
    timers.forEach(clearInterval);
    core.close();
  });

  if (!process.argv.includes(MINIMIZED_FLAG)) window.show();
  if (core.recovery) warnRecovery(core.recovery);
  backup();
  // Também quando abre escondido, com o Windows: quando a pessoa chegar, o servidor já acordou.
  void core.wake();
  void core.sync.request();
  remind();
}

function warnRecovery({ damagedPath, restoredFrom, recoveredCount }: Recovery): void {
  const detail = [
    recoveredCount > 0
      ? `${recoveredCount === 1 ? 'Um registro que ainda não tinha sido enviado foi recuperado' : `${recoveredCount} registros que ainda não tinham sido enviados foram recuperados`} da cópia de cada pessoa.`
      : '',
    restoredFrom
      ? 'Uma cópia de segurança foi restaurada. Marcações já enviadas ao servidor voltam na próxima sincronização; confira no histórico as mais recentes.'
      : 'Entre com internet para baixar do servidor as marcações já enviadas.',
    damagedPath ? `O arquivo danificado foi guardado em:\n${damagedPath}` : '',
  ];
  void dialog.showMessageBox({
    type: 'warning',
    title: 'Meu Ponto',
    message: damagedPath
      ? 'O arquivo de dados deste computador estava danificado.'
      : 'O arquivo de dados deste computador não foi encontrado.',
    detail: detail.filter(Boolean).join('\n\n'),
  });
}
