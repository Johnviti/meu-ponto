import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { loginRequestSchema, refreshRequestSchema } from '@meuponto/shared';
import { parseBody } from '../common/errors.js';
import { AuthService } from './auth.service.js';
import { LoginThrottlerGuard } from './login-throttler.guard.js';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @UseGuards(LoginThrottlerGuard)
  login(@Body() body: unknown) {
    return this.auth.login(parseBody(loginRequestSchema, body));
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() body: unknown) {
    return this.auth.refresh(parseBody(refreshRequestSchema, body));
  }

  /** Sem token de acesso: sair precisa funcionar mesmo com ele vencido. */
  @Post('logout')
  @HttpCode(204)
  logout(@Body() body: unknown) {
    return this.auth.logout(
      parseBody(refreshRequestSchema.pick({ refreshToken: true }), body).refreshToken,
    );
  }
}
