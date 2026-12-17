// After the code exchange: identify the account and, where the platform
// expects it, swap for the right long-lived token.
import type { Platform } from '../types';
import { GRAPH_VERSION, type ClientCredentials, type TokenSet } from './providers';
import { bearer, getJson } from './http';

export interface FinalizedConnection { tokens: TokenSet; accountId: string | null; accountName: string }

type Get = <T = Record<string, unknown>>(url: string, init?: RequestInit) => Promise<T>;

export async function finalizeConnection(
  platform: Platform, tokens: TokenSet, creds: ClientCredentials, f: typeof fetch, now: Date,
  opts: { facebookPageId?: string } = {},
): Promise<FinalizedConnection> {
  const get: Get = (url, init) => getJson(f, url, init);
  switch (platform) {
    case 'x': {
      const { data } = await get<{ data: { id: string; username: string } }>('https://api.x.com/2/users/me', { headers: bearer(tokens.accessToken) });
      return { tokens, accountId: data.id, accountName: `@${data.username}` };
    }
    case 'linkedin': {
      const u = await get<{ sub: string; name?: string }>('https://api.linkedin.com/v2/userinfo', { headers: bearer(tokens.accessToken) });
      return { tokens, accountId: u.sub, accountName: u.name ?? 'LinkedIn member' };
    }
    case 'facebook': {
      // Long-lived user token -> Page token. Page tokens from a long-lived user
      // token don't expire; the user token itself is never stored.
      const ex = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
      ex.search = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: creds.clientId, client_secret: creds.clientSecret, fb_exchange_token: tokens.accessToken }).toString();
      const long = await get<{ access_token: string }>(ex.toString());
      const pages = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`);
      pages.search = new URLSearchParams({ fields: 'id,name,access_token', access_token: long.access_token }).toString();
      const { data } = await get<{ data: Array<{ id: string; name: string; access_token: string }> }>(pages.toString());
      const list = data ?? [];
      // Meta's list order isn't the order you ticked, so never guess between Pages.
      const page = opts.facebookPageId ? list.find((p) => p.id === opts.facebookPageId) : list.length === 1 ? list[0] : undefined;
      if (!list.length) throw new Error('No Facebook Page was shared. Reconnect and tick the Page you want Cadence to post to.');
      if (!page) {
        throw new Error(opts.facebookPageId
          ? `Page ${opts.facebookPageId} (FACEBOOK_PAGE_ID) wasn't shared. Reconnect and tick it.`
          : `You shared ${list.length} Pages. Tick only one, or set FACEBOOK_PAGE_ID in Netlify to one of: ${list.map((p) => `${p.name} (${p.id})`).join(', ')}.`);
      }
      return { tokens: { ...tokens, accessToken: page.access_token, refreshToken: null, expiresAt: null }, accountId: page.id, accountName: page.name };
    }
    case 'instagram': {
      const ex = new URL('https://graph.instagram.com/access_token');
      ex.search = new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: creds.clientSecret, access_token: tokens.accessToken }).toString();
      const long = await get<{ access_token: string; expires_in?: number }>(ex.toString());
      const me = new URL(`https://graph.instagram.com/${GRAPH_VERSION}/me`);
      me.search = new URLSearchParams({ fields: 'user_id,username', access_token: long.access_token }).toString();
      const u = await get<{ user_id?: string; id?: string; username: string }>(me.toString());
      const expiresAt = long.expires_in ? new Date(now.getTime() + long.expires_in * 1000).toISOString() : null;
      return {
        tokens: { ...tokens, accessToken: long.access_token, expiresAt },
        accountId: String(u.user_id ?? tokens.accountId ?? u.id),
        accountName: `@${u.username}`,
      };
    }
    case 'tiktok': {
      const r = await get<{ data: { user: { open_id: string; display_name: string } } }>(
        'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', { headers: bearer(tokens.accessToken) });
      return { tokens, accountId: r.data.user.open_id ?? tokens.accountId, accountName: r.data.user.display_name };
    }
    case 'youtube': {
      // youtube.upload alone can't read the channel, and asking for more scope isn't worth it.
      if (!tokens.refreshToken) throw new Error('Google returned no refresh token. Remove Cadence at myaccount.google.com/permissions, then connect again.');
      return { tokens, accountId: null, accountName: 'YouTube channel' };
    }
  }
}
