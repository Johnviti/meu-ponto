import { createInterface } from 'node:readline/promises';
import { SetupError } from '../config.js';

/**
 * Motivos e nomes de computador vêm do cliente. Quebra de linha, escape ANSI ou caractere invisível
 * (bidi, largura zero) deixariam alguém forjar linhas ou esconder texto na tela de quem aprova.
 */
export const clean = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ');

export interface Output {
  /** Uma linha por chamada. */
  line(text: string): void;
  table(rows: Record<string, string | number>[]): void;
}

/** Toda saída da CLI passa por aqui, para a limpeza não depender de lembrar dela em cada comando. */
export const createOutput = (target: Pick<Console, 'log' | 'table'>): Output => ({
  line: (text) => target.log(clean(text)),
  table: (rows) =>
    target.table(
      rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, typeof v === 'string' ? clean(v) : v]),
        ),
      ),
    ),
});

export async function askConfirmation(question: string): Promise<boolean> {
  if (!process.stdin.isTTY)
    throw new SetupError(
      'Sem terminal interativo para confirmar: confira os dados acima e repita com --yes.',
    );
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^s(im)?$/i.test((await prompt.question(`${question} [s/N] `)).trim());
  } finally {
    prompt.close();
  }
}
