import { describe, expect, it } from 'vitest';
import { finalizeConnection } from './accounts';
import { fakeFetch } from './fakeFetch';
import { GRAPH_VERSION, type TokenSet } from './providers';

const NOW = new Date('2026-12-17T00:00:00Z');
const creds = { clientId: 'app', clientSecret: 'sec' };
const tok = (over: Partial<TokenSet> = {}): TokenSet => ({
  accessToken: 'short', refreshToken: null, expiresAt: null, refreshExpiresAt: null, scope: null, accountId: null, ...over,
});

describe('finalizeConnection', () => {
  it('X: looks up the handle', async () => {
    const f = fakeFetch([['GET', 'https://api.x.com/2/users/me', { json: { data: { id: '9', username: 'yuga' } } }]]);
    const r = await finalizeConnection('x', tok({ accessToken: 'xa' }), creds, f.impl, NOW);
    expect(r).toMatchObject({ accountId: '9', accountName: '@yuga' });
    expect(f.calls[0].headers.authorization).toBe('Bearer xa');
  });

  it('LinkedIn: uses OpenID userinfo for the member id', async () => {
    const f = fakeFetch([['GET', 'https://api.linkedin.com/v2/userinfo', { json: { sub: 'abc', name: 'Yuga B' } }]]);
    expect(await finalizeConnection('linkedin', tok(), creds, f.impl, NOW)).toMatchObject({ accountId: 'abc', accountName: 'Yuga B' });
  });

  it('Facebook: swaps for a long-lived token, then stores the Page token (never the user token)', async () => {
    const f = fakeFetch([
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`, { json: { access_token: 'long-user' } }],
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`, { json: { data: [{ id: 'pg1', name: 'My Page', access_token: 'page-tok' }] } }],
    ]);
    const r = await finalizeConnection('facebook', tok(), creds, f.impl, NOW);
    expect(r).toMatchObject({ accountId: 'pg1', accountName: 'My Page' });
    expect(r.tokens.accessToken).toBe('page-tok');
    expect(r.tokens.expiresAt).toBeNull();
    expect(new URL(f.calls[0].url).searchParams.get('grant_type')).toBe('fb_exchange_token');
    expect(new URL(f.calls[1].url).searchParams.get('access_token')).toBe('long-user');
  });

  it('Facebook: refuses to guess between several Pages', async () => {
    const f = fakeFetch([
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`, { json: { access_token: 'long-user' } }],
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`, { json: { data: [{ id: 'a', name: 'A', access_token: 't1' }, { id: 'b', name: 'B', access_token: 't2' }] } }],
    ]);
    await expect(finalizeConnection('facebook', tok(), creds, f.impl, NOW)).rejects.toThrow(/FACEBOOK_PAGE_ID/);
  });

  it('Facebook: picks the Page named by FACEBOOK_PAGE_ID', async () => {
    const f = fakeFetch([
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`, { json: { access_token: 'long-user' } }],
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`, { json: { data: [{ id: 'a', name: 'A', access_token: 't1' }, { id: 'b', name: 'B', access_token: 't2' }] } }],
    ]);
    const r = await finalizeConnection('facebook', tok(), creds, f.impl, NOW, { facebookPageId: 'b' });
    expect(r).toMatchObject({ accountId: 'b', accountName: 'B' });
    expect(r.tokens.accessToken).toBe('t2');
  });

  it('Facebook: explains when no Page was granted', async () => {
    const f = fakeFetch([
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`, { json: { access_token: 'long-user' } }],
      ['GET', `https://graph.facebook.com/${GRAPH_VERSION}/me/accounts`, { json: { data: [] } }],
    ]);
    await expect(finalizeConnection('facebook', tok(), creds, f.impl, NOW)).rejects.toThrow(/Page/);
  });

  it('Instagram: swaps for the 60-day token and reads the username', async () => {
    const f = fakeFetch([
      ['GET', 'https://graph.instagram.com/access_token', { json: { access_token: 'ig-long', expires_in: 5184000 } }],
      ['GET', `https://graph.instagram.com/${GRAPH_VERSION}/me`, { json: { user_id: '777', username: 'brand' } }],
    ]);
    const r = await finalizeConnection('instagram', tok({ accountId: '777' }), creds, f.impl, NOW);
    expect(r.tokens.accessToken).toBe('ig-long');
    expect(r.tokens.expiresAt).toBe('2027-02-15T00:00:00.000Z');
    expect(r).toMatchObject({ accountId: '777', accountName: '@brand' });
    expect(new URL(f.calls[0].url).searchParams.get('grant_type')).toBe('ig_exchange_token');
  });

  it('TikTok: reads display name', async () => {
    const f = fakeFetch([['GET', 'https://open.tiktokapis.com/v2/user/info/', { json: { data: { user: { open_id: 'oid', display_name: 'Yuga' } } } }]]);
    expect(await finalizeConnection('tiktok', tok({ accountId: 'oid' }), creds, f.impl, NOW)).toMatchObject({ accountId: 'oid', accountName: 'Yuga' });
  });

  it('YouTube: needs no extra scope to finish', async () => {
    const f = fakeFetch([]);
    const r = await finalizeConnection('youtube', tok({ refreshToken: 'r' }), creds, f.impl, NOW);
    expect(r.accountName).toBe('YouTube channel');
    expect(f.calls).toHaveLength(0);
  });

  it('YouTube: refuses a grant without a refresh token (scheduled posts would break in an hour)', async () => {
    await expect(finalizeConnection('youtube', tok(), creds, fakeFetch([]).impl, NOW)).rejects.toThrow(/refresh token/);
  });
});
