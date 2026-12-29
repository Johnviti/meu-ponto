import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { MeuPontoApi, Result } from '../../contract/ipc';
import { EVENTS, METHODS } from '../channels';

const invoke =
  (channel: string) =>
  async (input?: unknown): Promise<Result<unknown>> => {
    try {
      return (await ipcRenderer.invoke(channel, input)) as Result<unknown>;
    } catch {
      return { ok: false, error: { code: 'INTERNAL', message: 'Ocorreu um erro inesperado.' } };
    }
  };

const subscribe =
  <T>(channel: string) =>
  (listener: (value: T) => void) => {
    const handler = (_event: IpcRendererEvent, value: T) => listener(value);
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  };

const methods = Object.fromEntries(
  Object.entries(METHODS).map(([group, names]) => [
    group,
    Object.fromEntries(Object.keys(names).map((name) => [name, invoke(`${group}:${name}`)])),
  ]),
) as unknown as Omit<MeuPontoApi, 'events'>;

const api: MeuPontoApi = {
  ...methods,
  events: {
    onSyncState: subscribe(EVENTS.syncState),
    onDataChanged: subscribe(EVENTS.dataChanged),
    onNavigate: subscribe(EVENTS.navigate),
    onUpdateReady: subscribe(EVENTS.updateReady),
  },
};

contextBridge.exposeInMainWorld('meuPonto', api);
