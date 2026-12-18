import type { Year } from './types';

/** 117 → "AD 117", 1492 → "1492", -27 → "27 BC". */
export function formatYear(y: Year, opts: { short?: boolean } = {}): string {
  const r = Math.floor(y);
  if (r < 0) {
    const v = -r;
    return `${v >= 10000 ? v.toLocaleString('en-US') : v} BC`;
  }
  if (r === 0) return opts.short ? '1 BC' : '1 BC';
  if (r < 1000 && !opts.short) return `AD ${r}`;
  return String(r);
}

/** Parses "27 BC", "-27", "AD 117", "1492", "1.5k BC". */
export function parseYear(text: string): Year | null {
  const t = text.trim().toUpperCase().replace(/,/g, '');
  const m = t.match(/^(AD\s*)?(-?\d+(?:\.\d+)?)(K)?\s*(BC|BCE|AD|CE)?$/);
  if (!m) return null;
  let v = parseFloat(m[2]) * (m[3] ? 1000 : 1);
  if (m[4] === 'BC' || m[4] === 'BCE') v = -Math.abs(v);
  return Math.round(v);
}

export function inRange(y: Year, from?: Year, to?: Year): boolean {
  return (from == null || y >= from) && (to == null || y <= to);
}
