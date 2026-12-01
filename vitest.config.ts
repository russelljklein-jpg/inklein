import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { '@core': fileURLToPath(new URL('./supabase/functions/_shared/core', import.meta.url)) } },
  test: { include: ['tests/**/*.test.ts', 'supabase/functions/**/*.test.ts', 'web/**/*.test.ts'], fileParallelism: false },
});
