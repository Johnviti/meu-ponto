import {
  EVENT_LABELS,
  pullResponseSchema,
  pushResponseSchema,
  SYNC_BATCH_SIZE,
  type SyncOperation,
  type TimeEntry,
} from '@meuponto/shared';
import type { SyncItem, SyncState } from '../../contract/ipc';
import { ApiError, type ApiClient } from './api-client';
import type { Clock, ClockGuard } from './clock';
import type { Connection } from './connection';
import { AppFailure } from './errors';
import { formatDate, formatDateTime } from './format';
import type { ActiveSession, SessionService } from './session';
import type { QueueItem, Store } from './store';

const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 15 * 60_000;
/** Com alguém olhando a tela, o aviso de servidor fora do ar não pode durar muito além da falha. */
const ATTENDED_DELAY_MS = 60_000;
/** Um cartão assinado pode ter centenas de KB; evita estourar o limite de corpo do servidor. */
const MAX_BATCH_BYTES = 700_000;

export class SyncService {
  onState: (state: SyncState) => void = () => {};
  onDataChanged: () => void = () => {};
  private current: Promise<void> | null = null;
  private next: Promise<void> | null = null;
  private nextForced = false;
  private reachable = true;
  private lastError: { message: string; offline: boolean } | null = null;
  private failures = 0;
  /** Relógio monotônico: uma execução automática espera `wait` desde a última falha. */
  private failedAt = 0;
  private wait = 0;
  private cancel = new AbortController();
  private stopped = false;

  constructor(
    private readonly store: Store,
    private readonly api: ApiClient,
    private readonly session: SessionService,
    private readonly clock: Clock,
    private readonly guard: ClockGuard,
    private readonly connection: Connection,
    /** Há alguém usando o aplicativo agora. */
    private readonly attended: () => boolean,
    private readonly random: () => number,
  ) {
    store.releaseStuck();
  }

  /** O banco vai fechar; uma resposta que ainda chegue é ignorada e o item volta à fila na próxima abertura. */
  stop(): void {
    this.stopped = true;
  }

  /** Outra sessão: erros e esperas da anterior não valem mais. */
  reset(): void {
    this.lastError = null;
    this.failures = 0;
    this.wait = 0;
  }

  /**
   * A internet voltou: envia já. Uma chamada que atravessou a queda pode nunca responder e seguraria
   * a fila; cancelar é seguro porque o servidor reconhece pelo id o que já recebeu.
   */
  restart(): Promise<void> {
    this.cancel.abort();
    this.cancel = new AbortController();
    this.reset();
    this.reachable = true;
    return this.request();
  }

  state(): SyncState {
    const session = this.session.current();
    const counts = session
      ? this.store.counts(session.userId)
      : { pendingCount: 0, problemCount: 0 };
    return {
      internet: this.connection.up,
      online: this.connection.up && this.reachable,
      running: this.current !== null,
      ...counts,
      lastSyncAt: session ? (this.store.getAccount(session.userId)?.lastSyncAt ?? null) : null,
      lastError: session ? (this.lastError?.message ?? null) : null,
    };
  }

  items(): SyncItem[] {
    const { userId } = this.session.require();
    return this.store.openItems(userId).map((item) => ({
      id: item.id,
      kind: item.kind,
      description: this.describe(userId, item),
      status: item.status,
      attempts: item.attempts,
      nextAttemptAt: item.nextAttemptAt,
      lastError: item.lastError,
      createdAt: item.createdAt,
    }));
  }

  private describe(userId: string, item: Pick<QueueItem, 'id' | 'kind'>): string {
    const operation = this.store.operation(userId, item);
    const target =
      operation.kind === 'adjustment_request' && operation.payload.timeEntryId
        ? this.store.entry(userId, operation.payload.timeEntryId)
        : null;
    return describe(operation, target);
  }

  async syncNow(): Promise<SyncState> {
    const session = this.session.require();
    if (session.needsReauth)
      throw new AppFailure('UNAUTHENTICATED', 'Entre novamente para sincronizar.');
    if (!this.connection.up) await this.connection.check();
    await this.request();
    if (this.lastError?.offline) throw new AppFailure('OFFLINE', this.lastError.message);
    return this.state();
  }

