import {
  createParamDecorator,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { ManagementScope, Role } from '@meuponto/shared';
import type { Request } from 'express';
import { hasRecords, teamOf, type Actor } from '../admin/operations.js';
import type { AuthContext } from '../auth/auth.service.js';
import { ApiException } from '../common/errors.js';
import { NotFoundError } from '../config.js';
import { DATABASE, type Database, type Queryable } from '../database/database.js';

/** Quem está consultando e até onde enxerga. */
export interface Viewer {
  userId: string;
  name: string;
  scope: ManagementScope;
}

const ROLE_FOR: Record<ManagementScope, Role> = { team: 'manager', hr: 'hr' };

type ManagedRequest = Request & { auth?: AuthContext; viewer?: Viewer };

/** O papel é lido do banco a cada chamada: tirar o papel de alguém vale na hora. */
async function findViewer(
  q: Queryable,
  userId: string,
  scope: ManagementScope,
): Promise<Viewer | null> {
  const [user] = await q.query<{ name: string }>(
    `select u.name from users u join user_roles r on r.user_id = u.id
     where u.id = $1 and u.status = 'active' and r.role = $2`,
    [userId, ROLE_FOR[scope]],
  );
  return user ? { userId, name: user.name, scope } : null;
}

const forbidden = () =>
  new ApiException(403, 'FORBIDDEN', 'Você não tem mais acesso a esta área. Procure o RH.');

/** Depois do AuthGuard. A rota sem :scope é só do RH. */
@Injectable()
export class ManagementGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ManagedRequest>();
    const scope = request.params.scope ?? 'hr';
    if (scope !== 'team' && scope !== 'hr')
      throw new ApiException(404, 'NOT_FOUND', 'Recurso não encontrado.');
    const viewer = await findViewer(this.db, request.auth!.userId, scope);
    if (!viewer) throw forbidden();
    request.viewer = viewer;
    return true;
  }
}

/** Só em rotas com ManagementGuard. */
export const CurrentViewer = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<ManagedRequest>().viewer!,
);

/** Para o filtro "($n::uuid is null or id in teamOf($n))" das consultas. */
export const managerFilter = (viewer: Viewer): string | null =>
  viewer.scope === 'team' ? viewer.userId : null;

/** Quem não é da equipe não existe para o gestor: a resposta não revela que há um cadastro. */
export async function assertVisible(q: Queryable, viewer: Viewer, userId: string): Promise<void> {
  const [person] = await q.query(
    `select 1 from users where id = $1
       and ($2::uuid is null or (id in ${teamOf('$2')} and status = 'active'))`,
    [userId, managerFilter(viewer)],
  );
  if (!person) throw new NotFoundError('Registro não encontrado ou fora da sua equipe.');
}

/**
 * Confere tudo de novo dentro da transação: papel e equipe podem ter mudado desde o guard.
 * ownSetup: a primeira pessoa do RH não tem quem a cadastre, então pode completar o próprio cadastro
 * enquanto não registrou nada.
 * ownPunches: o RH também acerta o próprio ponto; o nome de quem ajustou fica no cartão e na auditoria.
 */
export const actorOf = (viewer: Viewer, { ownSetup = false, ownPunches = false } = {}): Actor => ({
  by: viewer.name,
  byId: viewer.userId,
  authorize: async (tx, userId) => {
    if (!(await findViewer(tx, viewer.userId, viewer.scope))) throw forbidden();
    if (userId === null) return;
    if (userId === viewer.userId) {
      if (ownPunches && viewer.scope === 'hr') return;
      if (ownSetup && !(await hasRecords(tx, userId))) return;
      throw new ApiException(
        403,
        'OWN_RECORD',
        'Ninguém muda o próprio cadastro nem o próprio acesso, e só o RH acerta o próprio ponto. Peça a outra pessoa.',
      );
    }
    await assertVisible(tx, viewer, userId);
  },
});
