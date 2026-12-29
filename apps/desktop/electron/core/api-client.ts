import { apiErrorSchema } from '@meuponto/shared';
import type { z } from 'zod';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** status null = não houve resposta (sem rede, tempo esgotado). */
export class ApiError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
    /** O código que a API mandou junto. */
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/** Um servidor em plano gratuito dorme sem uso e leva perto de um minuto para acordar. */
const TIMEOUT_MS = 90_000;

export class ApiClient {
  /** Chegou uma resposta, de sucesso ou de erro: há caminho até o servidor. */
  onResponse: () => void = () => {};

  constructor(private readonly fetch: FetchLike) {}

  async request<T>(
    url: string,
    options: {
      body?: unknown;
      accessToken?: string;
      schema: z.ZodType<T>;
      timeoutMs?: number;
      signal?: AbortSignal | undefined;
    },
  ): Promise<T> {
    const { body, accessToken, schema, signal } = options;
    const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
    let response: Response;
    let text: string;
    try {
      response = await this.fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: 'omit',
        // Um redirecionamento levaria senha ou token a outro endereço.
        redirect: 'error',
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      text = await response.text();
    } catch {
      throw new ApiError(null, 'Sem conexão com o servidor.');
    }
    this.onResponse();

    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // Tratado abaixo: corpo inválido vira resposta inesperada.
    }
    if (!response.ok) {
      const known = apiErrorSchema.safeParse(json);
      throw new ApiError(
        response.status,
        known.success ? known.data.message : `O servidor respondeu com erro (${response.status}).`,
        known.success ? known.data.code : null,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      console.error(
        'Resposta inesperada da API',
        url.split('?')[0],
        parsed.error.issues.slice(0, 3),
      );
      throw new ApiError(response.status, 'O servidor enviou uma resposta inesperada.');
    }
    return parsed.data;
  }
}
