import {
  addDays,
  remoteConfigSchema,
  type AdjustmentRequest,
  type PullResponse,
  type RemoteConfig,
  type ReportSignature,
  type SyncOperation,
  type SyncStatus,
  type TimeEntry,
} from '@meuponto/shared';
import type { SyncState } from '../../contract/ipc';
import type { Database } from './database';

const ENTRY_FIELDS = [
  'id',
  'userId',
  'deviceId',
  'eventType',
  'workDate',
  'occurredAtUtc',
  'localDatetime',
  'timezone',
  'utcOffset',
  'source',
  'adjustsEntryId',
  'isVoid',
  'clockSuspect',
  'clockNote',
  'createdAt',
] as const satisfies (keyof TimeEntry)[];
const REVIEW_FIELDS = [
  'status',
  'reviewedBy',
  'reviewedAt',
  'reviewNote',
  'excused',
] as const satisfies (keyof AdjustmentRequest)[];
const REQUEST_FIELDS = [
  'id',
  'userId',
  'deviceId',
  'kind',
  'workDate',
  'timeEntryId',
  'eventType',
  'requestedLocalDatetime',
  'reason',
  'createdAt',
] as const satisfies (keyof AdjustmentRequest)[];
const ADJUSTMENT_FIELDS = [...REQUEST_FIELDS, ...REVIEW_FIELDS] as const;
const SIGNATURE_FIELDS = [
  'id',
  'userId',
  'deviceId',
  'reference',
  'periodStart',
  'periodEnd',
  'reportHash',
  'reportSnapshot',
  'statement',
  'signedAtUtc',
  'localDatetime',
  'timezone',
  'utcOffset',
] as const satisfies (keyof ReportSignature)[];

/** O SQLite não tem booleano. */
type StoredAdjustment = Omit<AdjustmentRequest, 'excused'> & { excused: number | null };
const toAdjustment = (row: StoredAdjustment): AdjustmentRequest => ({
  ...row,
  excused: row.excused === null ? null : row.excused === 1,
});
const toInteger = (value: boolean | null) => (value === null ? null : Number(value));

const snake = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const select = (fields: readonly string[]) => fields.map((f) => `${snake(f)} AS "${f}"`).join(', ');

/**
 * Assinaturas válidas (não recusadas) por ordem de gravação no servidor, da mais nova à mais antiga;
 * as ainda não enviadas serão gravadas depois. signed_at_utc não serve: é o relógio do computador.
 */
const RANKED_SIGNATURES = `
  SELECT id, row_number() OVER (
    PARTITION BY reference
    ORDER BY recorded_at_server IS NULL DESC, recorded_at_server DESC, rowid DESC
  ) AS position
  FROM report_signatures
  WHERE user_id = ? AND id NOT IN (SELECT id FROM sync_queue WHERE status = 'rejected')`;

export type QueueKind = SyncOperation['kind'];

const TABLES = {
  time_entry: 'time_entries',
  adjustment_request: 'adjustment_requests',
  report_signature: 'report_signatures',
} as const satisfies Record<QueueKind, string>;

export interface QueueItem {
  seq: number;
  id: string;
  kind: QueueKind;
  status: SyncStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
}

/** Um registro com tudo que o banco sabe dele, para a cópia de segurança pessoal. */
export type SavedRecord = SyncOperation & {
  recordedAtServer: string | null;
  conflictReason: string | null;
  queue: Pick<QueueItem, 'status' | 'lastError' | 'createdAt'> | null;
};

export interface SessionRow {
  userId: string;
  apiUrl: string;
  tokens: Uint8Array | null;
  deviceStatus: 'primary' | 'secondary';
  needsReauth: boolean;
}

/** Acesso ao banco. Toda leitura de dados do colaborador recebe o userId. */
export class Store {
  /** Dados que entram no cartão mudaram a partir deste dia (null = todos). */
  onReportDataChanged: (userId: string, fromDate: string | null) => void = () => {};
  /** Algo que entra na cópia pessoal mudou. */
  onRecordsChanged: (userId: string) => void = () => {};
  private configCache: { userId: string; config: RemoteConfig } | null = null;

  constructor(readonly db: Database) {}

  // ---------- meta, preferências ----------

  getMeta(key: string): string | null {
    return (
      this.db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value ?? null
    );
  }

