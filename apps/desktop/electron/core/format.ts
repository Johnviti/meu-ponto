/** 2026-12-28 => 28/12/2026 */
export const formatDate = (date: string): string =>
  `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

/** 2026-12-28T08:01:00 => 28/12/2026 08:01 */
export const formatDateTime = (local: string): string =>
  `${formatDate(local)} ${local.slice(11, 16)}`;
