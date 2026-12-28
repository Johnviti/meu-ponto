import { nativeImage } from 'electron';
import icon16 from '../../resources/icons/icon-16.png?inline';
import icon20 from '../../resources/icons/icon-20.png?inline';
import icon24 from '../../resources/icons/icon-24.png?inline';
import icon32 from '../../resources/icons/icon-32.png?inline';
import icon256 from '../../resources/icons/icon-256.png?inline';

export const windowIcon = nativeImage.createFromDataURL(icon256);

/** Um desenho por escala de tela: a bandeja fica borrada se o Windows redimensionar. */
export const trayIcon = nativeImage.createFromDataURL(icon16);
for (const [scaleFactor, dataURL] of [
  [1.25, icon20],
  [1.5, icon24],
  [2, icon32],
] as const)
  trayIcon.addRepresentation({ scaleFactor, dataURL });
