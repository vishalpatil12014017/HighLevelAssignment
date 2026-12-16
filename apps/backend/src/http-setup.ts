import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Largest JSON request body. A task may have 50 fixtures of up to 1 MB each, and saving a task
 * sends all of them; Express's default (100 KB) would refuse most tasks with data files.
 */
export const JSON_BODY_LIMIT = '64mb';

/** HTTP setup shared by the server and the end-to-end tests. */
export function configureHttp(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
}
