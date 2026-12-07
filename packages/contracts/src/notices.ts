import type { Notice } from './envelope.js';

/** Notices that describe the SOURCE / FRESHNESS of the data. Everything else is a data-quality note. */
export const STATUS_NOTICE_CODES: ReadonlySet<string> = new Set(['NO_TODAY_RECORDS', 'STALE', 'TOO_OLD', 'PARTIAL_FRESHNESS', 'FRESHNESS_UNKNOWN', 'PERSISTENT_SNAPSHOT']);
export const isStatusNotice = (n: Notice): boolean => STATUS_NOTICE_CODES.has(n.code) || n.code.startsWith('CONMAS_');

/** "Not real-time" conditions: the "Data terlambat" banner for these can never be switched off by a permission. */
export const SEVERE_STALE_CODES: ReadonlySet<string> = new Set(['TOO_OLD', 'PERSISTENT_SNAPSHOT']);
export const hasSevereStale = (notices: readonly Notice[]): boolean => notices.some((n) => SEVERE_STALE_CODES.has(n.code));
