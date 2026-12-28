import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type {
  LoginRequest,
  LoginResponse,
  PasswordChange,
  RefreshRequest,
  Tokens,
} from '@meuponto/shared';
import { audit } from '../common/audit.js';
import { ApiException } from '../common/errors.js';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { DATABASE, lockUser, type Database, type Queryable } from '../database/database.js';
import { toUserProfile, type UserRow } from '../sync/records.js';
import { hashPassword, verifyPassword } from './password.js';
import { hashToken, issueRefreshToken, revokeFamily, revokeSessions } from './tokens.js';

/**
 * Quem perdeu a resposta da renovação pode repetir o token anterior neste prazo, que cobre um
 * computador desligado durante a noite. Só vale enquanto o token novo não der sinal de uso.
 */
const REFRESH_GRACE_MS = 24 * 3_600_000;

export interface AuthContext {
  userId: string;
  deviceId: string;
}

type DeviceStatus = 'primary' | 'secondary' | 'blocked';

const invalidCredentials = () =>
  new ApiException(401, 'INVALID_CREDENTIALS', 'Usuário ou senha incorretos.');
const invalidSession = () =>
  new ApiException(401, 'INVALID_TOKEN', 'Sessão expirada. Entre novamente.');
const userInactive = () =>
  new ApiException(403, 'USER_INACTIVE', 'Usuário inativo. Procure o administrador.');
const passwordChangeRequired = () =>
  new ApiException(403, 'PASSWORD_CHANGE_REQUIRED', 'Crie a sua senha para continuar.');
const deviceBlocked = () =>
  new ApiException(
    403,
    'DEVICE_BLOCKED',
    'Este computador foi bloqueado. Procure o administrador.',
  );
const deviceNotAllowed = () =>
  new ApiException(
    403,
    'DEVICE_NOT_ALLOWED',
    'Já existe um computador principal para este usuário. Peça a liberação ao administrador.',
  );

