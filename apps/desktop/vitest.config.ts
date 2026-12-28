import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __DEFAULT_API_URL__: '""' },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
