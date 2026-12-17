// Supabase-backed storage for the OAuth flow. Server-side only.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Platform } from '../../shared/types';
import type { ConnectionRow, OAuthDeps, StateRow } from '../../shared/oauth/flow';
import { getAccessToken } from '../../shared/oauth/flow';
import { loadKey } from '../../shared/oauth/vault';
import { directPublisher } from '../../shared/publisher/direct';
import { selectPublisher } from '../../shared/publisher/select';
import type { Publisher } from '../../shared/publisher/adapter';

export function appUrl(): string {
  // APP_URL if you use a custom domain; Netlify sets URL to the primary site URL.
  const url = process.env.APP_URL || process.env.URL;
  if (!url) throw new Error('APP_URL is not set.');
  return url;
}

export function oauthDeps(db: SupabaseClient): OAuthDeps {
  return {
    env: process.env,
    key: loadKey(process.env.TOKEN_ENCRYPTION_KEY),
    appUrl: appUrl(),
    fetch,
    now: () => new Date(),
    async saveState(row: StateRow) {
      // Housekeeping: drop this user's stale attempts.
      await db.from('oauth_states').delete().eq('owner_id', row.owner_id).lt('expires_at', new Date().toISOString());
      const { error } = await db.from('oauth_states').insert(row);
      if (error) throw new Error(`save state: ${error.message}`);
    },
    async takeState(stateHash: string) {
      const { data, error } = await db.from('oauth_states').delete().eq('state_hash', stateHash).select('*').maybeSingle();
      if (error) throw new Error(`take state: ${error.message}`);
      return (data as StateRow | null) ?? null;
    },
    async saveConnection(row: ConnectionRow) {
      const { error } = await db.from('social_connections').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'owner_id,platform' });
      if (error) throw new Error(`save connection: ${error.message}`);
    },
    async replaceConnection(prev: ConnectionRow, next: ConnectionRow) {
      // Conditional update (never an upsert), so a refresh can't resurrect a disconnected account
      // or overwrite tokens another run just stored.
      const { data, error } = await db.from('social_connections')
        .update({ ...next, updated_at: new Date().toISOString() })
        .eq('owner_id', prev.owner_id).eq('platform', prev.platform).eq('access_token_enc', prev.access_token_enc)
        .select('platform');
      if (error) throw new Error(`update connection: ${error.message}`);
      return (data?.length ?? 0) > 0;
    },
    async loadConnection(ownerId: string, platform: Platform) {
      const { data, error } = await db.from('social_connections').select('*').eq('owner_id', ownerId).eq('platform', platform).maybeSingle();
      if (error) throw new Error(`load connection: ${error.message}`);
      return (data as ConnectionRow | null) ?? null;
    },
  };
}

/** The publisher for one user: mock, their own OAuth connections, or a configured third party. */
export function publisherFor(db: SupabaseClient, ownerId: string, mock: boolean): Publisher {
  return selectPublisher({
    mock,
    env: process.env,
    direct: () => {
      const deps = oauthDeps(db);
      const media = process.env.SUPABASE_URL ? `${process.env.SUPABASE_URL.replace(/\/$/, '')}/storage/v1/object/public/media/` : undefined;
      return directPublisher({ getToken: (p) => getAccessToken(deps, ownerId, p), fetch, allowedMediaPrefix: media });
    },
  });
}

/** The signed-in user behind a request's Supabase access token, or null. */
export async function userFrom(req: Request, db: SupabaseClient): Promise<string | null> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  return error || !data.user ? null : data.user.id;
}

export const BINDING_COOKIE = '__Host-cadence_oauth';

/** HttpOnly, Secure, host-only cookie that ties a consent flow to the browser that started it. */
export const bindingCookie = (value: string, maxAgeSeconds: number) =>
  `${BINDING_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`;

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}
