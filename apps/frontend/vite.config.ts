import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ mode }) => {
  // The API port comes from the same place the backend reads it: the environment, then the
  // repository's .env, then the default. So frontend and backend can never disagree.
  const apiPort = process.env.PORT ?? loadEnv(mode, repoRoot, '').PORT ?? '3000';

  return {
    plugins: [vue(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        // Use the shared package's source directly (types and zod schemas only).
        '@evals/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      // The browser only ever talks to the Vite origin; /api is forwarded to the NestJS backend.
      // 127.0.0.1, not localhost: the backend listens on IPv4 loopback, and "localhost" may resolve to ::1.
      proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true } },
    },
    test: {
      environment: 'jsdom',
      include: ['test/**/*.spec.ts'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,vue}'],
        exclude: ['src/components/ui/**'], // generated shadcn-vue components
        reporter: ['text-summary', 'json-summary', 'html'],
      },
    },
  };
});
