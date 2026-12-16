import { Module } from '@nestjs/common';
import { AuthoringModule } from './authoring/authoring.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { ConfigModule } from './config/config.module.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProvidersModule } from './providers/providers.module.js';
import { RunnerModule } from './runner/runner.module.js';
import { ScoringModule } from './scoring/scoring.module.js';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    HealthModule,
    ScoringModule,
    CatalogModule,
    RunnerModule,
    ProvidersModule,
    AuthoringModule,
  ],
})
export class AppModule {}
