import { z } from 'zod';
import type { ErrorCode, Result } from '../../contract/ipc';

/** Erro esperado, com mensagem pronta para o colaborador. */
export class AppFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export async function toResult<T>(fn: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof AppFailure)
      return { ok: false, error: { code: error.code, message: error.message } };
    if (error instanceof z.ZodError) {
      const custom = error.issues.find((i) => i.code === 'custom')?.message;
      return { ok: false, error: { code: 'VALIDATION', message: custom ?? 'Dados inválidos.' } };
    }
    console.error(error);
    return { ok: false, error: { code: 'INTERNAL', message: 'Ocorreu um erro inesperado.' } };
  }
}
