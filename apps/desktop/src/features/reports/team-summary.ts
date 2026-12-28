import type { CardStatus, PersonCard } from '@meuponto/shared';

export interface TeamRow {
  id: string;
  name: string;
  registration: string;
  workedMinutes: number;
  expectedMinutes: number;
  bankMinutes: number;
  absences: number;
  daysToFix: number;
  pendingAdjustments: number;
  status: CardStatus;
  /** Horário local de quem assinou; null sem assinatura. */
  signedAt: string | null;
}

export interface TeamSummary {
  rows: TeamRow[];
  totals: Pick<
    TeamRow,
    'workedMinutes' | 'expectedMinutes' | 'absences' | 'daysToFix' | 'pendingAdjustments'
  > & { signed: number };
  /** Os números ainda vão mudar. */
  open: boolean;
}

/** Sai dos mesmos cartões que vêm a seguir no PDF: o resumo não tem como discordar deles. */
export function summarizeTeam(cards: readonly PersonCard[]): TeamSummary {
  const rows = cards.map(({ person, report, status, signature }): TeamRow => {
    const { days, totals, bank } = report;
    return {
      id: person.id,
      name: person.name,
      registration: person.registration,
      workedMinutes: totals.workedMinutes,
      expectedMinutes: totals.expectedMinutes,
      bankMinutes: bank.finalMinutes,
      absences: totals.absences,
      daysToFix: days.filter((d) => d.status === 'inconsistent').length,
      pendingAdjustments: days.flatMap((d) => d.adjustments).filter((a) => a.status === 'pending')
        .length,
      status,
      signedAt: signature?.localDatetime ?? null,
    };
  });
  const sum = (
    key: 'workedMinutes' | 'expectedMinutes' | 'absences' | 'daysToFix' | 'pendingAdjustments',
  ) => rows.reduce((total, row) => total + row[key], 0);
  return {
    rows,
    totals: {
      workedMinutes: sum('workedMinutes'),
      expectedMinutes: sum('expectedMinutes'),
      absences: sum('absences'),
      daysToFix: sum('daysToFix'),
      pendingAdjustments: sum('pendingAdjustments'),
      signed: rows.filter((r) => r.status === 'signed').length,
    },
    open: rows.some((r) => r.status === 'open'),
  };
}

/** Como Promise.all, com poucas chamadas por vez. A primeira que falhar interrompe as outras. */
export async function mapInTurns<T, R>(
  items: readonly T[],
  size: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      const index = next++;
      try {
        results[index] = await run(items[index]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
}
