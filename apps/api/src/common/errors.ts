import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { ApiErrorBody } from '@meuponto/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { InputError, NotFoundError, SetupError } from '../config.js';

export class ApiException extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
  ) {
    super({ code, message } satisfies ApiErrorBody, status);
  }
}

export function parseBody<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const custom = parsed.error.issues.find((i) => i.code === 'custom')?.message;
  if (custom) throw new ApiException(400, 'VALIDATION', custom);
  const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].filter(Boolean);
  throw new ApiException(
    400,
    'VALIDATION',
    `Dados inválidos${fields.length ? `: ${fields.join(', ')}` : ''}.`,
  );
}

const BY_STATUS: Record<number, ApiErrorBody> = {
  401: { code: 'UNAUTHENTICATED', message: 'Sessão inválida ou expirada.' },
  403: { code: 'FORBIDDEN', message: 'Acesso negado.' },
  404: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Envio grande demais. Envie menos itens por vez.' },
};
const BAD_REQUEST: ApiErrorBody = { code: 'BAD_REQUEST', message: 'Requisição inválida.' };
const INTERNAL: ApiErrorBody = {
  code: 'INTERNAL',
  message: 'Erro interno. Tente novamente em instantes.',
};

/** Tudo sai como {code, message}; o detalhe de um erro inesperado fica só no log. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Erro');

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof ApiException) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    // Operação recusada com explicação para quem pediu (ex.: solicitação já decidida).
    if (error instanceof SetupError) {
      const [status, code] =
        error instanceof NotFoundError
          ? [404, 'NOT_FOUND']
          : error instanceof InputError
            ? [400, 'VALIDATION']
            : [409, 'NOT_POSSIBLE'];
      response.status(status).json({ code, message: error.message } satisfies ApiErrorBody);
      return;
    }
    // O body-parser lança erros do http-errors, que têm status mas não são HttpException.
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : Number((error as { status?: unknown } | null)?.status);
    if (status >= 400 && status < 500) {
      response.status(status).json(BY_STATUS[status] ?? BAD_REQUEST);
      return;
    }
    this.logger.error(
      error instanceof Error ? (error.stack ?? error.message) : 'Erro desconhecido',
    );
    response.status(500).json(INTERNAL);
  }
}
