// The connect flow and token access, independent of Netlify and Supabase.
// Netlify functions supply the storage and env; tests use in-memory maps.
import type { Platform } from '../types';
import { PLATFORMS } from '../platforms';
import { challengeS256, createState, createVerifier, hashState } from './pkce';
import { PROVIDERS, buildAuthorizeUrl, credentialsFor, needsRefresh, parseTokenResponse, tokenRequest, type TokenSet } from './providers';
import { decryptSecret, encryptSecret } from './vault';
import { finalizeConnection } from './accounts';
import { readBody } from './http';

export const STATE_TTL_MS = 10 * 60_000;

export interface StateRow {
  state_hash: string;
  /** Hash of a random value kept in an HttpOnly cookie in the browser that started the flow. */
  binding_hash: string;
  owner_id: string;
  platform: Platform;
  verifier_enc: string | null;
  expires_at: string;
}

export interface ConnectionRow {
  owner_id: string;
  platform: Platform;
  account_id: string | null;
  account_name: string;
  access_token_enc: string;
  refresh_token_enc: string | null;
  expires_at: string | null;
  refresh_expires_at: string | null;
  scopes: string | null;
  status: 'active' | 'expired';
}

export interface OAuthDeps {
  env: Record<string, string | undefined>;
  key: Buffer;
  /** Public site URL. Comes from config, never from the request's Host header. */
  appUrl: string;
  fetch: typeof fetch;
  now: () => Date;
  saveState(row: StateRow): Promise<void>;
  /** Atomically delete and return the row (single use). */
  takeState(stateHash: string): Promise<StateRow | null>;
  /** Insert or replace (new connection from the consent screen). */
  saveConnection(row: ConnectionRow): Promise<void>;
  /** Compare-and-swap: replace only if the stored row still has prev's access token. False if it changed or was deleted. */
  replaceConnection(prev: ConnectionRow, next: ConnectionRow): Promise<boolean>;
  loadConnection(ownerId: string, platform: Platform): Promise<ConnectionRow | null>;
}

export const redirectUri = (appUrl: string, platform: Platform) => `${appUrl.replace(/\/$/, '')}/api/oauth/callback/${platform}`;
const aad = (ownerId: string, platform: Platform) => `${ownerId}:${platform}`;

/**
 * Returns the consent URL plus `binding`, which the caller must set as an
 * HttpOnly cookie. The callback only completes in the browser holding it, so
 * nobody can trick you into finishing a flow they started (which would put
 * your social account under their Cadence login).
 */
export async function startConnect(d: OAuthDeps, o: { ownerId: string; platform: Platform }): Promise<{ url: string; binding: string }> {
  const creds = credentialsFor(o.platform, d.env);
  const state = createState();
  const stateHash = hashState(state);
  const binding = createState();
  const verifier = PROVIDERS[o.platform].pkce ? createVerifier() : null;
  await d.saveState({
    state_hash: stateHash,
    binding_hash: hashState(binding),
    owner_id: o.ownerId,
    platform: o.platform,
    verifier_enc: verifier ? encryptSecret(verifier, d.key, `state:${stateHash}`) : null,
    expires_at: new Date(d.now().getTime() + STATE_TTL_MS).toISOString(),
  });
  const url = buildAuthorizeUrl(o.platform, {
    clientId: creds.clientId, redirectUri: redirectUri(d.appUrl, o.platform), state,
    codeChallenge: verifier ? challengeS256(verifier) : undefined,
  });
  return { url, binding };
}

export type FinishResult = { ok: true; platform: Platform; accountName: string } | { ok: false; message: string };

export async function finishConnect(
  d: OAuthDeps, q: { platform: Platform; state?: string | null; code?: string | null; error?: string | null; binding?: string | null },
): Promise<FinishResult> {
  const label = PLATFORMS[q.platform].label;
  if (!q.state) return { ok: false, message: 'The sign-in link was missing its security check. Start again from Settings.' };
  const row = await d.takeState(hashState(q.state));
  if (!row || row.platform !== q.platform || !q.binding || hashState(q.binding) !== row.binding_hash) return { ok: false, message: 'That sign-in link is invalid or was already used. Start again from Settings.' };
  if (Date.parse(row.expires_at) < d.now().getTime()) return { ok: false, message: 'That sign-in link expired. Start again from Settings.' };
  if (q.error || !q.code) return { ok: false, message: `${label} sign-in was cancelled.` };

  try {
    const creds = credentialsFor(q.platform, d.env);
    const verifier = row.verifier_enc ? decryptSecret(row.verifier_enc, d.key, `state:${row.state_hash}`) : undefined;
    const { url, init } = tokenRequest(q.platform, creds, {
      grant: 'authorization_code', code: q.code, redirectUri: redirectUri(d.appUrl, q.platform), verifier,
    });
    const res = await d.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    const tokens = parseTokenResponse(await readBody(res), d.now());
    const fin = await finalizeConnection(q.platform, tokens, creds, d.fetch, d.now(), { facebookPageId: d.env.FACEBOOK_PAGE_ID });
    await d.saveConnection(toRow(d, row.owner_id, q.platform, fin.tokens, fin.accountId, fin.accountName));
    return { ok: true, platform: q.platform, accountName: fin.accountName };
  } catch (e) {
    return { ok: false, message: `Couldn't connect ${label}. ${(e as Error).message}` };
  }
}

