import {
  app,
  BrowserWindow,
  screen,
  session,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { join } from 'node:path';
import { EVENTS } from '../channels';
import { windowIcon } from './icons';
import { isAppUrl, routeUrl } from './renderer';

export const webPreferences: WebPreferences = {
  preload: join(import.meta.dirname, '../preload/index.cjs'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: false,
  devTools: !app.isPackaged,
};

const trusted = new Set<WebContents>();

/** Só janelas criadas por nós podem falar com o processo principal. */
export function trust(contents: WebContents): void {
  trusted.add(contents);
  contents.once('destroyed', () => trusted.delete(contents));
}

export const isTrusted = (contents: WebContents): boolean => trusted.has(contents);

/** Vale para qualquer conteúdo que o app venha a criar. */
export function lockDown(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const block = (event: { preventDefault(): void; url: string }) => {
      if (!isAppUrl(event.url)) event.preventDefault();
    };
    contents.on('will-navigate', block);
    contents.on('will-redirect', block);
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
}

export class MainWindow {
  private window: BrowserWindow | null = null;
  private quitting = false;

  constructor(
    private readonly options: {
      closeToTray: () => boolean;
      onHidden: () => void;
      onShow: () => void;
    },
  ) {
    app.on('before-quit', () => (this.quitting = true));
  }

  get current(): BrowserWindow | null {
    return this.window;
  }

  /** Alguém pode estar vendo a janela agora. */
  get onScreen(): boolean {
    return !!this.window?.isVisible() && !this.window.isMinimized();
  }

  /** Mostra a janela, criando se preciso, e opcionalmente navega. */
  show(route?: string): void {
    this.options.onShow();
    const window = this.window;
    if (!window) {
      this.create(route ?? '/');
      return;
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    if (!route) return;
    if (window.webContents.isLoading()) void window.loadURL(routeUrl(route));
    else this.send(EVENTS.navigate, route);
  }

  send(channel: string, ...args: unknown[]): void {
    if (this.window && !this.window.webContents.isDestroyed())
      this.window.webContents.send(channel, ...args);
  }

  private create(route: string): void {
    const area = screen.getPrimaryDisplay().workAreaSize;
    const window = new BrowserWindow({
      width: Math.min(1360, area.width),
      height: Math.min(860, area.height),
      minWidth: 960,
      minHeight: 640,
      show: false,
      title: 'Meu Ponto Certo',
      icon: windowIcon,
      autoHideMenuBar: true,
      webPreferences,
    });
    this.window = window;
    trust(window.webContents);
    window.once('ready-to-show', () => window.show());
    // Sem isto o fechar-para-a-bandeja seguraria o desligamento do Windows.
    window.on('query-session-end', () => (this.quitting = true));
    window.on('close', (event) => {
      if (this.quitting || !this.options.closeToTray()) return;
      event.preventDefault();
      window.hide();
      this.options.onHidden();
    });
    window.on('closed', () => (this.window = null));
    window.webContents.on('render-process-gone', (_event, { reason }) => {
      if (reason !== 'clean-exit' && !window.isDestroyed()) window.webContents.reload();
    });
    void window.loadURL(routeUrl(route)).catch((error: unknown) => console.error(error));
  }
}
