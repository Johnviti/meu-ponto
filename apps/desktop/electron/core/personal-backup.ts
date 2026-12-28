import {
  adjustmentRequestSchema,
  reportSignatureSchema,
  timeEntrySchema,
  uuidSchema,
} from '@meuponto/shared';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { LocalBackup } from '../../contract/ipc';
import type { Clock } from './clock';
import type { SavedRecord, Store } from './store';

const DAILY = /^ponto-\d{4}-\d{2}-\d{2}\.json$/;
const DAILY_KEPT = 7;

const saved = {
  recordedAtServer: z.string().nullable(),
  conflictReason: z.string().nullable(),
  /** null: não nasceu neste computador, veio do servidor. */
  queue: z
    .object({
      status: z.enum(['pending', 'syncing', 'synced', 'retry', 'conflict', 'rejected']),
      lastError: z.string().nullable(),
      createdAt: z.string(),
    })
    .nullable(),
};
const contentSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  userId: uuidSchema,
  name: z.string().nullable(),
  registration: z.string().nullable(),
  apiUrl: z.string(),
  /** O servidor só aceita um registro vindo do computador em que ele foi feito. */
  deviceId: uuidSchema,
  records: z.array(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('time_entry'), payload: timeEntrySchema, ...saved }),
      z.object({
        kind: z.literal('adjustment_request'),
        payload: adjustmentRequestSchema,
        ...saved,
      }),
      z.object({ kind: z.literal('report_signature'), payload: reportSignatureSchema, ...saved }),
    ]),
  ),
});
type Content = z.infer<typeof contentSchema>;

const digest = (content: unknown) =>
  createHash('sha256').update(JSON.stringify(content)).digest('hex');

/**
 * Cópia de cada pessoa, em uma pasta só dela: um arquivo por dia, regravado a cada marcação,
 * solicitação ou assinatura. Cobre o que a cópia diária do banco não tem: o que foi feito depois
 * dela e ainda não chegou ao servidor. Sem senha nem tokens.
 */
export class PersonalBackup {
  private readonly dirty = new Set<string>();
  private readonly last = new Map<string, Omit<LocalBackup, 'failed'>>();
  private readonly failed = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly root: string,
    private readonly clock: Clock,
  ) {}

  folder(userId: string): string {
    return join(this.root, uuidSchema.parse(userId));
  }

  markChanged(userId: string): void {
    this.dirty.add(userId);
  }

  /** Nunca lança: a marcação já está gravada no banco e uma falha aqui não pode virar erro dela. */
  flush(): void {
    for (const userId of this.dirty) this.write(userId);
  }

  /** Garante a cópia de hoje de todos que usam este computador. */
  daily(): void {
    for (const userId of this.store.accountIds())
      if (!existsSync(join(this.folder(userId), this.fileName()))) this.write(userId);
  }

  private fileName(): string {
    return `ponto-${new Date(this.clock.now()).toISOString().slice(0, 10)}.json`;
  }

  private write(userId: string): void {
    try {
      const account = this.store.getAccount(userId);
      const deviceId = this.store.getMeta('deviceId');
      if (!account || !deviceId) return;
      const user = this.store.getConfig(userId)?.user;
      const records = this.store.exportRecords(userId);
      const content: Content = {
        version: 1,
        savedAt: new Date(this.clock.now()).toISOString(),
        userId,
        name: user?.name ?? null,
        registration: user?.registration ?? null,
        apiUrl: account.apiUrl,
        deviceId,
        records,
      };
      const dir = this.folder(userId);
      mkdirSync(dir, { recursive: true });
      writeDurably(
        join(dir, this.fileName()),
        JSON.stringify({ sha256: digest(content), content }, null, 1),
      );
      for (const old of dailyFiles(dir).slice(DAILY_KEPT)) rmSync(join(dir, old), { force: true });
      this.last.set(userId, summary(content));
      this.failed.delete(userId);
      this.dirty.delete(userId);
    } catch (error) {
      // Continua em `dirty`: a próxima mudança ou sincronização tenta de novo.
      console.error('Falha na cópia de segurança pessoal', error);
      this.dirty.add(userId);
      this.failed.add(userId);
    }
  }

  state(userId: string): LocalBackup {
    if (!this.last.has(userId)) {
      const content = this.newest(this.folder(userId));
      if (content) this.last.set(userId, summary(content));
    }
    return {
      ...(this.last.get(userId) ?? { savedAt: null, recordCount: 0, unsentCount: 0 }),
      failed: this.failed.has(userId),
    };
  }

  /**
   * O banco se perdeu ou voltou de uma cópia antiga: devolve a ele o que só existe aqui. O que não
   * tinha sido enviado volta para a fila. Repetir não duplica: cada registro tem o seu id.
   */
  restore(): number {
    if (!existsSync(this.root)) return 0;
    let unsent = 0;
    for (const userId of readdirSync(this.root)) {
      if (!uuidSchema.safeParse(userId).success) continue;
      try {
        const content = this.newest(this.folder(userId));
        if (content?.userId !== userId) continue;
        if (!this.store.getMeta('deviceId')) this.store.setMeta('deviceId', content.deviceId);
        unsent += this.store.restoreRecords(userId, content.apiUrl, content.records);
      } catch (error) {
        // O arquivo de um não impede recuperar o dos outros.
        console.error('Falha ao recuperar a cópia pessoal', error);
      }
    }
    return unsent;
  }

  /** A cópia íntegra mais recente. */
  private newest(dir: string): Content | null {
    for (const name of dailyFiles(dir)) {
      try {
        const file = JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
          sha256?: unknown;
          content?: unknown;
        };
        if (file.sha256 !== digest(file.content)) throw new Error('conteúdo alterado ou truncado');
        return contentSchema.parse(file.content);
      } catch (error) {
        console.error(`Cópia pessoal ignorada: ${name}`, error);
      }
    }
    return null;
  }
}

const isUnsent = ({ queue }: SavedRecord) =>
  queue !== null && ['pending', 'syncing', 'retry'].includes(queue.status);

const summary = ({ savedAt, records }: Content) => ({
  savedAt,
  recordCount: records.length,
  unsentCount: records.filter(isUnsent).length,
});

/** Do mais recente ao mais antigo. */
function dailyFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => DAILY.test(name))
    .sort()
    .reverse();
}

/** O nome final só passa a apontar para o arquivo novo quando ele está inteiro no disco. */
function writeDurably(path: string, text: string): void {
  const partial = `${path}.parcial`;
  const file = openSync(partial, 'w');
  try {
    writeFileSync(file, text);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(partial, path);
}
