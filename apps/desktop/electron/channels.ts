import type { MeuPontoApi } from '../contract/ipc';

type Invocable = Omit<MeuPontoApi, 'events'>;

/** Métodos expostos ao renderer; o canal IPC é "grupo:método". Esquecer um não compila. */
export const METHODS = {
  auth: { getSession: true, login: true, changePassword: true, logout: true },
  clock: { getDashboard: true, punch: true },
  history: { getPeriod: true, exportCsv: true },
  adjustments: { create: true },
  reports: { list: true, get: true, sign: true, exportPdf: true },
  management: {
    pending: true,
    overview: true,
    cards: true,
    card: true,
    exportCardPdf: true,
    exportTeamPdf: true,
    adjustments: true,
    decide: true,
    suspicious: true,
    voidEntry: true,
    staff: true,
    setAccess: true,
    getSetup: true,
    getCompany: true,
    saveCompany: true,
    createPerson: true,
    updatePerson: true,
    setSchedule: true,
    resetPassword: true,
    setStatus: true,
    getCalendar: true,
    addAbsence: true,
    removeAbsence: true,
    addNationalHolidays: true,
    adjustDay: true,
  },
  sync: { getState: true, listItems: true, syncNow: true },
  backup: { getState: true, openFolder: true },
  settings: { get: true, update: true },
  app: { getVersion: true, quit: true, getUpdate: true, installUpdate: true },
} satisfies { [G in keyof Invocable]: Record<keyof Invocable[G], true> };

export const EVENTS = {
  syncState: 'event:sync-state',
  dataChanged: 'event:data-changed',
  navigate: 'event:navigate',
  updateReady: 'event:update-ready',
} as const;
