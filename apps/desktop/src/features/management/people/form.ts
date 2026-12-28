import type { Role, ScheduleInput, Staff } from '@meuponto/shared';
import type { z } from 'zod';
import { formatDate } from '../../../lib/dates';

/** O que a pessoa do RH digita, antes de virar o que a API recebe. Datas em DD/MM/AAAA. */

export type Member = Staff['people'][number];

export interface ProfileDraft {
  name: string;
  registration: string;
  jobTitle: string;
  department: string;
  admission: string;
  tracking: string;
}
export type ScheduleDraft = Omit<ScheduleInput, 'effectiveFrom'>;
export interface AccessDraft {
  roles: Role[];
  managerId: string;
}
export type Errors = Partial<Record<string, string>>;

export const STANDARD_SCHEDULE: ScheduleDraft = {
  workDays: [1, 2, 3, 4, 5],
  expectedStart: '08:00',
  expectedBreakStart: '12:00',
  expectedBreakEnd: '13:00',
  expectedEnd: '17:00',
};

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** "Íris Souza da Luz" => iris.luz */
export function suggestUsername(name: string): string {
  const words = plain(name)
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean);
  return words.length > 1 ? `${words[0]}.${words.at(-1)}` : (words[0] ?? '');
}

/** Coloca as barras enquanto a pessoa digita. */
export function maskDate(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/');
}

/** 05/01/2026 => 2026-01-05. Incompleta fica vazia; se existe no calendário, o schema confere. */
export function toIsoDate(text: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : '';
}

export const profileDraftOf = (person: Member): ProfileDraft => ({
  name: person.name,
  registration: person.registration,
  jobTitle: person.jobTitle,
  department: person.department,
  admission: formatDate(person.admissionDate),
  tracking: formatDate(person.trackingStartDate),
});

/** Sem ponto não há início a escolher: vale a admissão. */
export const profileOf = (draft: ProfileDraft, tracksTime: boolean) => ({
  name: draft.name,
  registration: draft.registration,
  jobTitle: draft.jobTitle,
  department: draft.department,
  admissionDate: toIsoDate(draft.admission),
  trackingStartDate: toIsoDate(tracksTime ? draft.tracking : draft.admission),
});

const DATE = 'Informe uma data válida, como 05/01/2026.';
const TIME = 'Horário inválido. Use 08:00.';
const LONG = 'Use no máximo 100 caracteres.';
const MESSAGES: Record<string, string> = {
  name: 'Informe o nome completo.',
  username: 'Use letras sem acento, números e ponto, sem espaços. Ex.: nome.sobrenome',
  registration: 'Informe a matrícula, com até 30 caracteres.',
  jobTitle: LONG,
  department: LONG,
  admissionDate: DATE,
  trackingStartDate: DATE,
  effectiveFrom: DATE,
  workDays: 'Escolha ao menos um dia.',
  expectedStart: TIME,
  expectedBreakStart: TIME,
  expectedBreakEnd: TIME,
  expectedEnd: TIME,
};

/** Uma mensagem por campo. As do próprio schema (ordem dos horários) já são para a pessoa ler. */
export function errorsOf(error: z.ZodError): Errors {
  const errors: Errors = {};
  for (const issue of error.issues) {
    const field = String(issue.path.filter((p) => typeof p === 'string').at(-1) ?? '');
    errors[field] ??= issue.code === 'custom' ? issue.message : MESSAGES[field];
  }
  return errors;
}

/** Contar antes da admissão criaria faltas de quem ainda não trabalhava. */
export const startErrors = (profile: { admissionDate: string; trackingStartDate: string }) =>
  profile.admissionDate && profile.trackingStartDate < profile.admissionDate
    ? { trackingStartDate: 'Não pode ser antes da admissão.' }
    : {};

export const missingOf = (person: Member): string[] => [
  ...(person.registration ? [] : ['matrícula']),
  ...(person.tracksTime && !person.schedule ? ['jornada'] : []),
];

/** A própria pessoa do RH só acerta o seu cadastro enquanto não há ponto que dependa dele. */
export const canEdit = (person: Member): boolean => !person.self || !person.hasRecords;

/** Depois que os erros aparecerem na tela. */
export const focusFirstError = (form: HTMLElement) =>
  window.setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