  setMeta(key: string, value: string): void {
    this.db.run(
      'INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }

  getPreferences(): Record<string, unknown> {
    const rows = this.db.all<{ key: string; value: string }>('SELECT key, value FROM preferences');
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]));
  }

  setPreference(key: string, value: unknown): void {
    this.db.run(
      'INSERT INTO preferences VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value),
    );
  }

  // ---------- conta e sessão ----------

  upsertAccount(userId: string, apiUrl: string): void {
    // O cursor só faz sentido no servidor que o emitiu.
    this.db.run(
      `INSERT INTO accounts (user_id, api_url) VALUES (?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         cursor = CASE WHEN api_url = excluded.api_url THEN cursor ELSE NULL END,
         api_url = excluded.api_url`,
      userId,
      apiUrl,
    );
  }

  accountIds(): string[] {
    return this.db.all<{ id: string }>('SELECT user_id AS id FROM accounts').map((r) => r.id);
  }

  getAccount(userId: string) {
    return this.db.get<{
      apiUrl: string;
      cursor: string | null;
      lastSyncAt: string | null;
      passwordVerifier: string | null;
      failedAttempts: number;
      lockedUntil: string | null;
    }>(
      `SELECT ${select(['apiUrl', 'cursor', 'lastSyncAt', 'passwordVerifier', 'failedAttempts', 'lockedUntil'])}
       FROM accounts WHERE user_id = ?`,
      userId,
    );
  }

  setPasswordVerifier(userId: string, verifier: string): void {
    this.db.run(
      'UPDATE accounts SET password_verifier = ?, failed_attempts = 0, locked_until = NULL WHERE user_id = ?',
      verifier,
      userId,
    );
  }

  setPasswordAttempts(userId: string, failed: number, lockedUntil: string | null): void {
    this.db.run(
      'UPDATE accounts SET failed_attempts = ?, locked_until = ? WHERE user_id = ?',
      failed,
      lockedUntil,
      userId,
    );
  }

  setLastSync(userId: string, at: string): void {
    this.db.run('UPDATE accounts SET last_sync_at = ? WHERE user_id = ?', at, userId);
  }

  getConfig(userId: string): RemoteConfig | null {
    if (this.configCache?.userId === userId) return this.configCache.config;
    const row = this.db.get<{ config_json: string | null }>(
      'SELECT config_json FROM accounts WHERE user_id = ?',
      userId,
    );
    if (!row?.config_json) return null;
    const config = remoteConfigSchema.parse(JSON.parse(row.config_json));
    this.configCache = { userId, config };
    return config;
  }

  getSession(): SessionRow | null {
    const row = this.db.get<Omit<SessionRow, 'needsReauth'> & { needsReauth: number }>(
      `SELECT ${select(['userId', 'apiUrl', 'tokens', 'deviceStatus', 'needsReauth'])} FROM session`,
    );
    return row ? { ...row, needsReauth: row.needsReauth === 1 } : null;
  }

  saveSession(s: SessionRow): void {
    this.db.run(
      `INSERT INTO session (id, user_id, api_url, tokens, device_status, needs_reauth) VALUES (1, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, api_url = excluded.api_url,
         tokens = excluded.tokens, device_status = excluded.device_status, needs_reauth = excluded.needs_reauth`,
      s.userId,
      s.apiUrl,
      s.tokens,
      s.deviceStatus,
      s.needsReauth ? 1 : 0,
    );
  }

  clearSession(): void {
    this.db.run('DELETE FROM session');
  }

  // ---------- marcações, solicitações, assinaturas ----------

  private readEntries(where: string, ...params: string[]): TimeEntry[] {
    return this.db
      .all<Omit<TimeEntry, 'clockSuspect' | 'isVoid'> & { clockSuspect: number; isVoid: number }>(
        `SELECT ${select(ENTRY_FIELDS)} FROM time_entries WHERE ${where} ORDER BY local_datetime, id`,
        ...params,
      )
      .map((r) => ({ ...r, clockSuspect: r.clockSuspect === 1, isVoid: r.isVoid === 1 }));
  }

  entries(userId: string): TimeEntry[] {
    return this.readEntries('user_id = ?', userId);
  }

  entriesSince(userId: string, workDate: string): TimeEntry[] {
    return this.readEntries('user_id = ? AND work_date >= ?', userId, workDate);
  }

  entry(userId: string, id: string): TimeEntry | null {
    return this.readEntries('user_id = ? AND id = ?', userId, id)[0] ?? null;
  }

  lastPunchUtc(userId: string): string | null {
    return this.db.get<{ at: string | null }>(
      "SELECT max(occurred_at_utc) AS at FROM time_entries WHERE user_id = ? AND source = 'manual'",
      userId,
    )!.at;
  }

  /** Sem as que o servidor recusou: elas nunca chegarão a um gestor nem entram no cartão dele. */
  adjustments(userId: string): AdjustmentRequest[] {
    return this.db
      .all<StoredAdjustment>(
        `SELECT ${select(ADJUSTMENT_FIELDS)} FROM adjustment_requests
         WHERE user_id = ? AND id NOT IN (SELECT id FROM sync_queue WHERE user_id = ? AND status = 'rejected')
         ORDER BY created_at, id`,
        userId,
        userId,
      )
      .map(toAdjustment);
  }

  /** Última assinatura gravada do período; uma recusada pelo servidor não vale. */
  latestSignature(userId: string, reference: string): ReportSignature | null {
    const row = this.db.get<ReportSignature>(
      `SELECT ${select(SIGNATURE_FIELDS)} FROM report_signatures
       WHERE reference = ? AND id IN (SELECT id FROM (${RANKED_SIGNATURES}) WHERE position = 1)`,
      reference,
      userId,
    );
    return row ? { ...row } : null;
  }

  private insertOperation({ kind, payload }: SyncOperation): boolean {
    if (kind === 'time_entry') return this.insert('time_entries', ENTRY_FIELDS, payload);
    if (kind === 'adjustment_request')
      return this.insert('adjustment_requests', ADJUSTMENT_FIELDS, payload);
    return this.insert('report_signatures', SIGNATURE_FIELDS, payload);
  }

  private insert(table: string, fields: readonly string[], value: object): boolean {
    const columns = fields.map(snake).join(', ');
    const params = fields.map((f) => {
      const v = (value as Record<string, unknown>)[f];
      return (typeof v === 'boolean' ? Number(v) : v) as string | number | null;
    });
    return (
      this.db.run(
        `INSERT INTO ${table} (${columns}) VALUES (${fields.map(() => '?').join(', ')})`,
        ...params,
      ) > 0
    );
  }

  /** Grava o registro e o item da fila no mesmo COMMIT. */
  record(operation: SyncOperation, now: string): void {
    const { kind, payload } = operation;
    this.db.transaction(() => {
      if (!this.insertOperation(operation)) throw new Error(`Registro ${payload.id} já existe.`);
      this.db.run(
        'INSERT INTO sync_queue (id, user_id, kind, created_at) VALUES (?, ?, ?, ?)',
        payload.id,
        payload.userId,
        kind,
        now,
      );
    });
    if (kind !== 'report_signature') this.onReportDataChanged(payload.userId, payload.workDate);
    this.onRecordsChanged(payload.userId);
  }

  // ---------- cópia pessoal ----------

  /** Tudo que é da pessoa, na ordem em que foi gravado. */
  exportRecords(userId: string): SavedRecord[] {
    const queue = new Map(
      this.db
        .all<QueueItem>(
          `SELECT ${select(['seq', 'id', 'status', 'lastError', 'createdAt'])}
           FROM sync_queue WHERE user_id = ? ORDER BY seq`,
          userId,
        )
        .map((item) => [item.id, item]),
    );
    const records = Object.entries(TABLES).flatMap(([kind, table]) => {
      const meta = new Map(
        this.db
          .all<{ id: string; recordedAtServer: string | null; conflictReason: string | null }>(
            `SELECT ${select(['id', 'recordedAtServer', 'conflictReason'])}
             FROM ${table} WHERE user_id = ?`,
            userId,
          )
          .map((row) => [row.id, row]),
      );
      return this.payloads(userId, kind as QueueKind).map((payload) => {
        const { recordedAtServer, conflictReason } = meta.get(payload.id)!;
        const item = queue.get(payload.id);
        return {
          kind,
          payload,
          recordedAtServer,
          conflictReason,
          queue: item
            ? { status: item.status, lastError: item.lastError, createdAt: item.createdAt }
            : null,
        } as SavedRecord;
      });
    });
    const order = (r: SavedRecord) => queue.get(r.payload.id)?.seq ?? 0;
    return records.sort((a, b) => order(a) - order(b));
  }

  private payloads(userId: string, kind: QueueKind): SyncOperation['payload'][] {
    if (kind === 'time_entry') return this.entries(userId);
    const fields = kind === 'adjustment_request' ? ADJUSTMENT_FIELDS : SIGNATURE_FIELDS;
    return this.db
      .all<SyncOperation['payload']>(
        `SELECT ${select(fields)} FROM ${TABLES[kind]} WHERE user_id = ? ORDER BY rowid`,
        userId,
      )
      .map((row) =>
        kind === 'adjustment_request' ? toAdjustment(row as StoredAdjustment) : { ...row },
      );
  }

  /** Grava só o que falta; devolve quantos voltaram para a fila de envio. */
  restoreRecords(userId: string, apiUrl: string, records: readonly SavedRecord[]): number {
    let unsent = 0;
    this.db.transaction(() => {
      // Uma conta que já existe fica como está: trocar o endereço dela zeraria o cursor.
      if (!this.getAccount(userId)) this.upsertAccount(userId, apiUrl);
      for (const { recordedAtServer, conflictReason, queue, ...operation } of records) {
        const { id } = operation.payload;
        const table = TABLES[operation.kind];
        if (operation.payload.userId !== userId) continue;
        if (this.db.get(`SELECT 1 FROM ${table} WHERE id = ?`, id)) continue;
        this.insertOperation(operation);
        if (recordedAtServer)
          this.applyServerMeta(table, userId, id, recordedAtServer, conflictReason);
        if (!queue) continue;
        const waiting = ['pending', 'syncing', 'retry'].includes(queue.status);
        if (waiting) unsent++;
        this.db.run(
          `INSERT INTO sync_queue (id, user_id, kind, status, last_error, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          id,
          userId,
          operation.kind,
          waiting ? 'pending' : queue.status,
          waiting ? null : queue.lastError,
          queue.createdAt,
        );
      }
    });
    return unsent;
  }

  // ---------- fila ----------

  /** Sincronização interrompida (queda de energia, app encerrado) volta para a fila. */
  releaseStuck(): void {
    this.db.run("UPDATE sync_queue SET status = 'pending' WHERE status = 'syncing'");
  }

  unsynced(userId: string): QueueItem[] {
    return this.db.all<QueueItem>(
      `SELECT ${select(['seq', 'id', 'kind', 'status', 'attempts', 'nextAttemptAt', 'lastError', 'createdAt'])}
       FROM sync_queue WHERE user_id = ? AND status <> 'synced' ORDER BY seq`,
      userId,
    );
  }

  /** O que mostrar como não sincronizado. Uma assinatura contestada deixa de ser problema quando há outra mais nova. */
  openItems(userId: string): Omit<QueueItem, 'seq'>[] {
    // Contestada pelo servidor, mas feita em outro computador: não está na fila daqui.
    const foreign = this.db.all<Omit<QueueItem, 'seq'>>(
      `SELECT id, 'report_signature' AS kind, 'conflict' AS status, 0 AS attempts, NULL AS "nextAttemptAt",
              conflict_reason AS "lastError", signed_at_utc AS "createdAt"
       FROM report_signatures
       WHERE user_id = ? AND conflict_reason IS NOT NULL AND id NOT IN (SELECT id FROM sync_queue)
       ORDER BY rowid`,
      userId,
    );
    const superseded = new Set(
      this.db
        .all<{ id: string }>(
          `SELECT id FROM (${RANKED_SIGNATURES}) WHERE position > 1
           UNION ALL
           SELECT r.id FROM report_signatures r JOIN sync_queue q ON q.id = r.id AND q.status = 'rejected'
           WHERE r.user_id = ? AND EXISTS (
             SELECT 1 FROM report_signatures n
             WHERE n.user_id = r.user_id AND n.reference = r.reference AND n.rowid > r.rowid
               AND n.id NOT IN (SELECT id FROM sync_queue WHERE status = 'rejected'))`,
          userId,
          userId,
        )
        .map((r) => r.id),
    );
    for (const id of this.resolvedEntries(userId)) superseded.add(id);
    return [...this.unsynced(userId), ...foreign].filter(
      (i) => !((i.status === 'conflict' || i.status === 'rejected') && superseded.has(i.id)),
    );
  }

  operation(userId: string, item: Pick<QueueItem, 'id' | 'kind'>): SyncOperation {
    if (item.kind === 'time_entry')
      return { kind: item.kind, payload: this.entry(userId, item.id)! };
    const [table, fields] =
      item.kind === 'adjustment_request'
        ? ['adjustment_requests', ADJUSTMENT_FIELDS]
        : ['report_signatures', SIGNATURE_FIELDS];
    const payload = this.db.get(
      `SELECT ${select(fields)} FROM ${table} WHERE user_id = ? AND id = ?`,
      userId,
      item.id,
    );
    return {
      kind: item.kind,
      payload:
        item.kind === 'adjustment_request'
          ? toAdjustment(payload as unknown as StoredAdjustment)
          : { ...payload },
    } as SyncOperation;
  }

  markSyncing(ids: readonly string[]): void {
    this.db.transaction(() => {
      for (const id of ids)
        this.db.run(
          "UPDATE sync_queue SET status = 'syncing', attempts = attempts + 1 WHERE id = ?",
          id,
        );
    });
  }

  markRetry(ids: readonly string[], error: string, nextAttemptAt: string): void {
    this.db.transaction(() => {
      for (const id of ids)
        this.db.run(
          "UPDATE sync_queue SET status = 'retry', last_error = ?, next_attempt_at = ? WHERE id = ? AND status = 'syncing'",
          error,
          nextAttemptAt,
          id,
        );
    });
  }

  settle(
    userId: string,
    id: string,
    status: 'synced' | 'conflict' | 'rejected',
    reason: string | null,
  ): void {
    const changed = this.db.run(
      `UPDATE sync_queue SET status = ?, last_error = ?, next_attempt_at = NULL
       WHERE id = ? AND user_id = ? AND (status <> ? OR last_error IS NOT ?)`,
      status,
      reason,
      id,
      userId,
      status,
      reason,
    );
    if (changed) this.onRecordsChanged(userId);
    // Solicitação recusada sai do cartão.
    if (changed && status === 'rejected') this.onReportDataChanged(userId, null);
  }

  counts(userId: string): Pick<SyncState, 'pendingCount' | 'problemCount'> {
    const items = this.openItems(userId);
    const problemCount = items.filter(
      (i) => i.status === 'conflict' || i.status === 'rejected',
    ).length;
    return { pendingCount: items.length - problemCount, problemCount };
  }

  /** Só o que não está sincronizado; ausente no mapa = 'synced'. */
  syncStatuses(userId: string): Map<string, SyncStatus> {
    const rows = this.db.all<{ id: string; status: SyncStatus }>(
      `SELECT id, 'conflict' AS status FROM time_entries WHERE user_id = ? AND conflict_reason IS NOT NULL
       UNION ALL SELECT id, 'conflict' FROM adjustment_requests WHERE user_id = ? AND conflict_reason IS NOT NULL
       UNION ALL SELECT id, 'conflict' FROM report_signatures WHERE user_id = ? AND conflict_reason IS NOT NULL
       UNION ALL SELECT id, status FROM sync_queue WHERE user_id = ? AND status <> 'synced'`,
      userId,
      userId,
      userId,
      userId,
    );
    const resolved = this.resolvedEntries(userId);
    return new Map(
      rows
        .filter((r) => !(r.status === 'conflict' && resolved.has(r.id)))
        .map((r) => [r.id, r.status]),
    );
  }

  /**
   * Marcações que o servidor contestou por repetição e o RH já resolveu: ou elas mesmas foram
   * ajustadas/anuladas, ou a outra do mesmo tipo no dia foi anulada.
   */
  private resolvedEntries(userId: string): Set<string> {
    const rows = this.db.all<{ id: string }>(
      `SELECT e.id FROM time_entries e
       WHERE e.user_id = ? AND e.conflict_reason IS NOT NULL AND e.recorded_at_server IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM time_entries a
           WHERE a.user_id = e.user_id AND a.adjusts_entry_id IS NOT NULL
             AND (a.adjusts_entry_id = e.id
               OR (a.is_void = 1 AND a.work_date = e.work_date AND a.event_type = e.event_type)))`,
      userId,
    );
    return new Set(rows.map((r) => r.id));
  }

  // ---------- pull ----------

  /** Aplica uma página e o cursor no mesmo COMMIT. Devolve se algo visível mudou. */
  applyPull(userId: string, page: PullResponse): boolean {
    let changed = false;
    let from: string | null | undefined;
    const touch = (workDate: string) => {
      changed = true;
      if (from === undefined || (from !== null && workDate < from)) from = workDate;
    };

    this.db.transaction(() => {
      const json = JSON.stringify(page.config);
      if (JSON.stringify(this.getConfig(userId)) !== json) {
        this.db.run('UPDATE accounts SET config_json = ? WHERE user_id = ?', json, userId);
        changed = true;
        from = null;
      }

      for (const { entry, recordedAtServer, conflictReason } of page.entries) {
        if (this.insert('time_entries', ENTRY_FIELDS, entry)) touch(entry.workDate);
        const local = this.entry(userId, entry.id);
        if (
          this.applyServerMeta('time_entries', userId, entry.id, recordedAtServer, conflictReason)
        )
          changed = true;
        this.reconcile(userId, entry.id, conflictReason, sameContent(ENTRY_FIELDS, local, entry));
      }

      for (const { request, recordedAtServer, conflictReason } of page.adjustments) {
        const inserted =
          this.db.get('SELECT 1 FROM adjustment_requests WHERE id = ?', request.id) === undefined &&
          this.insert('adjustment_requests', ADJUSTMENT_FIELDS, request);
        const reviewed = this.db.run(
          `UPDATE adjustment_requests
           SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, excused = ?
           WHERE id = ? AND user_id = ?
             AND (status, reviewed_by, reviewed_at, review_note, excused) IS NOT (?, ?, ?, ?, ?)`,
          request.status,
          request.reviewedBy,
          request.reviewedAt,
          request.reviewNote,
          toInteger(request.excused),
          request.id,
          userId,
          request.status,
          request.reviewedBy,
          request.reviewedAt,
          request.reviewNote,
          toInteger(request.excused),
        );
        if (inserted || reviewed) touch(request.workDate);
        const local = this.operation(userId, {
          id: request.id,
          kind: 'adjustment_request',
        }).payload;
        if (
          this.applyServerMeta(
            'adjustment_requests',
            userId,
            request.id,
            recordedAtServer,
            conflictReason,
          )
        )
          changed = true;
        this.reconcile(
          userId,
          request.id,
          conflictReason,
          sameContent(REQUEST_FIELDS, local, request),
        );
      }

      for (const { signature, recordedAtServer, conflictReason } of page.signatures) {
        if (this.insert('report_signatures', SIGNATURE_FIELDS, signature)) changed = true;
        const local = this.operation(userId, {
          id: signature.id,
          kind: 'report_signature',
        }).payload;
        if (
          this.applyServerMeta(
            'report_signatures',
            userId,
            signature.id,
            recordedAtServer,
            conflictReason,
          )
        )
          changed = true;
        this.reconcile(
          userId,
          signature.id,
          conflictReason,
          sameContent(SIGNATURE_FIELDS, local, signature),
        );
      }

      this.db.run('UPDATE accounts SET cursor = ? WHERE user_id = ?', page.cursor, userId);
    });

    if (from === null) this.configCache = null;
    if (changed) this.onRecordsChanged(userId);
    if (from !== undefined) this.onReportDataChanged(userId, from);
    return changed;
  }

  private applyServerMeta(
    table: string,
    userId: string,
    id: string,
    recordedAt: string,
    conflictReason: string | null,
  ): boolean {
    return (
      this.db.run(
        `UPDATE ${table} SET recorded_at_server = ?, conflict_reason = ?
         WHERE id = ? AND user_id = ? AND (recorded_at_server, conflict_reason) IS NOT (?, ?)`,
        recordedAt,
        conflictReason,
        id,
        userId,
        recordedAt,
        conflictReason,
      ) > 0
    );
  }

  /** O servidor já tem este id: a fila acompanha, mesmo que a resposta do envio tenha se perdido. */
  private reconcile(
    userId: string,
    id: string,
    conflictReason: string | null,
    same: boolean,
  ): void {
    if (conflictReason) this.settle(userId, id, 'conflict', conflictReason);
    else if (!same)
      this.settle(userId, id, 'conflict', 'O servidor tem outro conteúdo para este registro.');
    else this.settle(userId, id, 'synced', null);
  }

  // ---------- notificações ----------

  /** false se esta notificação já saiu hoje. */
  claimNotification(userId: string, date: string, key: string): boolean {
    this.db.run('DELETE FROM notifications_sent WHERE date < ?', addDays(date, -30));
    return (
      this.db.run('INSERT OR IGNORE INTO notifications_sent VALUES (?, ?, ?)', userId, date, key) >
      0
    );
  }
}

/** Datas são comparadas como instante: o servidor pode devolver outra precisão de milissegundos. */
function sameContent(fields: readonly string[], a: object | null, b: object): boolean {
  if (!a) return false;
  const value = (o: object, field: string) => {
    const v = (o as Record<string, unknown>)[field];
    return typeof v === 'string' && /(Utc|At)$/.test(field) ? Date.parse(v) : v;
  };
  return fields.every((f) => value(a, f) === value(b, f));
}
