const DATE = 1082;
const TIMESTAMPTZ = 1184;
const INT8 = 20;

/** Datas ficam como texto AAAA-MM-DD e instantes como ISO em UTC, iguais nos dois drivers. */
export const typeParsers: Record<number, (value: string) => unknown> = {
  [DATE]: (value) => value,
  [TIMESTAMPTZ]: (value) =>
    new Date(value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString(),
  [INT8]: Number,
};
