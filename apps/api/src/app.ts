import { Controller, Get, Inject, Module, type DynamicModule, type LogLevel } from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { loginThrottlers } from './auth/login-throttler.guard.js';
import { ApiException, ApiExceptionFilter } from './common/errors.js';
import { APP_CONFIG, type AppConfig } from './config.js';
import { DATABASE, type Database } from './database/database.js';
import {
  HrController,
  ManagementController,
  PendingController,
  RegistryController,
} from './management/management.controller.js';
import { ManagementService } from './management/management.service.js';
import { RegistryService } from './management/registry.service.js';
import { PullService } from './sync/pull.service.js';
import { PushService } from './sync/push.service.js';
import { SyncController } from './sync/sync.controller.js';
import { UpdatesController } from './updates.controller.js';

/** Uma assinatura leva de 10 a 30 KB; 50 delas cabem com folga. */
const BODY_LIMIT = '5mb';

@Controller('health')
class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Só o processo: a hospedagem chama a toda hora, e uma consulta manteria o banco sempre acordado. */
  @Get()
  health() {
    return { status: 'ok' };
  }

  @Get('database')
  async database() {
    await this.db.query('select 1').catch(() => {
      throw new ApiException(503, 'UNAVAILABLE', 'Banco de dados indisponível.');
    });
    return { status: 'ok' };
  }
}

@Module({})
export class AppModule {
  static forRoot(config: AppConfig, db: Database): DynamicModule {
    return {
      module: AppModule,
      imports: [
        JwtModule.register({
          secret: config.jwtSecret,
          signOptions: { algorithm: 'HS256', expiresIn: '15m' },
          verifyOptions: { algorithms: ['HS256'] },
        }),
        ThrottlerModule.forRoot(loginThrottlers(config)),
      ],
      controllers: [
        HealthController,
        UpdatesController,
        AuthController,
        SyncController,
        PendingController,
        HrController,
        RegistryController,
        ManagementController,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: DATABASE, useValue: db },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        AuthService,
        PushService,
        PullService,
        ManagementService,
        RegistryService,
      ],
    };
  }
}

export async function createApp(
  config: AppConfig,
  db: Database,
  logger: LogLevel[] | false = ['log', 'warn', 'error', 'fatal'],
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config, db), {
    bodyParser: false,
    abortOnError: false,
    logger,
  });
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.trustProxy);
  return app;
}
