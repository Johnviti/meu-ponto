import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Só para ver as telas no navegador, com dados fictícios. O aplicativo usa electron.vite.config.ts.
const src = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  root: src,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': src } },
  server: { port: 5199, strictPort: true },
});
