import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RunnerModule } from './runner/runner.module.js';
import { ScoringModule } from './scoring/scoring.module.js';

@Module({ imports: [ConfigModule, PrismaModule, HealthModule, ScoringModule, RunnerModule] })
export class AppModule {}