  /**
   * Uma execução por vez; pedidos durante a execução viram uma única execução seguinte.
   * force = false (periódico) respeita a espera entre tentativas. Nunca rejeita.
   */
  request(force = true): Promise<void> {
    if (!this.current) {
      this.current = this.run(force).finally(() => {
        this.current = null;
        if (!this.stopped) this.onState(this.state());
      });
      return this.current;
    }
    this.nextForced ||= force;
    this.next ??= this.current.then(() => {
      const forced = this.nextForced;
      this.next = null;
      this.nextForced = false;
      return this.request(forced);
    });
    return this.next;
  }

  private async run(force: boolean): Promise<void> {
    const session = this.session.current();
    if (this.stopped || !session || session.needsReauth) return;
    const attended = this.attended();
    const wait = attended ? Math.min(this.wait, ATTENDED_DELAY_MS) : this.wait;
    if (!force && this.clock.monotonic() < this.failedAt + wait) return;
    if (!this.connection.up) {
      this.lastError = { message: 'Sem conexão com a internet.', offline: true };
      return;
    }
    const { signal } = this.cancel;
    // Garante que quem lê o estado logo após request() já veja a execução.
    await Promise.resolve();
    this.onState(this.state());
    try {
      await this.push(session, force || attended, signal);
      await this.pull(session, signal);
      if (!this.session.isCurrent(session)) return;
      this.store.setLastSync(session.userId, new Date(this.clock.now()).toISOString());
      this.reachable = true;
      this.lastError = null;
      this.failures = 0;
      this.wait = 0;
    } catch (error) {
      const offline = error instanceof ApiError && error.status === null;
      // Antes de culpar o servidor, vê se não é a internet que caiu.
      if (offline && !signal.aborted) await this.connection.check(true);
      if (this.stopped || signal.aborted || !this.session.isCurrent(session)) return;
      if (!(error instanceof ApiError)) console.error(error);
      this.reachable = !offline;
      this.lastError = {
        message: error instanceof ApiError ? error.message : 'Falha inesperada ao sincronizar.',
        offline,
      };
      this.failures++;
      this.failedAt = this.clock.monotonic();
      this.wait = this.delay(this.failures);
    }
  }

