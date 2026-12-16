import { existsSync } from 'node:fs';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module.js';
import { AppConfig } from './config/app-config.js';
import { loadRootEnv } from './config/paths.js';
import { configureHttp } from './http-setup.js';

async function bootstrap(): Promise<void> {
  loadRootEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureHttp(app);
  app.enableShutdownHooks();

  const config = app.get(AppConfig);
  if (config.uiDir) serveWebApp(app, config.uiDir);
  await app.listen(config.port, config.host);
}

/**
 * `npm start` mode: serve the built Vue app from the same port as the API. Any GET that is not
 * an API call or a file gets index.html, so deep links like /runs/:id work after a reload.
 */
function serveWebApp(app: NestExpressApplication, uiDir: string): void {
  const index = path.join(uiDir, 'index.html');
  if (!existsSync(index)) throw new Error(`SERVE_UI is set but ${index} does not exist; build the frontend first.`);
  app.useStaticAssets(uiDir, { index: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(index);
  });
}

void bootstrap();
