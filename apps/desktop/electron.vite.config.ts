import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import { resolve } from 'node:path';

const here = import.meta.dirname;

export default defineConfig({
  main: {
    define: { __DEFAULT_API_URL__: JSON.stringify(process.env['MEUPONTO_API_URL'] ?? '') },
    build: {
      externalizeDeps: false,
      rolldownOptions: { input: resolve(here, 'electron/main/index.ts') },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rolldownOptions: {
        input: resolve(here, 'electron/preload/index.ts'),
        // Preload com sandbox não aceita ESM.
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: {
    root: resolve(here, 'src'),
    resolve: { alias: { '@': resolve(here, 'src') } },
    plugins: [react(), tailwindcss()],
    build: {
      outDir: resolve(here, 'out/renderer'),
      emptyOutDir: true,
      rolldownOptions: { input: resolve(here, 'src/index.html') },
    },
  },
});
