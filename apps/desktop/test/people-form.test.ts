import { newPersonSchema, profileInputSchema, scheduleInputSchema } from '@meuponto/shared';
import { describe, expect, it } from 'vitest';
import {
  errorsOf,
  maskDate,
  profileOf,
  STANDARD_SCHEDULE,
  startErrors,
  suggestUsername,
  toIsoDate,
} from '../src/features/management/people/form';

const draft = {
  name: 'Joana Exemplo',
  registration: '1',
  jobTitle: '',
  department: '',
  admission: '05/01/2026',
  tracking: '28/12/2026',
};

describe('cadastro de pessoa', () => {
  it('sugere nome.sobrenome sem acento', () => {
    expect(suggestUsername('  Íris Souza da Conceição ')).toBe('iris.conceicao');
    expect(suggestUsername("Ana D'Ávila")).toBe('ana.davila');
    expect(suggestUsername('Zoé')).toBe('zoe');
    expect(suggestUsername('')).toBe('');
  });

  it('lê a data digitada e recusa a que não existe', () => {
    expect(['0', '050', '05012026', '05/01/20267'].map(maskDate)).toEqual([
      '0',
      '05/0',
      '05/01/2026',
      '05/01/2026',
    ]);
    expect(toIsoDate('05/01/2026')).toBe('2026-01-05');
    expect(toIsoDate('05/01')).toBe('');
    const wrong = profileInputSchema.safeParse(
      profileOf({ ...draft, admission: '31/02/2026' }, true),
    );
    expect(errorsOf(wrong.error!)).toEqual({
      admissionDate: 'Informe uma data válida, como 05/01/2026.',
    });
  });

  it('o controle não começa antes da admissão; sem ponto, acompanha a admissão', () => {
    expect(startErrors(profileOf({ ...draft, tracking: '04/01/2026' }, true))).toHaveProperty(
      'trackingStartDate',
    );
    expect(profileOf(draft, false).trackingStartDate).toBe('2026-01-05');
  });

  it('todo campo obrigatório tem uma mensagem própria', () => {
    const { error } = newPersonSchema.safeParse({
      ...profileOf({ ...draft, name: '', registration: '', admission: '', tracking: '' }, true),
      username: 'ana maria',
      tracksTime: true,
      roles: [],
      managerId: null,
      schedule: { ...STANDARD_SCHEDULE, workDays: [], expectedStart: '8', effectiveFrom: '' },
    });
    const errors = errorsOf(error!);
    for (const field of [
      ...['name', 'username', 'registration', 'admissionDate', 'trackingStartDate'],
      ...['workDays', 'expectedStart', 'effectiveFrom'],
    ])
      expect(errors[field], field).toBeTruthy();
  });

  it('horários fora de ordem são explicados', () => {
    const { error } = scheduleInputSchema.safeParse({
      ...STANDARD_SCHEDULE,
      expectedEnd: '07:00',
      effectiveFrom: '2026-01-05',
    });
    expect(errorsOf(error!).expectedEnd).toMatch('em ordem');
  });
});
