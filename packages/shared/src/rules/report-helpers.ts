import type { WorkSchedule } from '../types/index.js';
export { addDays, dateRange } from './dates.js';

export const scheduleLabelTime = (s: WorkSchedule): string =>
  `${s.code} - ${s.expectedStart} às ${s.expectedEnd} - Intervalo ${s.expectedBreakStart} às ${s.expectedBreakEnd}`;
