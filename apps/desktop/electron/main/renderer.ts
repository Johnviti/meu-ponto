import { app, protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

const SCHEME = 'app';
const ROOT = resolve(import.meta.dirname, '../renderer');
const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const BASE = devUrl ?? `${SCHEME}://meu-ponto/index.html`;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

/** Precisa rodar antes de app ready. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Protocolo próprio em vez de file://: a página não ganha acesso ao disco e a CSP vai no cabeçalho. */
export function serveRenderer(): void {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    const file = resolve(join(ROOT, decodeURIComponent(url.pathname)));
    if (!file.startsWith(ROOT + sep)) return new Response(null, { status: 404 });
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'content-security-policy': CSP,
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

/** Endereço de uma rota do renderer (HashRouter), ex.: "/cartoes/2026-12". */
export const routeUrl = (route: string): string => `${BASE}#${route}`;

export function isAppUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const base = new URL(BASE);
    return url.protocol === base.protocol && url.host === base.host;
  } catch {
    return false;
  }
}