  private delay(attempt: number): number {
    const ceiling = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.min(attempt - 1, 10));
    return Math.round(ceiling * (0.5 + this.random() / 2));
  }

  // ---------- envio ----------

  private async push(session: ActiveSession, force: boolean, signal: AbortSignal): Promise<void> {
    this.store.releaseStuck();
    const tried = new Set<string>();
    let limit = SYNC_BATCH_SIZE;
    while (this.session.isCurrent(session)) {
      const batch = this.nextBatch(session.userId, force, tried, limit);
      if (batch.length === 0) return;
      const ids = batch.map((o) => o.payload.id);
      this.store.markSyncing(ids);
      try {
        const { results } = await this.session.authorized(session, (accessToken) =>
          this.api.request(`${session.apiUrl}/sync/push`, {
            body: { operations: batch },
            accessToken,
            schema: pushResponseSchema,
            signal,
          }),
        );
        for (const r of results)
          if (ids.includes(r.id)) this.store.settle(session.userId, r.id, r.status, r.reason);
        this.retryLater(ids, 'O servidor não confirmou este item.');
        ids.forEach((id) => tried.add(id));
      } catch (error) {
        this.retryLater(ids, error instanceof ApiError ? error.message : 'Falha inesperada.');
        if (!isContentError(error)) throw error;
        // O servidor recusou o lote inteiro: isola o culpado enviando um a um.
        if (batch.length > 1) {
          limit = 1;
          force = true;
        } else tried.add(ids[0]!);
      }
      this.onState(this.state());
    }
  }

  /** Só afeta o que ainda está 'syncing', ou seja, sem resultado do servidor. */
  private retryLater(ids: readonly string[], reason: string): void {
    const at = new Date(this.clock.now() + this.delay(this.failures + 1)).toISOString();
    this.store.markRetry(ids, reason, at);
  }

  private nextBatch(
    userId: string,
    force: boolean,
    tried: ReadonlySet<string>,
    limit: number,
  ): SyncOperation[] {
    const batch: SyncOperation[] = [];
    const queue = this.store
      .unsynced(userId)
      .filter((i) => i.status === 'pending' || i.status === 'retry');
    const sending = new Set<string>();
    const waiting = new Set(queue.map((i) => i.id));
    let bytes = 0;
    // O servidor confere a assinatura com o que já recebeu: tudo que veio antes precisa estar lá, e
    // uma solicitação feita depois não pode chegar antes. Marcações novas nunca esperam.
    let earlierData = false;
    let earlierSignature = false;
    for (const item of queue) {
      if (item.kind === 'report_signature') {
        const blocked = earlierData || earlierSignature;
        earlierSignature = true;
        if (blocked) continue;
      } else {
        earlierData = true;
        if (item.kind === 'adjustment_request' && earlierSignature) continue;
      }
      if (tried.has(item.id) || (!force && !this.isDue(item))) continue;
      const operation = this.store.operation(userId, item);
      if (operation.kind === 'adjustment_request') {
        const target = operation.payload.timeEntryId;
        if (target && waiting.has(target) && !sending.has(target)) continue;
      }
      bytes += JSON.stringify(operation).length;
      if (batch.length > 0 && bytes > MAX_BATCH_BYTES) break;
      batch.push(operation);
      sending.add(item.id);
      if (batch.length === limit) break;
    }
    return batch;
  }

  private isDue(item: QueueItem): boolean {
    if (!item.nextAttemptAt) return true;
    const wait = Date.parse(item.nextAttemptAt) - this.clock.now();
    // Espera acima do teto só acontece se o relógio do Windows voltou.
    return wait <= 0 || wait > MAX_DELAY_MS;
  }

  // ---------- recebimento ----------

  async pull(session: ActiveSession, signal?: AbortSignal): Promise<void> {
    for (;;) {
      const cursor = this.store.getAccount(session.userId)?.cursor ?? null;
      const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
      const page = await this.session.authorized(session, (accessToken) =>
        this.api.request(`${session.apiUrl}/sync/pull${query}`, {
          accessToken,
          schema: pullResponseSchema,
          signal,
        }),
      );
      const foreign =
        page.config.user.id !== session.userId ||
        page.entries.some((e) => e.entry.userId !== session.userId) ||
        page.adjustments.some((a) => a.request.userId !== session.userId) ||
        page.signatures.some((s) => s.signature.userId !== session.userId);
      if (foreign) throw new ApiError(200, 'O servidor enviou dados de outro colaborador.');

      this.guard.trustServer(page.serverTime);
      const changed = this.store.applyPull(session.userId, page);
      if (changed && this.session.isCurrent(session)) this.onDataChanged();
      if (!page.hasMore) return;
      if (page.cursor === cursor)
        throw new ApiError(200, 'O servidor enviou uma resposta inesperada.');
    }
  }
}

/** Erros 4xx do conteúdo; 401/403/404/408/429 dizem respeito à sessão ou ao servidor. */
const isContentError = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === 400 || error.status === 413 || error.status === 422);

function describe(operation: SyncOperation, target: TimeEntry | null): string {
  if (operation.kind === 'time_entry')
    return `${EVENT_LABELS[operation.payload.eventType]} — ${formatDateTime(operation.payload.localDatetime)}`;
  if (operation.kind === 'report_signature') {
    const [year, month] = operation.payload.reference.split('-');
    return `Assinatura do cartão ${month}/${year}`;
  }
  const { kind, eventType, requestedLocalDatetime, workDate } = operation.payload;
  if (kind === 'justification') return `Justificativa — ${formatDate(workDate)}`;
  const label = { correction: 'Correção', inclusion: 'Inclusão', removal: 'Anulação' }[kind];
  const event = eventType ? ` de ${EVENT_LABELS[eventType].toLowerCase()}` : '';
  // Uma anulação não pede horário: mostra o da marcação que ela aponta.
  const local = requestedLocalDatetime ?? target?.localDatetime;
  return `${label}${event} — ${local ? formatDateTime(local) : formatDate(workDate)}`;
}
