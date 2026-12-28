import { BrowserWindow } from 'electron';
import { AppFailure } from '../core/errors';
import { routeUrl } from './renderer';
import { trust, webPreferences } from './window';

const READY_TIMEOUT_MS = 20_000;

/** Imprime a rota de impressão do renderer em uma janela que nunca aparece. */
export async function reportPdf(reference: string): Promise<Uint8Array> {
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1400,
    webPreferences: { ...webPreferences, backgroundThrottling: false },
  });
  trust(window.webContents);
  try {
    await window.loadURL(routeUrl(`/imprimir/cartao/${reference}`));
    const deadline = Date.now() + READY_TIMEOUT_MS;
    for (;;) {
      const ready: unknown = await window.webContents.executeJavaScript(
        'document.body.dataset.ready',
      );
      if (ready === 'true') break;
      if (ready === 'error')
        throw new AppFailure('INTERNAL', 'Não foi possível montar o cartão para impressão.');
      if (Date.now() > deadline)
        throw new AppFailure(
          'INTERNAL',
          'O cartão demorou demais para ser montado. Tente de novo.',
        );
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
