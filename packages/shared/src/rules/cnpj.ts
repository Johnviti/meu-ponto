const WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

/** Só letras e números, em maiúsculas: os CNPJ novos podem ter letras. */
export const cnpjCharacters = (value: string): string =>
  value
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 14);

/** 00.000.000/0000-00, mesmo incompleto. */
export const formatCnpj = (value: string): string =>
  cnpjCharacters(value).replace(
    /^(.{2})(.{1,3})?(.{1,3})?(.{1,4})?(.{1,2})?$/,
    (_all, a: string, b?: string, c?: string, d?: string, e?: string) =>
      a + (b ? `.${b}` : '') + (c ? `.${c}` : '') + (d ? `/${d}` : '') + (e ? `-${e}` : ''),
  );

/** Confere os dois dígitos verificadores. */
export function isCnpj(value: string): boolean {
  const characters = cnpjCharacters(value);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(characters) || /^0+$/.test(characters)) return false;
  const digits = [...characters].map((c) => c.charCodeAt(0) - 48);
  const check = (length: number) => {
    const weights = WEIGHTS.slice(WEIGHTS.length - length);
    const rest = weights.reduce((sum, weight, i) => sum + weight * digits[i]!, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === digits[12] && check(13) === digits[13];
}
