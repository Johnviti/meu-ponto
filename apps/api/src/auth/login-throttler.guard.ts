import { Injectable, type ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { ApiException } from '../common/errors.js';
import type { AppConfig } from '../config.js';

/**
 * Por conta+IP e por IP. Só por conta permitiria a qualquer um travar o login de um colega.
 */
export const loginThrottlers = ({
  loginLimit,
  clientIpHeader,
}: AppConfig): ThrottlerModuleOptions => {
  const ip = (raw: Record<string, unknown>) => {
    const req = raw as unknown as Request;
    return (clientIpHeader && req.get(clientIpHeader)) || String(req.ip);
  };
  return [
    {
      name: 'account',
      ttl: 60_000,
      limit: loginLimit.perAccount,
      getTracker: (req) => {
        const username: unknown = (req.body as { username?: unknown } | undefined)?.username;
        return `${ip(req)}|${typeof username === 'string' ? username.trim().toLowerCase().slice(0, 320) : ''}`;
      },
    },
    { name: 'ip', ttl: 60_000, limit: loginLimit.perIp, getTracker: ip },
  ];
};

@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(_context: ExecutionContext): Promise<void> {
    throw new ApiException(
      429,
      'TOO_MANY_ATTEMPTS',
      'Muitas tentativas. Aguarde um minuto e tente de novo.',
    );
  }
}
