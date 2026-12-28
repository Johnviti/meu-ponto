import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Queryable } from '../database/database.js';

const REFRESH_DAYS = 60;

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** familyId identifica a sessão: nasce no login, passa por todas as renovações e vai no JWT. */
export async function issueRefreshToken(
  tx: Queryable,
  owner: { userId: string; deviceId: string },
  now: Date,
  familyId: string,
  parentId: string | null = null,
): Promise<{ id: string; token: string }> {
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  await tx.query(
    `insert into refresh_tokens (id, family_id, parent_id, user_id, device_id, token_hash, created_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      familyId,
      parentId,
      owner.userId,
      owner.deviceId,
      hashToken(token),
      now.toISOString(),
      new Date(now.getTime() + REFRESH_DAYS * 86_400_000).toISOString(),
    ],
  );
  return { id, token };
}

/** Encerra as sessões do usuário, em um dispositivo ou em todos. */
export async function revokeSessions(
  tx: Queryable,
  userId: string,
  deviceId?: string,
): Promise<void> {
  await tx.query(
    `update refresh_tokens set revoked_at = now()
     where user_id = $1 and ($2::uuid is null or device_id = $2) and revoked_at is null`,
    [userId, deviceId ?? null],
  );
}

/** Devolve se havia algo a encerrar. */
export async function revokeFamily(tx: Queryable, familyId: string, now: Date): Promise<boolean> {
  const rows = await tx.query(
    'update refresh_tokens set revoked_at = $2 where family_id = $1 and revoked_at is null returning id',
    [familyId, now.toISOString()],
  );
  return rows.length > 0;
}
