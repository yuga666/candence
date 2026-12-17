import { PLATFORM_IDS, type Platform } from '../types';
import type { FinishResult } from './flow';

export const parsePlatform = (v: string | null | undefined): Platform | null =>
  (PLATFORM_IDS as readonly string[]).includes(v ?? '') ? (v as Platform) : null;

/** Where the OAuth callback sends the browser. Always our own settings page. */
export function callbackRedirect(appUrl: string, r: FinishResult): string {
  const u = new URL('/', appUrl);
  if (r.ok) u.searchParams.set('connected', r.platform);
  else u.searchParams.set('connect_error', r.message);
  u.hash = '/settings';
  return u.toString();
}
