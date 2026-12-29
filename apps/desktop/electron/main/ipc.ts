import { eventTypeSchema, newAdjustmentSchema, referenceSchema } from '@meuponto/shared';
import {
  app,
  dialog,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
  type SaveDialogOptions,
} from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { MeuPontoApi, Result } from '../../contract/ipc';
import type { Core } from '../core/core';
import { AppFailure, toResult } from '../core/errors';
import { credentialsSchema, newPasswordSchema } from '../core/session';
import { managementInputs } from '../core/management';
import { settingsUpdateSchema } from '../core/settings';
import { reportPdf, TEAM_READY_TIMEOUT_MS } from './pdf';
import { isAppUrl } from './renderer';
import type { Updater } from './updater';
import { isTrusted, type MainWindow } from './window';

type Invocable = Omit<MeuPontoApi, 'events'>;
type DataOf<F> = F extends (...args: never[]) => Promise<Result<infer T>> ? T : never;
type Handlers = {
  [G in keyof Invocable]: {
    [M in keyof Invocable[G]]: {
      schema: z.ZodType;
      run: (input: never) => DataOf<Invocable[G][M]> | Promise<DataOf<Invocable[G][M]>>;
    };
  };
};

const on = <S extends z.ZodType, T>(schema: S, run: (input: z.infer<S>) => T) => ({ schema, run });
const nothing = z.undefined();
const byReference = z.strictObject({ reference: referenceSchema });

