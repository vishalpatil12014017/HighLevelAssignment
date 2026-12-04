import { Module } from '@nestjs/common';
import { CatalogWriter } from './catalog-writer.service.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { ExperimentsService } from './experiments.service.js';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, ExperimentsService, CatalogWriter],
})
export class CatalogModule {}
