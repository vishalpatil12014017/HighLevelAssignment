import path from 'node:path';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // SWC compiles the tests and keeps decorator metadata, which NestJS needs for DI.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    alias: {
      // Tests use the shared package's source, so no build is needed before testing.
      '@evals/shared': path.resolve(import.meta.dirname, '../../packages/shared/src/index.ts'),
    },
  },
  test: { include: ['test/**/*.spec.ts'], environment: 'node' },
});
