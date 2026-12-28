import { beforeEach, describe, expect, it } from 'vitest';
import { ANA, Harness, PASSWORD } from './helpers';

const REFUSED = { code: 'INVALID_ACTION', message: 'Esta conta não bate ponto.' };

let h: Harness;
const setUp = async (local: string) => {
  h = new Harness(local);
  Object.assign(h.server.configs[ANA]!, { roles: ['manager'], tracksTime: false });
  h.open();
  await h.login();
};
beforeEach(() => setUp('2026-12-17T07:58'));

describe('conta que só gerencia', () => {
  it('chega pela sincronização, vale sem internet e pode mudar depois', async () => {
    expect(h.core.session.view()).toMatchObject({ roles: ['manager'], tracksTime: false });
    h.offline();
    h.reopen();
    expect(h.core.session.view()).toMatchObject({ tracksTime: false });
    h.backOnline();
    h.server.configs[ANA]!.tracksTime = true;
    await h.core.sync.request();
    expect(h.core.session.view()).toMatchObject({ tracksTime: true });
    h.core.journey.punch('clock_in');
    expect(h.core.journey.dashboard().today.entries).toHaveLength(1);
  });

  it('não marca, não pede ajuste nem assina, e nada entra na fila', async () => {
    expect(() => h.core.journey.punch('clock_in')).toThrow(expect.objectContaining(REFUSED));
    expect(() =>
      h.core.adjustments.create({
        kind: 'justification',
        workDate: '2026-12-16',
        reason: 'Consulta médica',
      }),
    ).toThrow(expect.objectContaining(REFUSED));
    const { hash } = h.core.reports.get('2026-12');
    await expect(
      h.core.reports.sign({ reference: '2026-12', hash, password: PASSWORD }),
    ).rejects.toMatchObject(REFUSED);
    expect(h.core.sync.items()).toEqual([]);
    expect(h.server.pushes()).toEqual([]);
  });

  it('não tem cartão a assinar nem lembrete, mesmo com jornada e período encerrado', () => {
    expect(h.core.journey.dashboard().reportsToSign).toEqual([]);
    expect(h.core.takeReminders()).toEqual([]);
  });
});
