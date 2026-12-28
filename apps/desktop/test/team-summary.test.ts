import type { PersonCard } from '@meuponto/shared';
import { describe, expect, it } from 'vitest';
import { mapInTurns, summarizeTeam } from '../src/features/reports/team-summary';

const card = (
  name: string,
  status: PersonCard['status'],
  signedAt: string | null,
  days: { status: string; adjustments: { status: string }[] }[] = [],
) =>
  ({
    person: { id: name, name, registration: '1', jobTitle: '', department: '' },
    status,
    signature: signedAt && { localDatetime: signedAt },
    report: {
      days,
      totals: { workedMinutes: 480, expectedMinutes: 500, absences: 1 },
      bank: { finalMinutes: -20 },
    },
  }) as unknown as PersonCard;

describe('relatório da equipe', () => {
  it('conta o que falta e soma a equipe', () => {
    const { rows, totals, open } = summarizeTeam([
      card('Ana', 'signed', '2026-12-16T09:12:40'),
      card('Bia', 'awaiting_signature', null, [
        { status: 'inconsistent', adjustments: [{ status: 'pending' }] },
        { status: 'ok', adjustments: [{ status: 'approved' }, { status: 'pending' }] },
      ]),
      card('Caio', 'outdated', '2026-12-16T10:00:00'),
    ]);
    expect(rows[1]).toMatchObject({ daysToFix: 1, pendingAdjustments: 2, signedAt: null });
    expect(totals).toEqual({
      workedMinutes: 1440,
      expectedMinutes: 1500,
      absences: 3,
      daysToFix: 1,
      pendingAdjustments: 2,
      // Assinatura que não vale mais não conta.
      signed: 1,
    });
    expect(open).toBe(false);
    expect(summarizeTeam([card('Ana', 'open', null)]).open).toBe(true);
  });

  it('busca poucos por vez, mantém a ordem e para na primeira falha', async () => {
    let running = 0;
    let most = 0;
    const slow = async (n: number) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 10 - n));
      running--;
      return n * 2;
    };
    expect(await mapInTurns([1, 2, 3, 4, 5, 6, 7], 3, slow)).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(most).toBe(3);

    const called: number[] = [];
    await expect(
      mapInTurns([1, 2, 3, 4, 5, 6], 2, async (n) => {
        called.push(n);
        await Promise.resolve();
        if (n === 2) throw new Error('sem conexão');
      }),
    ).rejects.toThrow('sem conexão');
    expect(called.length).toBeLessThan(6);
    expect(await mapInTurns([], 4, slow)).toEqual([]);
  });
});
