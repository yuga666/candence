import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { finishConnect, startConnect, getAccessToken, STATE_TTL_MS, type ConnectionRow, type OAuthDeps, type StateRow } from './flow';
import { challengeS256, hashState } from './pkce';
import { decryptSecret, encryptSecret } from './vault';
import { fakeFetch } from './fakeFetch';
import type { Platform } from '../types';

const KEY = randomBytes(32);
const ENV = { X_CLIENT_ID: 'xid', X_CLIENT_SECRET: 'xsec', TIKTOK_CLIENT_ID: 'tk', TIKTOK_CLIENT_SECRET: 'ts', INSTAGRAM_CLIENT_ID: 'ig', INSTAGRAM_CLIENT_SECRET: 'igs' };
const APP = 'https://cadence.example';

function deps(routes: Parameters<typeof fakeFetch>[0] = [], now = new Date('2026-12-17T00:00:00Z')) {
  const states = new Map<string, StateRow>();
  const conns = new Map<string, ConnectionRow>();
  const f = fakeFetch(routes);
  const d: OAuthDeps = {
    env: ENV, key: KEY, appUrl: APP, fetch: f.impl, now: () => now,
    saveState: async (r) => { states.set(r.state_hash, r); },
    takeState: async (h) => { const r = states.get(h) ?? null; states.delete(h); return r; },
    saveConnection: async (r) => { conns.set(`${r.owner_id}:${r.platform}`, r); },
    replaceConnection: async (prev, next) => {
      const k = `${prev.owner_id}:${prev.platform}`;
      if (conns.get(k)?.access_token_enc !== prev.access_token_enc) return false;
      conns.set(k, next);
      return true;
    },
    loadConnection: async (o, p) => conns.get(`${o}:${p}`) ?? null,
  };
  return { d, states, conns, calls: f.calls };
}

describe('startConnect', () => {
  it('stores a hashed, expiring state with an encrypted verifier and returns the authorize URL', async () => {
    const { d, states } = deps();
    const { url } = await startConnect(d, { ownerId: 'u1', platform: 'x' });
    const u = new URL(url);
    const state = u.searchParams.get('state')!;
    expect(u.searchParams.get('redirect_uri')).toBe(`${APP}/api/oauth/callback/x`);
    const row = states.get(hashState(state))!;
    expect(row).toMatchObject({ owner_id: 'u1', platform: 'x' });
    expect(states.has(state)).toBe(false); // raw state never stored
    const verifier = decryptSecret(row.verifier_enc!, KEY, `state:${row.state_hash}`);
    expect(u.searchParams.get('code_challenge')).toBe(challengeS256(verifier));
    expect(Date.parse(row.expires_at) - d.now().getTime()).toBe(STATE_TTL_MS);
  });

  it('fails clearly when the platform has no credentials', async () => {
    await expect(startConnect(deps().d, { ownerId: 'u1', platform: 'linkedin' })).rejects.toThrow(/LINKEDIN_CLIENT_ID/);
  });
});

const xRoutes: Parameters<typeof fakeFetch>[0] = [
  ['POST', 'https://api.x.com/2/oauth2/token', { json: { access_token: 'AT', refresh_token: 'RT', expires_in: 7200, scope: 'tweet.write' } }],
  ['GET', 'https://api.x.com/2/users/me', { json: { data: { id: '9', username: 'yuga' } } }],
];

