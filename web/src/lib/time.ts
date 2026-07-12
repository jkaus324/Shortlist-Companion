// Small relative-time helpers for freshness badges. No deps.

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** "just now" | "5m ago" | "3h ago" | "9 days ago". Empty string for no/invalid date. */
export function timeAgo(iso?: string | null): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = Date.now() - t;
  if (d < MIN) return 'just now';
  if (d < HOUR) return `${Math.floor(d / MIN)}m ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h ago`;
  const days = Math.floor(d / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Whole days since an ISO date, or null if none/invalid. */
export function daysSince(iso?: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / DAY);
}

// Job data older than this (days) triggers the "your data is stale" nudge.
export const STALE_DAYS = 7;