@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(JwtService) private readonly jwt: JwtService,
  ) {}

  async login({ username, password, device }: LoginRequest): Promise<LoginResponse> {
    const user = await this.identify(username, password);
    // Nenhuma sessão nasce da senha inicial, que passou pela mão de outra pessoa.
    if (user.must_change_password) throw passwordChangeRequired();
    return this.open(user, device);
  }

  async changePassword(input: PasswordChange): Promise<LoginResponse> {
    const { username, password, newPassword, device } = input;
    const user = await this.identify(username, password);
    if (newPassword === password)
      throw new ApiException(400, 'VALIDATION', 'Escolha uma senha diferente da atual.');
    if (newPassword.toLowerCase() === user.username)
      throw new ApiException(400, 'VALIDATION', 'A senha não pode ser igual ao usuário.');
    const passwordHash = await hashPassword(newPassword);
    await this.db.transaction(async (tx) => {
      await lockUser(tx, user.id);
      // Se a senha mudou desde a conferência, a informada já não vale.
      const [changed] = await tx.query(
        `update users set password_hash = $2, must_change_password = false
         where id = $1 and password_hash = $3 returning id`,
        [user.id, passwordHash, user.password_hash],
      );
      if (!changed) throw invalidCredentials();
      await revokeSessions(tx, user.id);
      await audit(tx, { actor: 'colaborador', action: 'user.password_changed', userId: user.id });
    });
    return this.open(user, device);
  }

  private async identify(username: string, password: string): Promise<UserRow> {
    const [user] = await this.db.query<UserRow>('select * from users where username = $1', [
      username,
    ]);
    const valid = await verifyPassword(password, user?.password_hash);
    if (!user || !valid) {
      if (user)
        await audit(this.db, {
          actor: 'desconhecido',
          action: 'auth.login_failed',
          userId: user.id,
        });
      throw invalidCredentials();
    }
    if (user.status !== 'active') throw userInactive();
    return user;
  }

  private async open(user: UserRow, device: LoginRequest['device']): Promise<LoginResponse> {
    const owner = { userId: user.id, deviceId: device.id.toLowerCase() };
    // As recusas voltam como valor: lançar aqui dentro desfaria também o registro na auditoria.
    const outcome = await this.db.transaction(async (tx) => {
      await lockUser(tx, user.id);
      const status = await this.registerDevice(tx, owner, device);
      const refused = status !== 'primary' && status !== 'secondary';
      await audit(tx, {
        actor: 'colaborador',
        action: refused ? 'auth.device_refused' : 'auth.login',
        ...owner,
        detail: { status, device: device.name },
      });
      if (refused) return { status };
      await tx.query('delete from refresh_tokens where user_id = $1 and expires_at < $2', [
        user.id,
        this.config.now().toISOString(),
      ]);
      await revokeSessions(tx, owner.userId, owner.deviceId);
      const familyId = randomUUID();
      const issued = await issueRefreshToken(tx, owner, this.config.now(), familyId);
      return { status, session: { ...issued, familyId } };
    });
    if (outcome.status === 'blocked') throw deviceBlocked();
    if (outcome.status === 'not_allowed') throw deviceNotAllowed();
    return {
      accessToken: await this.accessToken(owner, outcome.session!),
      refreshToken: outcome.session!.token,
      user: toUserProfile(user),
      deviceStatus: outcome.status,
    };
  }

  private async registerDevice(
    tx: Queryable,
    { userId, deviceId }: AuthContext,
    device: LoginRequest['device'],
  ): Promise<DeviceStatus | 'not_allowed'> {
    const devices = await tx.query<{ id: string; status: DeviceStatus }>(
      'select id, status from devices where user_id = $1',
      [userId],
    );
    const current = devices.find((d) => d.id === deviceId)?.status;
    if (current === 'blocked') return 'blocked';
    const otherPrimary = devices.some((d) => d.id !== deviceId && d.status === 'primary');
    if (otherPrimary && this.config.devicePolicy === 'block') return 'not_allowed';
    const status = otherPrimary ? 'secondary' : 'primary';
    await tx.query(
      `insert into devices (user_id, id, name, platform, app_version, status, last_login_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (user_id, id) do update set name = excluded.name, platform = excluded.platform,
         app_version = excluded.app_version, status = excluded.status, last_login_at = excluded.last_login_at`,
      [userId, deviceId, device.name, device.platform, device.appVersion, status],
    );
    return status;
  }

  async refresh({ refreshToken, deviceId }: RefreshRequest): Promise<Tokens> {
    const now = this.config.now();
    const tokenHash = hashToken(refreshToken);
    const outcome = await this.db.transaction(async (tx) => {
      const [holder] = await tx.query<{ user_id: string }>(
        'select user_id from refresh_tokens where token_hash = $1',
        [tokenHash],
      );
      if (!holder) return { denied: 'token' };
      // Também evita que uma renovação em curso sobreviva a uma troca de senha ou a um bloqueio.
      await lockUser(tx, holder.user_id);
      const [token] = await tx.query<{
        id: string;
        family_id: string;
        user_id: string;
        device_id: string;
        expires_at: string;
        rotated_at: string | null;
        revoked_at: string | null;
      }>('select * from refresh_tokens where token_hash = $1', [tokenHash]);
      if (!token || token.device_id !== deviceId.toLowerCase()) return { denied: 'token' };

      const owner = { userId: token.user_id, deviceId: token.device_id };
      const familyId = token.family_id;
      const reused = async () => {
        // Token que já devia estar fora de uso: alguém tem uma cópia. Ninguém da família continua.
        if (await revokeFamily(tx, familyId, now))
          await audit(tx, { actor: 'sistema', action: 'auth.refresh_reused', ...owner });
        return { denied: 'token' };
      };
      if (token.revoked_at) return reused();
      if (Date.parse(token.expires_at) <= now.getTime()) return { denied: 'token' };
      const denied = await accessDenied(tx, owner, familyId);
      if (denied) return { denied };

      if (token.rotated_at) {
        const successorUsed = await tx.query(
          'select 1 from refresh_tokens where parent_id = $1 and (rotated_at is not null or used_at is not null) limit 1',
          [token.id],
        );
        const late = now.getTime() - Date.parse(token.rotated_at) > REFRESH_GRACE_MS;
        if (late || successorUsed.length) return reused();
        // Um só ramo vivo: se o sucessor anterior aparecer depois, cai no reuso acima.
        await tx.query(
          'update refresh_tokens set revoked_at = $2 where parent_id = $1 and revoked_at is null',
          [token.id, now.toISOString()],
        );
      } else {
        await tx.query('update refresh_tokens set rotated_at = $2 where id = $1', [
          token.id,
          now.toISOString(),
        ]);
      }
      const issued = await issueRefreshToken(tx, owner, now, familyId, token.id);
      return { owner, session: { ...issued, familyId } };
    });
    if (!outcome.owner) throw denial(outcome.denied);
    return {
      accessToken: await this.accessToken(outcome.owner, outcome.session),
      refreshToken: outcome.session.token,
    };
  }

  async logout(refreshToken: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [token] = await tx.query<{ user_id: string; family_id: string }>(
        'select user_id, family_id from refresh_tokens where token_hash = $1',
        [hashToken(refreshToken)],
      );
      if (!token) return;
      await lockUser(tx, token.user_id);
      await revokeFamily(tx, token.family_id, this.config.now());
    });
  }

  /** Valida o token e confere no banco a sessão, o usuário e o dispositivo: sair ou bloquear vale na hora. */
  async authenticate(accessToken: string): Promise<AuthContext> {
    const claims = await this.jwt
      .verifyAsync<{ sub: string; deviceId: string; sessionId: string; refreshId: string }>(
        accessToken,
      )
      .catch(() => null);
    if (!claims) throw invalidSession();
    const owner = { userId: claims.sub, deviceId: claims.deviceId };
    const denied = await accessDenied(this.db, owner, claims.sessionId);
    if (denied) throw denial(denied);
    await this.db.query(
      'update refresh_tokens set used_at = now() where id = $1 and used_at is null',
      [claims.refreshId ?? null],
    );
    return owner;
  }

  private accessToken(
    { userId, deviceId }: AuthContext,
    session: { id: string; familyId: string },
  ): Promise<string> {
    return this.jwt.signAsync(
      { deviceId, sessionId: session.familyId, refreshId: session.id },
      { subject: userId },
    );
  }
}

const denial = (reason: string | undefined): ApiException =>
  reason === 'user' ? userInactive() : reason === 'device' ? deviceBlocked() : invalidSession();

async function accessDenied(
  q: Queryable,
  { userId, deviceId }: AuthContext,
  sessionId: string | undefined,
): Promise<string | null> {
  const [row] = await q.query<{ user_status: string; device_status: DeviceStatus; live: boolean }>(
    `select u.status as user_status, d.status as device_status, exists (
       select 1 from refresh_tokens t where t.family_id = $3 and t.user_id = d.user_id
         and t.device_id = d.id and t.revoked_at is null) as live
     from devices d join users u on u.id = d.user_id where d.user_id = $1 and d.id = $2`,
    [userId, deviceId, sessionId ?? null],
  );
  if (!row) return 'token';
  if (row.user_status !== 'active') return 'user';
  if (row.device_status === 'blocked') return 'device';
  return row.live ? null : 'token';
}
