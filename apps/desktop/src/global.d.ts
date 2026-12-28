/// <reference types="vite/client" />
import type { MeuPontoApi } from '../contract/ipc';

declare global {
  interface Window {
    /** Exposto pelo preload; no navegador, em desenvolvimento, pelo mock. */
    meuPonto: MeuPontoApi;
  }
}
