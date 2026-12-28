import {
  loginRequestSchema,
  loginResponseSchema,
  passwordChangeSchema,
  tokensSchema,
  type DeviceInfo,
  type Tokens,
} from '@meuponto/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Session } from '../../contract/ipc';
import { ApiError, type ApiClient } from './api-client';
import { AppFailure } from './errors';
import { createVerifier } from './password';
import type { Store } from './store';

/** Cofre do sistema (safeStorage). Indisponível => tokens só em memória. */
export interface Vault {
  isAvailable(): boolean;
  encrypt(text: string): Uint8Array;
  decrypt(data: Uint8Array): string;
}

export const credentialsSchema = loginRequestSchema.pick({ username: true, password: true });
export const newPasswordSchema = passwordChangeSchema.omit({ device: true });
type Credentials = z.output<typeof credentialsSchema> & { newPassword?: string };

/** Uma sessão aberta. Cada login cria outro objeto: comparar a referência diz se ela ainda é a atual. */
export interface ActiveSession {
  readonly userId: string;
  readonly apiUrl: string;
  readonly deviceStatus: 'primary' | 'secondary';
  tokens: Tokens | null;
  needsReauth: boolean;
  refreshing?: Promise<void> | undefined;
}

export class SessionService {
  /** Baixa tudo para a sessão recém-criada; ligado ao SyncService em core.ts. */
  firstPull: (session: ActiveSession) => Promise<void> = async () => {};
  onChange: () => void = () => {};
  readonly deviceId: string;
  private active: ActiveSession | null;
  private loggingIn = false;

  constructor(
    private readonly store: Store,
    private readonly api: ApiClient,
    private readonly apiUrl: string,
    private readonly vault: Vault,
    private readonly device: Omit<DeviceInfo, 'id'>,
  ) {
    let deviceId = store.getMeta('deviceId');
    if (!deviceId) store.setMeta('deviceId', (deviceId = randomUUID()));
    this.deviceId = deviceId;
    this.active = this.load();
  }

  private load(): ActiveSession | null {
    const row = this.store.getSession();
    if (!row) return null;
    let tokens: Tokens | null = null;
    // Um token só pode ir para o servidor que o emitiu.
    if (row.tokens && row.apiUrl === this.apiUrl) {
      try {
        tokens = tokensSchema.parse(JSON.parse(this.vault.decrypt(row.tokens)));
      } catch {
        // Cifrado por outro usuário do Windows ou perfil restaurado: pede novo login.
      }
    }
    return { ...row, tokens, needsReauth: row.needsReauth || !tokens };
  }

  current(): ActiveSession | null {
    return this.active;
  }

  isCurrent(session: ActiveSession): boolean {
    return this.active === session;
  }

  require(): ActiveSession {
    if (!this.active) throw new AppFailure('UNAUTHENTICATED', 'Entre para continuar.');
    return this.active;
  }

  view(): Session | null {
    const config = this.active && this.store.getConfig(this.active.userId);
    if (!this.active || !config) return null;
    const { deviceStatus, needsReauth } = this.active;
    return {
      user: config.user,
      deviceStatus,
      needsReauth,
      roles: config.roles,
      tracksTime: config.tracksTime,
    };
  }

  private persist(session: ActiveSession): void {
    const tokens =
      session.tokens && this.vault.isAvailable()
        ? this.vault.encrypt(JSON.stringify(session.tokens))
        : null;
    this.store.saveSession({ ...session, tokens });
  }

  login(input: z.input<typeof credentialsSchema>): Promise<Session> {
    return this.enter(credentialsSchema.parse(input));
  }

  /** Troca a senha e entra com a nova. É o que a senha inicial permite fazer. */
  changePassword(input: z.input<typeof newPasswordSchema>): Promise<Session> {
    return this.enter(newPasswordSchema.parse(input));
  }

  private async enter(credentials: Credentials): Promise<Session> {
    if (this.loggingIn) throw new AppFailure('VALIDATION', 'Já há uma entrada em andamento.');
    this.loggingIn = true;
    try {
      return await this.doLogin(credentials);
    } finally {
      this.loggingIn = false;
    }
  }

