import { z } from 'zod';
import type { Settings } from '../../contract/ipc';
import type { Store } from './store';

export const settingsUpdateSchema = z
  .strictObject({
    startWithWindows: z.boolean(),
    closeToTray: z.boolean(),
    notificationsEnabled: z.boolean(),
    reminderMinutes: z.number().int().min(0).max(120),
  })
  .partial();

export class SettingsService {
  constructor(private readonly store: Store) {}

  get(): Settings {
    // strip: versões anteriores guardavam aqui o endereço do servidor, que hoje só vem do instalador.
    const saved = settingsUpdateSchema.strip().safeParse(this.store.getPreferences());
    return {
      startWithWindows: true,
      closeToTray: true,
      notificationsEnabled: true,
      reminderMinutes: 15,
      ...(saved.success ? saved.data : {}),
    };
  }

  update(input: Partial<Settings>): Settings {
    this.store.db.transaction(() => {
      for (const [key, value] of Object.entries(input))
        if (value !== undefined) this.store.setPreference(key, value);
    });
    return this.get();
  }
}
