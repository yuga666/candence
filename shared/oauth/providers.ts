// Official OAuth 2.0 endpoints and least-privilege scopes for each platform.
// Only the scopes needed to publish (plus whatever the platform requires to
// identify the account) are requested. Secrets stay in Netlify env vars.

import type { Platform } from '../types';

export const GRAPH_VERSION = 'v26.0'; // Meta Graph API, current as of Dec 2026

export interface ProviderConfig {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  scopeSep: ' ' | ',';
  /** PKCE S256. On for every platform that supports it for server-side web apps. */
  pkce: boolean;
  clientIdParam: 'client_id' | 'client_key';
  /** basic = client secret in an HTTP Basic header; body = in the form body. */
  clientAuth: 'basic' | 'body';
  extraAuthorizeParams?: Record<string, string>;
  envPrefix: string;
  /** Where to create the developer app. Shown in the setup guide. */
  consoleUrl: string;
}

export const PROVIDERS: Record<Platform, ProviderConfig> = {
  x: {
    authorizeUrl: 'https://x.com/i/oauth2/authorize',
    tokenUrl: 'https://api.x.com/2/oauth2/token',
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'],
    scopeSep: ' ', pkce: true, clientIdParam: 'client_id', clientAuth: 'basic', envPrefix: 'X',
    consoleUrl: 'https://developer.x.com/en/portal/dashboard',
  },
  linkedin: {
    authorizeUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: ['openid', 'profile', 'w_member_social'],
    scopeSep: ' ', pkce: false, clientIdParam: 'client_id', clientAuth: 'body', envPrefix: 'LINKEDIN',
    consoleUrl: 'https://www.linkedin.com/developers/apps',
  },
  facebook: {
    authorizeUrl: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`,
    tokenUrl: `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`,
    scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
    scopeSep: ',', pkce: false, clientIdParam: 'client_id', clientAuth: 'body', envPrefix: 'FACEBOOK',
    consoleUrl: 'https://developers.facebook.com/apps',
  },
  instagram: {
    authorizeUrl: 'https://www.instagram.com/oauth/authorize',
    tokenUrl: 'https://api.instagram.com/oauth/access_token',
    scopes: ['instagram_business_basic', 'instagram_business_content_publish'],
    scopeSep: ',', pkce: false, clientIdParam: 'client_id', clientAuth: 'body', envPrefix: 'INSTAGRAM',
    consoleUrl: 'https://developers.facebook.com/apps',
  },
  tiktok: {
    authorizeUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: ['user.info.basic', 'video.publish'],
    scopeSep: ',', pkce: false, clientIdParam: 'client_key', clientAuth: 'body', envPrefix: 'TIKTOK',
    consoleUrl: 'https://developers.tiktok.com/apps',
  },
  youtube: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/youtube.upload'],
    scopeSep: ' ', pkce: true, clientIdParam: 'client_id', clientAuth: 'body', envPrefix: 'YOUTUBE',
    extraAuthorizeParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
  },
};

export interface ClientCredentials { clientId: string; clientSecret: string }

export function credentialsFor(platform: Platform, env: Record<string, string | undefined>): ClientCredentials {
  const p = PROVIDERS[platform].envPrefix;
  const clientId = env[`${p}_CLIENT_ID`];
  const clientSecret = env[`${p}_CLIENT_SECRET`];
  if (!clientId || !clientSecret) {
    throw new Error(`${platform} isn't set up yet: add ${p}_CLIENT_ID and ${p}_CLIENT_SECRET in Netlify environment variables.`);
  }
  return { clientId, clientSecret };
}

export function buildAuthorizeUrl(
  platform: Platform,
  o: { clientId: string; redirectUri: string; state: string; codeChallenge?: string },
): string {
  const cfg = PROVIDERS[platform];
  const u = new URL(cfg.authorizeUrl);
  const q = u.searchParams;
  q.set('response_type', 'code');
  q.set(cfg.clientIdParam, o.clientId);
  q.set('redirect_uri', o.redirectUri);
  q.set('scope', cfg.scopes.join(cfg.scopeSep));
  q.set('state', o.state);
  if (cfg.pkce) {
    if (!o.codeChallenge) throw new Error(`${platform} requires a PKCE code challenge.`);
    q.set('code_challenge', o.codeChallenge);
    q.set('code_challenge_method', 'S256');
  }
  for (const [k, v] of Object.entries(cfg.extraAuthorizeParams ?? {})) q.set(k, v);
  return u.toString();
}

export type TokenGrant =
  | { grant: 'authorization_code'; code: string; redirectUri: string; verifier?: string }
  | { grant: 'refresh_token'; refreshToken: string };

export function tokenRequest(platform: Platform, creds: ClientCredentials, g: TokenGrant): { url: string; init: RequestInit } {
  const cfg = PROVIDERS[platform];
  const body = new URLSearchParams({ grant_type: g.grant });
  if (g.grant === 'authorization_code') {
    body.set('code', g.code);
    body.set('redirect_uri', g.redirectUri);
    if (g.verifier) body.set('code_verifier', g.verifier);
  } else {
    body.set('refresh_token', g.refreshToken);
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (cfg.clientAuth === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(creds.clientId)}:${encodeURIComponent(creds.clientSecret)}`).toString('base64')}`;
  } else {
    body.set(cfg.clientIdParam, creds.clientId);
    body.set('client_secret', creds.clientSecret);
  }
  return { url: cfg.tokenUrl, init: { method: 'POST', headers, body: body.toString() } };
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  refreshExpiresAt: string | null;
  scope: string | null;
  accountId: string | null;
}

const plusSeconds = (now: Date, s: unknown) =>
  typeof s === 'number' && s > 0 ? new Date(now.getTime() + s * 1000).toISOString() : null;

export function parseTokenResponse(raw: unknown, now: Date): TokenSet {
  let b = (raw ?? {}) as Record<string, unknown>;
  if (Array.isArray(b.data) && b.data[0]) b = b.data[0] as Record<string, unknown>; // Instagram
  else if (b.data && typeof b.data === 'object' && 'access_token' in (b.data as object)) b = b.data as Record<string, unknown>;
  if (typeof b.access_token !== 'string' || !b.access_token) {
    const err = b.error_description ?? b.error_message ?? (b.error as { message?: string })?.message ?? b.error;
    throw new Error(err ? `Token request failed: ${String(err)}` : 'Token request failed: no access token in the response.');
  }
  const id = b.open_id ?? b.user_id;
  return {
    accessToken: b.access_token,
    refreshToken: typeof b.refresh_token === 'string' ? b.refresh_token : null,
    expiresAt: plusSeconds(now, b.expires_in),
    refreshExpiresAt: plusSeconds(now, b.refresh_expires_in ?? b.refresh_token_expires_in),
    scope: typeof b.scope === 'string' ? b.scope : Array.isArray(b.permissions) ? b.permissions.join(',') : null,
    accountId: id != null ? String(id) : null,
  };
}

export const REFRESH_SKEW_MS = 5 * 60_000;

export function needsRefresh(expiresAt: string | null, now: Date, skewMs = REFRESH_SKEW_MS): boolean {
  return expiresAt != null && Date.parse(expiresAt) - now.getTime() <= skewMs;
}
