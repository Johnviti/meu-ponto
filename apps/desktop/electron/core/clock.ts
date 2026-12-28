export interface Clock {
  /** Relógio de parede, em ms. */
  now(): number;
  /** Relógio que o usuário não altera, em ms. */
  monotonic(): number;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  monotonic: () => Number(process.hrtime.bigint() / 1_000_000n),
};

const THRESHOLD_MS = 2 * 60_000;

/**
 * Compara o relógio do Windows com uma referência que avança pelo relógio monotônico: a abertura
 * do app e, depois do primeiro pull, o horário do servidor.
 */
export class ClockGuard {
  private anchor: { wall: number; mono: number; fromServer: boolean };

  constructor(private readonly clock: Clock) {
    this.anchor = { wall: clock.now(), mono: clock.monotonic(), fromServer: false };
  }

  trustServer(serverTime: string): void {
    this.anchor = { wall: Date.parse(serverTime), mono: this.clock.monotonic(), fromServer: true };
  }

  /** Motivo da suspeita, ou null. Só sinaliza; nunca corrige o horário. */
  check(lastEventUtc: string | null): string | null {
    const now = this.clock.now();
    const notes: string[] = [];
    const drift = now - (this.anchor.wall + this.clock.monotonic() - this.anchor.mono);
    if (Math.abs(drift) > THRESHOLD_MS) {
      const minutes = Math.round(Math.abs(drift) / 60_000);
      const direction = drift > 0 ? 'adiantado' : 'atrasado';
      notes.push(
        this.anchor.fromServer
          ? `Relógio ${direction} ${minutes} min em relação ao servidor.`
          : `Relógio ${direction} ${minutes} min durante a execução.`,
      );
    }
    if (lastEventUtc && now < Date.parse(lastEventUtc))
      notes.push('Horário anterior ao da última marcação.');
    return notes.length ? notes.join(' ') : null;
  }
}
