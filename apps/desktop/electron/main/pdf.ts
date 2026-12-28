import { BrowserWindow } from 'electron';
import { AppFailure } from '../core/errors';
import { routeUrl } from './renderer';
import { trust, webPreferences } from './window';

const READY_TIMEOUT_MS = 20_000;
/** Um cartão por pessoa, cada um pedido ao servidor, que pode estar acordando. */
export const TEAM_READY_TIMEOUT_MS = 180_000;

/** Imprime uma rota /imprimir do renderer em uma janela que nunca aparece. */
export async function reportPdf(
  route: string,
  readyTimeoutMs = READY_TIMEOUT_MS,
): Promise<Uint8Array> {
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1400,
    webPreferences: { ...webPreferences, backgroundThrottling: false },
  });
  trust(window.webContents);
  try {
    await window.loadURL(routeUrl(route));
    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
      const ready: unknown = await window.webContents.executeJavaScript(
        'document.body.dataset.ready',
      );
      if (ready === 'true') break;
      if (ready === 'error')
        throw new AppFailure('INTERNAL', 'Não foi possível montar o PDF. Tente de novo.');
      if (Date.now() > deadline)
        throw new AppFailure('INTERNAL', 'O PDF demorou demais para ser montado. Tente de novo.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return await window.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    window.destroy();
  }
}