describe('finishConnect', () => {
  async function started(routes = xRoutes) {
    const h = deps(routes);
    const { url, binding } = await startConnect(h.d, { ownerId: 'u1', platform: 'x' });
    return { ...h, state: new URL(url).searchParams.get('state')!, binding };
  }

  it('exchanges the code with the verifier and stores only encrypted tokens', async () => {
    const h = await started();
    const res = await finishConnect(h.d, { platform: 'x', code: 'c0de', state: h.state, binding: h.binding });
    expect(res).toEqual({ ok: true, platform: 'x', accountName: '@yuga' });
    expect(new URLSearchParams(h.calls[0].body!).get('code_verifier')).toMatch(/^[\w-]{43}$/);
    const row = h.conns.get('u1:x')!;
    expect(JSON.stringify(row)).not.toContain('AT');
    expect(decryptSecret(row.access_token_enc, KEY, 'u1:x')).toBe('AT');
    expect(decryptSecret(row.refresh_token_enc!, KEY, 'u1:x')).toBe('RT');
    expect(row).toMatchObject({ account_id: '9', status: 'active', expires_at: '2026-12-17T02:00:00.000Z' });
  });

  it('accepts a state only once', async () => {
    const h = await started();
    await finishConnect(h.d, { platform: 'x', code: 'c0de', state: h.state, binding: h.binding });
    expect(await finishConnect(h.d, { platform: 'x', code: 'c0de', state: h.state, binding: h.binding })).toMatchObject({ ok: false });
  });

  it('rejects a callback finished in a different browser than the one that started it', async () => {
    const h = await started();
    expect(await finishConnect(h.d, { platform: 'x', code: 'c0de', state: h.state, binding: 'attacker-cookie' })).toMatchObject({ ok: false });
    expect(await finishConnect(h.d, { platform: 'x', code: 'c0de', state: h.state, binding: null })).toMatchObject({ ok: false });
    expect(h.calls).toHaveLength(0);
    expect(h.conns.size).toBe(0);
  });

  it('rejects an unknown state without calling the platform', async () => {
    const h = deps(xRoutes);
    expect(await finishConnect(h.d, { platform: 'x', code: 'c', state: 'forged' })).toMatchObject({ ok: false });
    expect(h.calls).toHaveLength(0);
  });

  it('rejects an expired state', async () => {
    const h = await started();
    h.d.now = () => new Date(Date.parse('2026-12-17T00:00:00Z') + STATE_TTL_MS + 1);
    expect(await finishConnect(h.d, { platform: 'x', code: 'c', state: h.state, binding: h.binding })).toMatchObject({ ok: false, message: expect.stringMatching(/expired/i) });
  });

  it('rejects a state started for another platform', async () => {
    const h = await started();
    expect(await finishConnect(h.d, { platform: 'tiktok', code: 'c', state: h.state, binding: h.binding })).toMatchObject({ ok: false });
  });

  it('reports a denied consent and burns the state', async () => {
    const h = await started();
    expect(await finishConnect(h.d, { platform: 'x', error: 'access_denied', state: h.state, binding: h.binding })).toMatchObject({ ok: false, message: expect.stringMatching(/cancel/i) });
    expect(h.states.size).toBe(0);
  });

  it('reports a failed token exchange without storing anything', async () => {
    const h = await started([['POST', 'https://api.x.com/2/oauth2/token', { status: 400, json: { error: 'invalid_request', error_description: 'bad code' } }]]);
    expect(await finishConnect(h.d, { platform: 'x', code: 'c', state: h.state, binding: h.binding })).toMatchObject({ ok: false, message: expect.stringMatching(/bad code/) });
    expect(h.conns.size).toBe(0);
  });
});

