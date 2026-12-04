import { Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { ModelListService } from './model-list.service.js';
import { ProvidersController } from './providers.controller.js';

@Module({
  controllers: [ProvidersController],
  providers: [
    { provide: ModelListService, useFactory: (config: AppConfig) => new ModelListService(config), inject: [AppConfig] },
  ],
  // The runner uses it to freeze model prices into a run when the run starts.
  exports: [ModelListService],
})
export class ProvidersModule {}
