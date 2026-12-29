import { Controller, Get, Inject, NotFoundException, Param, Redirect } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from './config.js';

/** O que o instalador publica: a descrição da versão, o instalador e o mapa das diferenças. */
const FILES = /^(latest\.yml|Meu-Ponto-Setup-\d+\.\d+\.\d+\.exe(\.blockmap)?)$/;

/**
 * Os aplicativos instalados só conhecem este endereço. Mudar de onde as versões vêm é mudar
 * UPDATES_URL, sem reinstalar nada.
 */
@Controller('updates')
export class UpdatesController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get(':file')
  @Redirect()
  file(@Param('file') file: string) {
    if (!FILES.test(file)) throw new NotFoundException();
    return { url: `${this.config.updatesUrl}/${file}`, statusCode: 302 };
  }
}
