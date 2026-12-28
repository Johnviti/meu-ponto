import type { MeuPontoApi } from '../contract/ipc';

type Invocable = Omit<MeuPontoApi, 'events'>;

/** Métodos expostos ao renderer; o canal IPC é "grupo:método". */
export const METHODS = {
  auth: ['getSession', 'login', 'logout'],
  clock: ['getDashboard', 'punch'],
  history: ['getPeriod', 'exportCsv'],
  adjustments: ['create'],
  reports: ['list', 'get', 'sign', 'exportPdf'],
  management: [
    'pending',
    'overview',
    'cards',
    'card',
    'exportCardPdf',
    'adjustments',
    'decide',
    'suspicious',
    'voidEntry',
    'staff',
    'setAccess',
  ],
  sync: ['getState', 'listItems', 'syncNow'],
  backup: ['getState', 'openFolder'],
  settings: ['get', 'update'],
  app: ['getVersion', 'quit'],
} as const satisfies { [G in keyof Invocable]: readonly (keyof Invocable[G])[] };

export const EVENTS = {
  syncState: 'event:sync-state',
  dataChanged: 'event:data-changed',
  navigate: 'event:navigate',
} as const;
