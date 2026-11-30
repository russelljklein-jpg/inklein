import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts', 'supabase/functions/**/*.test.ts', 'web/**/*.test.ts'], fileParallelism: false } });
