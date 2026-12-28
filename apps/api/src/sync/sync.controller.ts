import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { pushRequestSchema } from '@meuponto/shared';
import { Auth, AuthGuard } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.service.js';
import { parseBody } from '../common/errors.js';
import { PullService } from './pull.service.js';
import { PushService } from './push.service.js';

@Controller('sync')
@UseGuards(AuthGuard)
export class SyncController {
  constructor(
    @Inject(PushService) private readonly pushes: PushService,
    @Inject(PullService) private readonly pulls: PullService,
  ) {}

  @Post('push')
  @HttpCode(200)
  push(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.pushes.push(auth, parseBody(pushRequestSchema, body).operations);
  }

  @Get('pull')
  @Header('Cache-Control', 'no-store')
  pull(@Auth() auth: AuthContext, @Query('cursor') cursor: unknown) {
    return this.pulls.pull(auth, String(cursor || '0'));
  }
}
