import { app, net } from 'electron';
import electronUpdater from 'electron-updater';

const CHECK_INTERVAL_MS = 6 * 60 * 60_000;
const enabled = app.isPackaged && !process.windowsStore;

/**
 * Baixa a versão nova sozinho e avisa quando está pronta. Ela entra quando a pessoa pede, quando o
 * aplicativo é encerrado, ou com ele escondido e ninguém no computador. O instalador confere o hash
 * publicado em latest.yml; os dados ficam fora da pasta do programa e não são tocados.
 * Na versão da Microsoft Store nada disso roda: quem atualiza é a própria Store.
 */

export class Updater {
  /** Versão baixada, à espera de reiniciar. */
  ready: string | null = null;
  private lastCheck = 0;

  constructor(private readonly onReady: (version: string) => void) {
    // Fora do pacote não há o que atualizar.
    if (!enabled) return;
    const { autoUpdater } = electronUpdater;
    autoUpdater.logger = null;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.on('update-downloaded', ({ version }) => {
      this.ready = version;
      this.onReady(version);
    });
    // Sem internet ou sem versão publicada: tenta na próxima vez.
    autoUpdater.on('error', (error) => console.error('Atualização:', error.message));
  }

  check(): void {
    if (!enabled || this.ready || Date.now() - this.lastCheck < CHECK_INTERVAL_MS) return;
    // Aberto com o Windows, costuma chegar antes da rede: sem ela, a vez não conta.
    if (!net.isOnline()) return;
    this.lastCheck = Date.now();
    // Uma falha ao baixar vem por downloadPromise; as duas já chegam ao evento 'error'.
    void electronUpdater.autoUpdater
      .checkForUpdates()
      .then((result) => result?.downloadPromise)
      .catch(() => {});
  }

  /** Fecha, instala sem perguntar nada e abre de novo. */
  install(): void {
    if (this.ready) electronUpdater.autoUpdater.quitAndInstall(true, true);
  }
}