  private async doLogin(credentials: Credentials): Promise<Session> {
    const { newPassword } = credentials;
    const changing = newPassword !== undefined;
    const { apiUrl } = this;
    const response = await this.api
      .request(`${apiUrl}/auth/${changing ? 'password' : 'login'}`, {
        body: { ...credentials, device: { id: this.deviceId, ...this.device } },
        schema: loginResponseSchema,
      })
      .catch((error: unknown) => {
        throw changing ? changeFailure(error) : loginFailure(error);
      });

    const session: ActiveSession = {
      userId: response.user.id,
      apiUrl,
      deviceStatus: response.deviceStatus,
      tokens: { accessToken: response.accessToken, refreshToken: response.refreshToken },
      needsReauth: false,
    };
    const verifier = await createVerifier(newPassword ?? credentials.password);
    this.store.upsertAccount(session.userId, apiUrl);
    try {
      await this.firstPull(session);
    } catch (error) {
      // Quem já usou este computador pode seguir com os dados locais; o sync tenta de novo depois.
      if (!this.store.getConfig(session.userId)) {
        this.revoke(session);
        throw error instanceof ApiError
          ? new AppFailure(
              'OFFLINE',
              changing
                ? 'Sua senha foi criada, mas não foi possível baixar seus dados. Volte e entre com a senha nova.'
                : 'Não foi possível baixar seus dados. Tente de novo.',
            )
          : error;
      }
    }

    const previous = this.active;
    this.store.db.transaction(() => {
      this.store.setPasswordVerifier(session.userId, verifier);
      this.persist(session);
    });
    this.active = session;
    // Do mesmo colaborador não: o servidor poderia derrubar junto a sessão que acabou de abrir.
    if (previous && previous.userId !== session.userId) this.revoke(previous);
    this.onChange();
    return this.view()!;
  }

  logout(): void {
    const session = this.active;
    if (!session) return;
    this.store.clearSession();
    this.active = null;
    this.revoke(session);
    this.onChange();
  }

  /** Avisa o servidor se der; sair não depende da rede. */
  private revoke(session: ActiveSession): void {
    if (!session.tokens) return;
    const { accessToken, refreshToken } = session.tokens;
    session.tokens = null;
    this.api
      .request(`${session.apiUrl}/auth/logout`, {
        body: { refreshToken, deviceId: this.deviceId },
        accessToken,
        schema: z.unknown(),
        timeoutMs: 5_000,
      })
      .catch(() => {});
  }

  /** Chamada autenticada; em 401 renova o token uma única vez. */
  async authorized<T>(
    session: ActiveSession,
    call: (accessToken: string) => Promise<T>,
  ): Promise<T> {
    const token = session.tokens?.accessToken;
    if (!token) throw new ApiError(401, 'Entre novamente para sincronizar.');
    try {
      return await call(token);
    } catch (error) {
      if (!isUnauthorized(error)) throw error;
    }
    if (session.tokens?.accessToken === token) await this.refresh(session);
    const renewed = session.tokens?.accessToken;
    if (!renewed) throw new ApiError(401, 'Entre novamente para sincronizar.');
    try {
      return await call(renewed);
    } catch (error) {
      if (isUnauthorized(error)) this.expire(session);
      throw error;
    }
  }

  private refresh(session: ActiveSession): Promise<void> {
    session.refreshing ??= this.doRefresh(session).finally(() => (session.refreshing = undefined));
    return session.refreshing;
  }

  private async doRefresh(session: ActiveSession): Promise<void> {
    try {
      const tokens = await this.api.request(`${session.apiUrl}/auth/refresh`, {
        body: { refreshToken: session.tokens!.refreshToken, deviceId: this.deviceId },
        schema: tokensSchema,
      });
      // Grava antes de usar: o token antigo já não vale, e perder o novo obrigaria a entrar de novo.
      const next = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
      if (this.isCurrent(session)) this.persist({ ...session, tokens: next });
      session.tokens = next;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        this.expire(session);
        throw new ApiError(401, error.message);
      }
      throw error;
    }
  }

  /** Servidor recusou a sessão. Marcações continuam funcionando e a fila fica guardada. */
  private expire(session: ActiveSession): void {
    session.tokens = null;
    session.needsReauth = true;
    if (!this.isCurrent(session)) return;
    this.persist(session);
    this.onChange();
  }
}

const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401;

function loginFailure(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  if (error.status === null)
    return new AppFailure('OFFLINE', 'É preciso internet para entrar. Verifique a conexão.');
  if (error.status === 401)
    return new AppFailure('INVALID_CREDENTIALS', 'Usuário ou senha incorretos.');
  if (error.code === 'PASSWORD_CHANGE_REQUIRED')
    return new AppFailure('PASSWORD_CHANGE', error.message);
  // Colaborador inativo, computador bloqueado, excesso de tentativas: o servidor explica.
  if ([400, 403, 429].includes(error.status)) return new AppFailure('VALIDATION', error.message);
  return new AppFailure('INTERNAL', error.message);
}

/** Sem a resposta não há como saber se a senha já mudou. */
function changeFailure(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  if (error.status === null || error.status >= 500)
    return new AppFailure(
      'OFFLINE',
      'O servidor não confirmou a troca. Volte e tente entrar com a senha nova; se não der, use a inicial.',
    );
  if (error.status === 401)
    return new AppFailure(
      'INVALID_CREDENTIALS',
      'A senha inicial não vale mais. Se você já criou a sua, volte e entre com ela.',
    );
  return loginFailure(error);
}