describe('getAccessToken', () => {
  const row = (over: Partial<ConnectionRow> = {}, platform: Platform = 'x'): ConnectionRow => ({
    owner_id: 'u1', platform, account_id: '9', account_name: '@yuga',
    access_token_enc: encryptSecret('OLD', KEY, `u1:${platform}`), refresh_token_enc: encryptSecret('RT', KEY, `u1:${platform}`),
    expires_at: '2026-12-17T02:00:00Z', refresh_expires_at: null, scopes: null, status: 'active', ...over,
  });

  it('returns the stored token while it is fresh', async () => {
    const h = deps();
    h.conns.set('u1:x', row());
    expect(await getAccessToken(h.d, 'u1', 'x')).toEqual({ token: 'OLD', accountId: '9' });
    expect(h.calls).toHaveLength(0);
  });

  it('refreshes near expiry and stores the rotated tokens encrypted', async () => {
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', { json: { access_token: 'NEW', refresh_token: 'RT2', expires_in: 7200 } }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z' }));
    expect((await getAccessToken(h.d, 'u1', 'x')).token).toBe('NEW');
    expect(new URLSearchParams(h.calls[0].body!).get('refresh_token')).toBe('RT');
    const saved = h.conns.get('u1:x')!;
    expect(decryptSecret(saved.refresh_token_enc!, KEY, 'u1:x')).toBe('RT2');
    expect(saved.expires_at).toBe('2026-12-17T02:00:00.000Z');
  });

  it('refreshes Instagram with ig_refresh_token', async () => {
    const h = deps([['GET', 'https://graph.instagram.com/refresh_access_token', { json: { access_token: 'IG2', expires_in: 5184000 } }]]);
    h.conns.set('u1:instagram', row({ refresh_token_enc: null, expires_at: '2026-12-20T00:00:00Z' }, 'instagram'));
    expect((await getAccessToken(h.d, 'u1', 'instagram')).token).toBe('IG2');
    expect(new URL(h.calls[0].url).searchParams.get('grant_type')).toBe('ig_refresh_token');
  });

  it('marks the connection expired and asks to reconnect when refresh fails', async () => {
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', { status: 400, json: { error: 'invalid_grant' } }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z' }));
    await expect(getAccessToken(h.d, 'u1', 'x')).rejects.toThrow(/reconnect/i);
    expect(h.conns.get('u1:x')!.status).toBe('expired');
  });

  it('keeps the connection active when the platform is only temporarily down', async () => {
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', { status: 503, json: { error: 'unavailable' } }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z' }));
    await expect(getAccessToken(h.d, 'u1', 'x')).rejects.toThrow(/try again|temporar/i);
    expect(h.conns.get('u1:x')!.status).toBe('active');
  });

  it('keeps stored scopes when the refresh response omits them', async () => {
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', { json: { access_token: 'NEW', expires_in: 7200 } }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z', scopes: 'tweet.write' }));
    await getAccessToken(h.d, 'u1', 'x');
    expect(h.conns.get('u1:x')!.scopes).toBe('tweet.write');
  });

  it('does not resurrect a connection deleted while its refresh was in flight', async () => {
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', () => { h.conns.delete('u1:x'); return { json: { access_token: 'NEW', expires_in: 7200 } }; }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z' }));
    await expect(getAccessToken(h.d, 'u1', 'x')).rejects.toThrow(/Connect X/);
    expect(h.conns.has('u1:x')).toBe(false);
  });

  it('uses the newer token when another run refreshed first', async () => {
    const newer = encryptSecret('OTHER', KEY, 'u1:x');
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', () => {
      h.conns.set('u1:x', { ...h.conns.get('u1:x')!, access_token_enc: newer, expires_at: '2026-12-17T02:00:00Z' });
      return { json: { access_token: 'NEW', expires_in: 7200 } };
    }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z' }));
    expect((await getAccessToken(h.d, 'u1', 'x')).token).toBe('OTHER');
    expect(h.conns.get('u1:x')!.access_token_enc).toBe(newer);
  });

  it('uses the other run\'s token when its rotation made our refresh token invalid', async () => {
    const newer = encryptSecret('OTHER', KEY, 'u1:x');
    const h = deps([['POST', 'https://api.x.com/2/oauth2/token', () => {
      h.conns.set('u1:x', { ...h.conns.get('u1:x')!, access_token_enc: newer, expires_at: '2026-12-17T02:00:00Z' });
      return { status: 400, json: { error: 'invalid_grant' } };
    }]]);
    h.conns.set('u1:x', row({ expires_at: '2026-12-17T00:01:00Z' }));
    expect((await getAccessToken(h.d, 'u1', 'x')).token).toBe('OTHER');
    expect(h.conns.get('u1:x')!.status).toBe('active');
  });

  it('asks to connect when there is no connection', async () => {
    await expect(getAccessToken(deps().d, 'u1', 'linkedin')).rejects.toThrow(/Connect LinkedIn/);
  });
});
