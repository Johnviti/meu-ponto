import { AppFailure } from './errors';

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
