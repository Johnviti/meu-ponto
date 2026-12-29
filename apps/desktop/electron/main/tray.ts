import { STATE_LABELS } from '@meuponto/shared';
import { app, Menu, Tray } from 'electron';
import type { Core } from '../core/core';
import { trayIcon } from './icons';

export class AppTray {
  private readonly tray = new Tray(trayIcon);
  private shown = '';

  constructor(
    private readonly core: Core,
    private readonly open: () => void,
  ) {
    this.tray.on('click', open);
    this.update();
  }

  update(): void {
    const journey = this.journeyLabel();
    const sync = this.syncLabel();
    // Remontar o menu a cada evento o fecharia na mão do usuário.
    if (this.shown === journey + sync) return;
    this.shown = journey + sync;
    this.tray.setToolTip(['Meu Ponto Certo', journey, sync].filter(Boolean).join('\n'));
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Abrir Meu Ponto Certo', click: this.open },
        { type: 'separator' },
        ...(journey ? [{ label: journey, enabled: false }] : []),
        { label: sync, enabled: false },
        { label: 'Sincronizar agora', click: () => void this.core.sync.syncNow().catch(() => {}) },
        { type: 'separator' },
        { label: 'Sair', click: () => app.quit() },
      ]),
    );
  }

  /** Vazio para quem só gerencia: não há jornada a mostrar. */
  private journeyLabel(): string {
    const session = this.core.session.view();
    if (!session) return 'Nenhum colaborador conectado';
    if (!session.tracksTime) return '';
    return `Jornada: ${STATE_LABELS[this.core.journey.dashboard().journeyState].toLowerCase()}`;
  }

  private syncLabel(): string {
    const session = this.core.session.view();
    if (!session) return 'Sincronização parada';
    const { pendingCount, problemCount, online } = this.core.sync.state();
    if (session.needsReauth) return 'Entre novamente para sincronizar';
    if (problemCount > 0) return `${problemCount} com problema na sincronização`;
    if (pendingCount > 0) return `${pendingCount} aguardando sincronização`;
    return online ? 'Tudo sincronizado' : 'Sem conexão, nada pendente';
  }
}