function toRow(d: OAuthDeps, ownerId: string, platform: Platform, t: TokenSet, accountId: string | null, accountName: string): ConnectionRow {
  const a = aad(ownerId, platform);
  return {
    owner_id: ownerId, platform, account_id: accountId, account_name: accountName,
    access_token_enc: encryptSecret(t.accessToken, d.key, a),
    refresh_token_enc: t.refreshToken ? encryptSecret(t.refreshToken, d.key, a) : null,
    expires_at: t.expiresAt, refresh_expires_at: t.refreshExpiresAt, scopes: t.scope, status: 'active',
  };
}

class TokenRejected extends Error {}

/** Refresh-token request: a 400/401 means the grant is dead; anything else may be temporary. */
async function requestTokens(d: OAuthDeps, url: string, init: RequestInit): Promise<TokenSet> {
  let res: Response;
  try {
    res = await d.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new Error((e as Error).message);
  }
  const body = await readBody(res);
  if (res.status === 400 || res.status === 401) throw new TokenRejected(String(res.status));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseTokenResponse(body, d.now());
}

/** A usable access token for publishing, refreshed (and re-stored) when close to expiry. */
export async function getAccessToken(d: OAuthDeps, ownerId: string, platform: Platform): Promise<{ token: string; accountId: string | null }> {
  const label = PLATFORMS[platform].label;
  const row = await d.loadConnection(ownerId, platform);
  if (!row) throw new Error(`Connect ${label} in Settings first.`);
  if (row.status !== 'active') throw new Error(`${label} access expired. Reconnect it in Settings.`);
  const a = aad(ownerId, platform);
  const current = decryptSecret(row.access_token_enc, d.key, a);
  // Instagram's 60-day tokens are renewed a week early, on any publish run.
  const skew = platform === 'instagram' ? 7 * 86_400_000 : undefined;
  if (!needsRefresh(row.expires_at, d.now(), skew)) return { token: current, accountId: row.account_id };

  let tokens: TokenSet;
  try {
    if (platform === 'instagram') {
      const u = new URL('https://graph.instagram.com/refresh_access_token');
      u.search = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: current }).toString();
      tokens = await requestTokens(d, u.toString(), { method: 'GET' });
    } else {
      if (!row.refresh_token_enc) throw new TokenRejected('no refresh token');
      const { url, init } = tokenRequest(platform, credentialsFor(platform, d.env), {
        grant: 'refresh_token', refreshToken: decryptSecret(row.refresh_token_enc, d.key, a),
      });
      tokens = await requestTokens(d, url, init);
    }
  } catch (e) {
    if (e instanceof TokenRejected) {
      // Only a confirmed dead grant expires the connection, and only if nobody changed it meanwhile.
      if (await d.replaceConnection(row, { ...row, status: 'expired' })) {
        throw new Error(`${label} access expired and couldn't be renewed. Reconnect it in Settings.`);
      }
      return useLatest(d, ownerId, platform); // a parallel run rotated the refresh token first
    }
    throw new Error(`Couldn't renew ${label} access just now (${(e as Error).message}). It will try again on the next run.`);
  }

  // Some platforms rotate refresh tokens, some don't: keep stored values the response leaves out.
  const next = toRow(d, ownerId, platform, tokens, row.account_id, row.account_name);
  if (!tokens.refreshToken) next.refresh_token_enc = row.refresh_token_enc;
  if (!tokens.refreshExpiresAt) next.refresh_expires_at = row.refresh_expires_at;
  if (!tokens.scope) next.scopes = row.scopes;
  if (await d.replaceConnection(row, next)) return { token: tokens.accessToken, accountId: row.account_id };

  // Someone else changed the row while we refreshed: a parallel run (use its token) or a disconnect.
  return useLatest(d, ownerId, platform);
}

async function useLatest(d: OAuthDeps, ownerId: string, platform: Platform) {
  const label = PLATFORMS[platform].label;
  const latest = await d.loadConnection(ownerId, platform);
  if (!latest) throw new Error(`Connect ${label} in Settings first.`);
  if (latest.status !== 'active') throw new Error(`${label} access expired. Reconnect it in Settings.`);
  return { token: decryptSecret(latest.access_token_enc, d.key, aad(ownerId, platform)), accountId: latest.account_id };
}
