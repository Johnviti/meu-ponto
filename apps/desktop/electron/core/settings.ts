import { z } from 'zod';
import type { Settings } from '../../contract/ipc';
import { AppFailure } from './errors';
import type { Store } from './store';

export const settingsUpdateSchema = z
  .strictObject({
    apiUrl: z.string().trim().max(500),
    startWithWindows: z.boolean(),
    closeToTray: z.boolean(),
    notificationsEnabled: z.boolean(),
    reminderMinutes: z.number().int().min(0).max(120),
  })
  .partial();

const isLoopback = (url: URL) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

export function normalizeApiUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppFailure('VALIDATION', 'Endereço do servidor inválido.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url)))
    throw new AppFailure('VALIDATION', 'O endereço do servidor precisa começar com https://.');
  if (url.username || url.password || url.search || url.hash)
    throw new AppFailure('VALIDATION', 'Endereço do servidor inválido.');
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

/** Servidor na própria máquina responde mesmo sem rede. */
export const isLocalServer = (apiUrl: string) => isLoopback(new URL(apiUrl));

export class SettingsService {
  private readonly defaultApiUrl: string;

  constructor(
    private readonly store: Store,
    defaultApiUrl: string,
  ) {
    this.defaultApiUrl = normalizeApiUrl(defaultApiUrl);
  }

  get(): Settings {
    const saved = settingsUpdateSchema.safeParse(this.store.getPreferences());
    return {
      apiUrl: this.defaultApiUrl,
      startWithWindows: false,
      closeToTray: true,
      notificationsEnabled: true,
      reminderMinutes: 5,
      ...(saved.success ? saved.data : {}),
    };
  }

  update(input: Partial<Settings>): Settings {
    const changes = { ...input };
    if (changes.apiUrl !== undefined) changes.apiUrl = normalizeApiUrl(changes.apiUrl);
    this.store.db.transaction(() => {
      for (const [key, value] of Object.entries(changes))
        if (value !== undefined) this.store.setPreference(key, value);
    });
    return this.get();
  }
}
