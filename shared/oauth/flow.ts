// The connect flow and token access, independent of Netlify and Supabase.
// Netlify functions supply the storage and env; tests use in-memory maps.
import type { Platform } from '../types';
import { PLATFORMS } from '../platforms';
import { challengeS256, createState, createVerifier, hashState } from './pkce';
import { PROVIDERS, buildAuthorizeUrl, credentialsFor, needsRefresh, parseTokenResponse, tokenRequest, type TokenSet } from './providers';
import { decryptSecret, encryptSecret } from './vault';
import { finalizeConnection } from './accounts';
import { getJson, readBody } from './http';

export const STATE_TTL_MS = 10 * 60_000;

export interface StateRow { state_hash: string; owner_id: string; platform: Platform; verifier_enc: string | null; expires_at: string }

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
  saveConnection(row: ConnectionRow): Promise<void>;
  loadConnection(ownerId: string, platform: Platform): Promise<ConnectionRow | null>;
}

export const redirectUri = (appUrl: string, platform: Platform) => `${appUrl.replace(/\/$/, '')}/api/oauth/callback/${platform}`;
const aad = (ownerId: string, platform: Platform) => `${ownerId}:${platform}`;

export async function startConnect(d: OAuthDeps, o: { ownerId: string; platform: Platform }): Promise<{ url: string }> {
  const creds = credentialsFor(o.platform, d.env);
  const state = createState();
  const stateHash = hashState(state);
  const verifier = PROVIDERS[o.platform].pkce ? createVerifier() : null;
  await d.saveState({
    state_hash: stateHash,
    owner_id: o.ownerId,
    platform: o.platform,
    verifier_enc: verifier ? encryptSecret(verifier, d.key, `state:${stateHash}`) : null,
    expires_at: new Date(d.now().getTime() + STATE_TTL_MS).toISOString(),
  });
  const url = buildAuthorizeUrl(o.platform, {
    clientId: creds.clientId, redirectUri: redirectUri(d.appUrl, o.platform), state,
    codeChallenge: verifier ? challengeS256(verifier) : undefined,
  });
  return { url };
}

export type FinishResult = { ok: true; platform: Platform; accountName: string } | { ok: false; message: string };

export async function finishConnect(
  d: OAuthDeps, q: { platform: Platform; state?: string | null; code?: string | null; error?: string | null },
): Promise<FinishResult> {
  const label = PLATFORMS[q.platform].label;
  if (!q.state) return { ok: false, message: 'The sign-in link was missing its security check. Start again from Settings.' };
  const row = await d.takeState(hashState(q.state));
  if (!row || row.platform !== q.platform) return { ok: false, message: 'That sign-in link is invalid or was already used. Start again from Settings.' };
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
    const fin = await finalizeConnection(q.platform, tokens, creds, d.fetch, d.now());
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

  try {
    let tokens: TokenSet;
    if (platform === 'instagram') {
      const u = new URL('https://graph.instagram.com/refresh_access_token');
      u.search = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: current }).toString();
      tokens = parseTokenResponse(await getJson(d.fetch, u.toString()), d.now());
    } else {
      if (!row.refresh_token_enc) throw new Error('no refresh token');
      const { url, init } = tokenRequest(platform, credentialsFor(platform, d.env), {
        grant: 'refresh_token', refreshToken: decryptSecret(row.refresh_token_enc, d.key, a),
      });
      const res = await d.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
      tokens = parseTokenResponse(await readBody(res), d.now());
    }
    // Some platforms rotate refresh tokens, some don't: keep the old one if none came back.
    const refreshed = toRow(d, ownerId, platform, tokens, row.account_id, row.account_name);
    if (!tokens.refreshToken) refreshed.refresh_token_enc = row.refresh_token_enc;
    if (!tokens.refreshExpiresAt) refreshed.refresh_expires_at = row.refresh_expires_at;
    await d.saveConnection(refreshed);
    return { token: tokens.accessToken, accountId: row.account_id };
  } catch {
    await d.saveConnection({ ...row, status: 'expired' });
    throw new Error(`${label} access expired and couldn't be renewed. Reconnect it in Settings.`);
  }
}
