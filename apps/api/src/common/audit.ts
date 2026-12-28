import type { Queryable } from '../database/database.js';

export interface AuditEvent {
  /** Quem fez: "colaborador", "sistema" ou o nome informado na CLI. */
  actor: string;
  /** Usuário do aplicativo que decidiu por outro (gestor ou RH). */
  actorId?: string | null;
  action: string;
  userId?: string | null;
  deviceId?: string | null;
  entityId?: string | null;
  detail?: Record<string, unknown>;
}

/** jsonb não aceita \0 nem surrogate solto; a auditoria não pode falhar por causa do que audita. */
const storable = (_key: string, value: unknown) =>
  typeof value === 'string' ? value.replaceAll('\0', '').toWellFormed() : value;

export async function audit(q: Queryable, event: AuditEvent): Promise<void> {
  await q.query(
    `insert into audit_logs (actor, action, user_id, device_id, entity_id, detail, actor_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      event.actor,
      event.action,
      event.userId ?? null,
      event.deviceId ?? null,
      event.entityId ?? null,
      event.detail ? JSON.stringify(event.detail, storable) : null,
      event.actorId ?? null,
    ],
  );
}
