import { describe, expect, it } from 'vitest';
import { PROVIDERS, buildAuthorizeUrl, credentialsFor, needsRefresh, parseTokenResponse, tokenRequest } from './providers';
import { PLATFORM_IDS } from '../types';

const NOW = new Date('2026-12-17T00:00:00Z');
const creds = { clientId: 'cid', clientSecret: 'shh' };
const form = (init: RequestInit) => new URLSearchParams(init.body as string);

describe('provider registry', () => {
  it('covers every platform with an HTTPS authorize and token endpoint', () => {
    for (const p of PLATFORM_IDS) {
      expect(PROVIDERS[p].authorizeUrl).toMatch(/^https:\/\//);
      expect(PROVIDERS[p].tokenUrl).toMatch(/^https:\/\//);
    }
  });

  it('asks only for least-privilege publish scopes', () => {
    expect(PROVIDERS.x.scopes.sort()).toEqual(['offline.access', 'tweet.read', 'tweet.write', 'users.read']);
    expect(PROVIDERS.linkedin.scopes.sort()).toEqual(['openid', 'profile', 'w_member_social']);
    expect(PROVIDERS.facebook.scopes.sort()).toEqual(['pages_manage_posts', 'pages_read_engagement', 'pages_show_list']);
    expect(PROVIDERS.instagram.scopes.sort()).toEqual(['instagram_business_basic', 'instagram_business_content_publish']);
    expect(PROVIDERS.tiktok.scopes.sort()).toEqual(['user.info.basic', 'video.publish']);
    expect(PROVIDERS.youtube.scopes).toEqual(['https://www.googleapis.com/auth/youtube.upload']);
  });

  it('uses PKCE wherever the platform supports it for web apps', () => {
    expect(PROVIDERS.x.pkce).toBe(true);
    expect(PROVIDERS.youtube.pkce).toBe(true);
  });
});

describe('credentialsFor', () => {
  it('reads <PLATFORM>_CLIENT_ID / _CLIENT_SECRET', () => {
    expect(credentialsFor('linkedin', { LINKEDIN_CLIENT_ID: 'a', LINKEDIN_CLIENT_SECRET: 'b' })).toEqual({ clientId: 'a', clientSecret: 'b' });
  });
  it('names the missing variables', () => {
    expect(() => credentialsFor('tiktok', {})).toThrow(/TIKTOK_CLIENT_ID.*TIKTOK_CLIENT_SECRET/);
  });
});

describe('buildAuthorizeUrl', () => {
  it('builds an X URL with state and S256 challenge', () => {
    const u = new URL(buildAuthorizeUrl('x', { clientId: 'cid', redirectUri: 'https://app/cb', state: 'st', codeChallenge: 'ch' }));
    expect(u.origin + u.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('client_id')).toBe('cid');
    expect(u.searchParams.get('state')).toBe('st');
    expect(u.searchParams.get('code_challenge')).toBe('ch');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe(PROVIDERS.x.scopes.join(' '));
  });

  it('uses client_key and comma scopes for TikTok', () => {
    const u = new URL(buildAuthorizeUrl('tiktok', { clientId: 'ck', redirectUri: 'https://app/cb', state: 'st' }));
    expect(u.searchParams.get('client_key')).toBe('ck');
    expect(u.searchParams.get('client_id')).toBeNull();
    expect(u.searchParams.get('scope')).toBe('user.info.basic,video.publish');
  });

  it('requests offline access for YouTube', () => {
    const u = new URL(buildAuthorizeUrl('youtube', { clientId: 'c', redirectUri: 'https://app/cb', state: 's', codeChallenge: 'ch' }));
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent');
  });

  it('refuses to start a PKCE platform without a challenge', () => {
    expect(() => buildAuthorizeUrl('x', { clientId: 'c', redirectUri: 'https://app/cb', state: 's' })).toThrow(/PKCE/);
  });
});

describe('tokenRequest', () => {
  it('X: code exchange with verifier, secret in Basic header not body', () => {
    const { url, init } = tokenRequest('x', creds, { grant: 'authorization_code', code: 'c0de', redirectUri: 'https://app/cb', verifier: 'ver' });
    expect(url).toBe('https://api.x.com/2/oauth2/token');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('cid:shh').toString('base64')}`);
    const f = form(init);
    expect(f.get('grant_type')).toBe('authorization_code');
    expect(f.get('code')).toBe('c0de');
    expect(f.get('code_verifier')).toBe('ver');
    expect(f.get('redirect_uri')).toBe('https://app/cb');
    expect(f.get('client_secret')).toBeNull();
  });

  it('TikTok: refresh with client_key + secret in body', () => {
    const { url, init } = tokenRequest('tiktok', creds, { grant: 'refresh_token', refreshToken: 'r1' });
    expect(url).toBe('https://open.tiktokapis.com/v2/oauth/token/');
    const f = form(init);
    expect(f.get('grant_type')).toBe('refresh_token');
    expect(f.get('refresh_token')).toBe('r1');
    expect(f.get('client_key')).toBe('cid');
    expect(f.get('client_secret')).toBe('shh');
  });
});

describe('parseTokenResponse', () => {
  it('normalises expiry and refresh token', () => {
    expect(parseTokenResponse({ access_token: 'a', refresh_token: 'r', expires_in: 7200, scope: 'x y' }, NOW)).toMatchObject({
      accessToken: 'a', refreshToken: 'r', expiresAt: '2026-12-17T02:00:00.000Z', scope: 'x y',
    });
  });
  it('unwraps Instagram data[] responses and keeps user_id', () => {
    expect(parseTokenResponse({ data: [{ access_token: 'a', user_id: 42 }] }, NOW)).toMatchObject({ accessToken: 'a', expiresAt: null, accountId: '42' });
  });
  it('unwraps an object-valued data envelope', () => {
    expect(parseTokenResponse({ data: { access_token: 'a', open_id: 'oid' } }, NOW)).toMatchObject({ accessToken: 'a', accountId: 'oid' });
  });
  it('keeps the TikTok open_id', () => {
    expect(parseTokenResponse({ access_token: 'a', open_id: 'oid', expires_in: 86400 }, NOW).accountId).toBe('oid');
  });
  it('throws the provider error message', () => {
    expect(() => parseTokenResponse({ error: 'invalid_grant', error_description: 'Code expired' }, NOW)).toThrow(/Code expired/);
    expect(() => parseTokenResponse({}, NOW)).toThrow(/access token/);
  });
});

describe('needsRefresh', () => {
  it('is false for non-expiring tokens', () => expect(needsRefresh(null, NOW)).toBe(false));
  it('is true within 5 minutes of expiry', () => {
    expect(needsRefresh('2026-12-17T00:04:00Z', NOW)).toBe(true);
    expect(needsRefresh('2026-12-17T00:10:00Z', NOW)).toBe(false);
  });
});
