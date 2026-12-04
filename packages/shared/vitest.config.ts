import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      // Floors just below the measured numbers (97.6 / 100 / 83.3 / 100 %).
      thresholds: { statements: 95, branches: 95, functions: 80, lines: 95 },
    },
  },
});
