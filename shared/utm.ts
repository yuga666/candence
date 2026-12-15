import type { UtmParams } from './types';

const UTM_KEYS = ['source', 'medium', 'campaign', 'term', 'content'] as const;

/** Add UTM params to a URL. Returns null if `raw` isn't a usable URL. */
export function buildUtmUrl(raw: string, utm: Omit<UtmParams, 'autoSource'>): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
  for (const key of UTM_KEYS) {
    const value = utm[key]?.trim();
    if (value) url.searchParams.set(`utm_${key}`, value);
  }
  return url.toString();
}