export function registerIpc(
  core: Core,
  window: MainWindow,
  hooks: { settingsChanged: () => void; updater: Updater },
): void {
  const handlers: Handlers = {
    auth: {
      getSession: on(nothing, () => core.session.view()),
      login: on(credentialsSchema, (input) => core.session.login(input)),
      changePassword: on(newPasswordSchema, (input) => core.session.changePassword(input)),
      logout: on(nothing, () => {
        core.session.logout();
        return null;
      }),
    },
    clock: {
      getDashboard: on(nothing, () => core.journey.dashboard()),
      punch: on(z.strictObject({ eventType: eventTypeSchema }), ({ eventType }) =>
        core.journey.punch(eventType),
      ),
    },
    history: {
      getPeriod: on(byReference, ({ reference }) => core.history.period(reference)),
      exportCsv: on(byReference, async ({ reference }) => {
        const csv = core.history.csv(reference);
        return save(
          window,
          `ponto-${reference}.csv`,
          { name: 'Planilha CSV', extensions: ['csv'] },
          () => csv,
        );
      }),
    },
    adjustments: {
      create: on(newAdjustmentSchema, (input) => core.adjustments.create(input)),
    },
    reports: {
      list: on(nothing, () => core.reports.list()),
      get: on(byReference, ({ reference }) => core.reports.get(reference)),
      sign: on(
        z.strictObject({
          reference: referenceSchema,
          hash: z.string().regex(/^[0-9a-f]{64}$/),
          password: z.string().min(1).max(200),
        }),
        (input) => core.reports.sign(input),
      ),
      exportPdf: on(byReference, async ({ reference }) => {
        core.reports.get(reference);
        return save(
          window,
          `cartao-de-ponto-${reference}.pdf`,
          { name: 'PDF', extensions: ['pdf'] },
          () => reportPdf(`/imprimir/cartao/${reference}`),
        );
      }),
    },
    management: {
      pending: on(nothing, () => core.management.pending()),
      overview: on(managementInputs.scoped, core.management.overview),
      cards: on(managementInputs.cards, core.management.cards),
      card: on(managementInputs.card, core.management.card),
      exportCardPdf: on(managementInputs.card.required(), async (input) => {
        const { person } = await core.management.card(input);
        const { scope, userId, reference } = input;
        // A matrícula vem do servidor; no nome do arquivo só entra o que o Windows aceita.
        const registration = person.registration.replace(/[^\p{L}\p{N}-]/gu, '');
        return save(
          window,
          `cartao-de-ponto-${registration}-${reference}.pdf`,
          { name: 'PDF', extensions: ['pdf'] },
          () => reportPdf(`/imprimir/${scope}/${userId}/${reference}`),
        );
      }),
      exportTeamPdf: on(managementInputs.cards, async ({ scope, reference }) => {
        await core.management.cards({ scope, reference });
        return save(
          window,
          `cartoes-de-ponto-${scope === 'hr' ? 'rh' : 'equipe'}-${reference}.pdf`,
          { name: 'PDF', extensions: ['pdf'] },
          () => reportPdf(`/imprimir/${scope}/periodo/${reference}`, TEAM_READY_TIMEOUT_MS),
        );
      }),
      adjustments: on(managementInputs.adjustments, core.management.adjustments),
      decide: on(managementInputs.decide, core.management.decide),
      suspicious: on(managementInputs.suspicious, core.management.suspicious),
      voidEntry: on(managementInputs.voidEntry, core.management.voidEntry),
      staff: on(nothing, () => core.management.staff()),
      setAccess: on(managementInputs.setAccess, core.management.setAccess),
      getSetup: on(nothing, () => core.management.getSetup()),
      getCompany: on(nothing, () => core.management.getCompany()),
      saveCompany: on(managementInputs.saveCompany, core.management.saveCompany),
      createPerson: on(managementInputs.createPerson, core.management.createPerson),
      updatePerson: on(managementInputs.updatePerson, core.management.updatePerson),
      setSchedule: on(managementInputs.setSchedule, core.management.setSchedule),
      resetPassword: on(managementInputs.person, core.management.resetPassword),
      setStatus: on(managementInputs.setStatus, core.management.setStatus),
      getCalendar: on(managementInputs.year, core.management.getCalendar),
      addAbsence: on(managementInputs.addAbsence, core.management.addAbsence),
      removeAbsence: on(managementInputs.removeAbsence, core.management.removeAbsence),
      adjustDay: on(managementInputs.adjustDay, core.management.adjustDay),
      addNationalHolidays: on(managementInputs.year, core.management.addNationalHolidays),
    },
    sync: {
      getState: on(nothing, () => core.sync.state()),
      listItems: on(nothing, () => core.sync.items()),
      syncNow: on(nothing, () => core.sync.syncNow()),
    },
    backup: {
      getState: on(nothing, () => core.localBackup.state()),
      openFolder: on(nothing, async () => {
        const problem = await shell.openPath(core.localBackup.folder());
        if (!problem) return null;
        console.error(problem);
        throw new AppFailure('INTERNAL', 'Não foi possível abrir a pasta do backup.');
      }),
    },
    settings: {
      get: on(nothing, () => core.settings.get()),
      update: on(settingsUpdateSchema, (input) => {
        const settings = core.settings.update(input as Parameters<Core['settings']['update']>[0]);
        hooks.settingsChanged();
        return settings;
      }),
    },
    app: {
      getVersion: on(nothing, () => app.getVersion()),
      quit: on(nothing, () => {
        // Depois de responder, para o renderer não ver o canal cair.
        setImmediate(() => app.quit());
        return null;
      }),
      getUpdate: on(nothing, () => hooks.updater.ready),
      installUpdate: on(nothing, () => {
        setImmediate(() => hooks.updater.install());
        return null;
      }),
    },
  };

  for (const [group, methods] of Object.entries(handlers))
    for (const [method, { schema, run }] of Object.entries(methods))
      ipcMain.handle(`${group}:${method}`, (event, input: unknown) =>
        toResult(() => {
          assertSender(event);
          return run(schema.parse(input) as never) as unknown;
        }),
      );
}

function assertSender(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame;
  if (
    !isTrusted(event.sender) ||
    !frame ||
    frame !== event.sender.mainFrame ||
    !isAppUrl(frame.url)
  )
    throw new Error('Chamada IPC de origem desconhecida.');
}

async function save(
  window: MainWindow,
  fileName: string,
  filter: { name: string; extensions: string[] },
  content: () => string | Uint8Array | Promise<string | Uint8Array>,
): Promise<{ path: string }> {
  const options: SaveDialogOptions = {
    title: 'Salvar como',
    defaultPath: join(app.getPath('documents'), fileName),
    filters: [filter],
  };
  const parent = window.current;
  const { canceled, filePath } = await (parent
    ? dialog.showSaveDialog(parent, options)
    : dialog.showSaveDialog(options));
  if (canceled || !filePath) throw new AppFailure('CANCELLED', 'Exportação cancelada.');
  const data = await content();
  try {
    await writeFile(filePath, data);
  } catch (error) {
    console.error(error);
    throw new AppFailure(
      'INTERNAL',
      'Não foi possível salvar o arquivo. Ele está aberto em outro programa?',
    );
  }
  return { path: filePath };
}
