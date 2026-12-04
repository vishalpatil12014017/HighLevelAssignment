import { BadGatewayException, BadRequestException, Controller, Get, Param } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { ModelListService } from './model-list.service.js';
import { isProviderName, PROVIDER_NAMES, PROVIDERS } from './providers.js';

@Controller()
export class ProvidersController {
  constructor(
    private readonly config: AppConfig,
    private readonly models: ModelListService,
  ) {}

  /** Every provider, whether it can be used right now, and the default judge. Never returns keys. */
  @Get('providers')
  providers() {
    return {
      providers: PROVIDER_NAMES.map((name) => ({
        name,
        label: PROVIDERS[name].label,
        ...this.config.providerStatus(name),
      })),
      defaultJudge: this.config.judge,
    };
  }

  @Get('providers/:name/models')
  async list(@Param('name') name: string) {
    if (!isProviderName(name)) throw new BadRequestException(`Unknown provider "${name}"`);
    const status = this.config.providerStatus(name);
    if (!status.available) throw new BadRequestException(`${name} is not available: ${status.reason}`);
    try {
      return { models: await this.models.list(name) };
    } catch (err) {
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }
}
