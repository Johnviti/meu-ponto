import { lookup, type LookupAddress } from 'node:dns';
import { createConnection, type LookupFunction } from 'node:net';

const PROBE_TIMEOUT_MS = 3_000;

export interface ConnectionOptions {
  /** Servidor na própria máquina: a rede não interfere. */
  local: boolean;
  /** O que o Windows diz. "Sem rede" é confiável; "com rede" não garante internet. */
  isOnline: () => boolean;
  /** Sonda barata, que não chega a virar requisição. */
  connect: () => Promise<boolean>;
  /** Requisição de verdade e curta: qualquer resposta serve. Acorda o servidor, só para tirar dúvida. */
  confirm: () => Promise<boolean>;
  /** Descarta conexões abertas antes da queda, que podem levar segundos para se recuperar. */
  renew: () => Promise<void>;
}

/** Diz se há internet até o servidor. Quem chama decide de quanto em quanto tempo conferir. */
export class Connection {
  onChange: (up: boolean) => void = () => {};
  private reached = true;
  /** null = ainda não se sabe: o próximo resultado é avisado, seja qual for. */
  private announced: boolean | null = true;
  /** Rede em que só o proxy sai: a sonda falha com a internet funcionando. */
  private blind = false;
  private suspected = false;
  private checking: Promise<void> | null = null;
  private stopped = false;

  constructor(private readonly options: ConnectionOptions) {}

  get up(): boolean {
    return this.options.local || (this.options.isOnline() && this.reached);
  }

  /** Uma conferência por vez. suspect = uma chamada acabou de ficar sem resposta. */
  check(suspect = false): Promise<void> {
    this.suspected ||= suspect;
    this.checking ??= this.run().finally(() => {
      this.checking = null;
      this.suspected = false;
    });
    return this.checking;
  }

  /** O computador dormiu: o que se sabia da rede não vale mais, e a volta conta como reconexão. */
  recheck(): Promise<void> {
    this.reached = false;
    this.announced = null;
    return this.check();
  }

  /** O servidor respondeu a alguma chamada. */
  responded(): void {
    this.settle(true);
  }

  stop(): void {
    this.stopped = true;
  }

  private async run(): Promise<void> {
    const { local, isOnline, connect, confirm, renew } = this.options;
    if (local) return this.settle(true);
    if (!isOnline()) return this.settle(false);
    if (await connect()) {
      this.blind = false;
      if (!this.reached) await renew().catch(() => {});
      return this.settle(true);
    }
    if (this.blind && this.reached && !this.suspected) return;
    const [again, answered] = await Promise.all([connect(), confirm()]);
    this.blind = answered && !again;
    this.settle(again || answered);
  }

  private settle(reached: boolean): void {
    this.reached = reached;
    const { up } = this;
    if (this.stopped || up === this.announced) return;
    this.announced = up;
    this.onChange(up);
  }
}

/**
 * Abre e fecha uma conexão TCP com o servidor. Na hospedagem quem atende é o proxy da borda: sem
 * requisição, o servidor continua dormindo e a cota não é gasta.
 */
export function tcpProbe(apiUrl: string): () => Promise<boolean> {
  const { hostname, port, protocol } = new URL(apiUrl);
  // Sem rede o Windows pode segurar a consulta por mais de 10 s, e cada uma ocupa uma das poucas
  // threads do Node: as sondas seguintes esperam pela mesma.
  let resolving: Promise<LookupAddress[]> | null = null;
  const sharedLookup: LookupFunction = (host, _options, callback) => {
    resolving ??= new Promise<LookupAddress[]>((resolve, reject) =>
      lookup(host, { all: true }, (error, found) => (error ? reject(error) : resolve(found))),
    ).finally(() => (resolving = null));
    resolving.then(
      (found) => callback(null, found),
      (error: NodeJS.ErrnoException) => callback(error, []),
    );
  };
  return () =>
    new Promise((resolve) => {
      const socket = createConnection({
        host: hostname.replace(/^\[|\]$/g, ''),
        port: Number(port) || (protocol === 'https:' ? 443 : 80),
        lookup: sharedLookup,
        // Pede ao lookup todos os endereços e tenta um depois do outro.
        autoSelectFamily: true,
        autoSelectFamilyAttemptTimeout: 1_000,
      });
      const finish = (reached: boolean) => {
        clearTimeout(timer);
        socket.destroy();
        resolve(reached);
      };
      const timer = setTimeout(finish, PROBE_TIMEOUT_MS, false);
      socket.once('connect', () => finish(true));
      // Continua ouvindo: um erro depois de destruir não pode derrubar o aplicativo.
      socket.on('error', () => finish(false));
    });
}
