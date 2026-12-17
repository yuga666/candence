import { describe, expect, it } from 'vitest';
import { directPublisher, LINKEDIN_VERSION } from './direct';
import { fakeFetch } from '../oauth/fakeFetch';
import { GRAPH_VERSION } from '../oauth/providers';
import type { PublishJob } from './adapter';
import type { Platform } from '../types';

const job = (platforms: Platform[], media: PublishJob['media'] = [], caption = 'Hello world'): PublishJob => ({
  postId: 'p1', title: 'Launch day', platforms, media,
  captions: Object.fromEntries(platforms.map((p) => [p, caption])),
});
const IMG = { url: 'https://cdn.example/a.jpg', type: 'image' as const };
const VID = { url: 'https://cdn.example/v.mp4', type: 'video' as const };
const tokens = async (p: Platform) => ({ token: `tok-${p}`, accountId: { x: '9', linkedin: 'abc', facebook: 'pg1', instagram: '777', tiktok: 'oid', youtube: null }[p] });
const pub = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  return { publish: directPublisher({ getToken: tokens, fetch: f.impl, sleep: async () => {} }), calls: f.calls };
};
const form = (b: string | null) => new URLSearchParams(b ?? '');

describe('direct publisher: X', () => {
  it('posts the caption as a tweet', async () => {
    const { publish, calls } = pub([['POST', 'https://api.x.com/2/tweets', { status: 201, json: { data: { id: '123' } } }]]);
    const [r] = await publish(job(['x']));
    expect(r).toMatchObject({ platform: 'x', ok: true, externalId: '123', url: 'https://x.com/i/web/status/123' });
    expect(JSON.parse(calls[0].body!)).toEqual({ text: 'Hello world' });
    expect(calls[0].headers.authorization).toBe('Bearer tok-x');
  });
  it('says plainly that media is not supported yet', async () => {
    const [r] = await pub([]).publish(job(['x'], [IMG]));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/media/i);
  });
});

describe('direct publisher: LinkedIn', () => {
  it('creates a member post with the versioned Posts API', async () => {
    const { publish, calls } = pub([['POST', 'https://api.linkedin.com/rest/posts', { status: 201, headers: { 'x-restli-id': 'urn:li:share:42' } }]]);
    const [r] = await publish(job(['linkedin']));
    expect(r).toMatchObject({ ok: true, externalId: 'urn:li:share:42', url: 'https://www.linkedin.com/feed/update/urn:li:share:42' });
    expect(calls[0].headers['linkedin-version']).toBe(LINKEDIN_VERSION);
    expect(calls[0].headers['x-restli-protocol-version']).toBe('2.0.0');
    expect(JSON.parse(calls[0].body!)).toMatchObject({ author: 'urn:li:person:abc', commentary: 'Hello world', visibility: 'PUBLIC', lifecycleState: 'PUBLISHED' });
  });
});

describe('direct publisher: Facebook Page', () => {
  const G = `https://graph.facebook.com/${GRAPH_VERSION}`;
  it('text goes to /feed with the token in the body, not the URL', async () => {
    const { publish, calls } = pub([['POST', `${G}/pg1/feed`, { json: { id: 'pg1_5' } }]]);
    const [r] = await publish(job(['facebook']));
    expect(r).toMatchObject({ ok: true, externalId: 'pg1_5', url: 'https://www.facebook.com/pg1_5' });
    expect(calls[0].url).not.toContain('tok-');
    expect(form(calls[0].body).get('access_token')).toBe('tok-facebook');
    expect(form(calls[0].body).get('message')).toBe('Hello world');
  });
  it('an image goes to /photos', async () => {
    const { publish, calls } = pub([['POST', `${G}/pg1/photos`, { json: { id: '1', post_id: 'pg1_6' } }]]);
    const [r] = await publish(job(['facebook'], [IMG]));
    expect(r).toMatchObject({ ok: true, externalId: 'pg1_6' });
    expect(form(calls[0].body).get('url')).toBe(IMG.url);
    expect(form(calls[0].body).get('caption')).toBe('Hello world');
  });
  it('a video goes to /videos', async () => {
    const { publish, calls } = pub([['POST', `${G}/pg1/videos`, { json: { id: 'v1' } }]]);
    expect((await publish(job(['facebook'], [VID])))[0].ok).toBe(true);
    expect(form(calls[0].body).get('file_url')).toBe(VID.url);
  });
  it('refuses several files instead of silently dropping some', async () => {
    const r = (await pub([]).publish(job(['facebook'], [IMG, IMG])))[0];
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/one/i);
  });
  it('surfaces the Graph error message', async () => {
    const { publish } = pub([['POST', `${G}/pg1/feed`, { status: 400, json: { error: { message: 'Session expired' } } }]]);
    expect((await publish(job(['facebook'])))[0].error).toMatch(/Session expired/);
  });
});

describe('direct publisher: Instagram', () => {
  const G = `https://graph.instagram.com/${GRAPH_VERSION}`;
  it('single image: container then publish', async () => {
    const { publish, calls } = pub([
      ['POST', `${G}/777/media_publish`, { json: { id: 'm1' } }],
      ['POST', `${G}/777/media`, { json: { id: 'c1' } }],
      ['GET', `${G}/c1`, { json: { status_code: 'FINISHED' } }],
      ['GET', `${G}/m1`, { json: { permalink: 'https://instagram.com/p/xyz' } }],
    ]);
    const [r] = await publish(job(['instagram'], [IMG]));
    expect(r).toMatchObject({ ok: true, externalId: 'm1', url: 'https://instagram.com/p/xyz' });
    expect(form(calls[0].body).get('image_url')).toBe(IMG.url);
    expect(form(calls[0].body).get('caption')).toBe('Hello world');
    expect(form(calls.find((c) => c.url.endsWith('/media_publish'))!.body).get('creation_id')).toBe('c1');
  });
  it('video becomes a Reel and waits until processing finishes', async () => {
    let polls = 0;
    const { publish, calls } = pub([
      ['POST', `${G}/777/media_publish`, { json: { id: 'm2' } }],
      ['POST', `${G}/777/media`, { json: { id: 'c2' } }],
      ['GET', `${G}/c2`, () => ({ json: { status_code: ++polls < 3 ? 'IN_PROGRESS' : 'FINISHED' } })],
      ['GET', `${G}/m2`, { json: {} }],
    ]);
    expect((await publish(job(['instagram'], [VID])))[0].ok).toBe(true);
    expect(form(calls[0].body).get('media_type')).toBe('REELS');
    expect(polls).toBe(3);
  });
  it('several files become a carousel', async () => {
    let n = 0;
    const { publish, calls } = pub([
      ['POST', `${G}/777/media_publish`, { json: { id: 'm3' } }],
      ['POST', `${G}/777/media`, () => ({ json: { id: `c${++n}` } })],
      ['GET', `${G}/`, { json: { status_code: 'FINISHED' } }],
    ]);
    expect((await publish(job(['instagram'], [IMG, IMG])))[0].ok).toBe(true);
    const parent = form(calls.filter((c) => c.url.endsWith('/777/media'))[2].body);
    expect(parent.get('media_type')).toBe('CAROUSEL');
    expect(parent.get('children')).toBe('c1,c2');
  });
  it('fails if processing errors', async () => {
    const { publish } = pub([
      ['POST', `${G}/777/media`, { json: { id: 'c9' } }],
      ['GET', `${G}/c9`, { json: { status_code: 'ERROR' } }],
    ]);
    expect((await publish(job(['instagram'], [VID])))[0].error).toMatch(/processing/i);
  });
  it('gives up within the function time budget if processing drags on', async () => {
    let polls = 0;
    const { publish } = pub([
      ['POST', `${G}/777/media`, { json: { id: 'c5' } }],
      ['GET', `${G}/c5`, () => { polls++; return { json: { status_code: 'IN_PROGRESS' } }; }],
    ]);
    expect((await publish(job(['instagram'], [VID])))[0].error).toMatch(/still processing/i);
    expect(polls).toBeLessThanOrEqual(6);
  });
  it('rejects non-JPEG photos with a clear reason', async () => {
    const r = (await pub([]).publish(job(['instagram'], [{ url: 'https://cdn.example/a.png', type: 'image' }])))[0];
    expect(r.error).toMatch(/JPEG/);
  });
  it('rejects more than 10 files', async () => {
    expect((await pub([]).publish(job(['instagram'], Array(11).fill(IMG))))[0].error).toMatch(/10/);
  });
  it('needs media', async () => {
    expect((await pub([]).publish(job(['instagram'])))[0].error).toMatch(/photo or video/i);
  });
});

describe('direct publisher: TikTok', () => {
  it('pulls the video from its URL with an allowed privacy level', async () => {
    const { publish, calls } = pub([
      ['POST', 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/', { json: { data: { privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'] }, error: { code: 'ok' } } }],
      ['POST', 'https://open.tiktokapis.com/v2/post/publish/video/init/', { json: { data: { publish_id: 'pub1' }, error: { code: 'ok' } } }],
    ]);
    const [r] = await publish(job(['tiktok'], [VID]));
    expect(r).toMatchObject({ ok: true, externalId: 'pub1' });
    const body = JSON.parse(calls[1].body!);
    expect(body.source_info).toEqual({ source: 'PULL_FROM_URL', video_url: VID.url });
    expect(body.post_info).toMatchObject({ title: 'Hello world', privacy_level: 'PUBLIC_TO_EVERYONE' });
  });
  it('falls back to private when public is not allowed (unaudited app)', async () => {
    const { publish, calls } = pub([
      ['POST', 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/', { json: { data: { privacy_level_options: ['SELF_ONLY'] }, error: { code: 'ok' } } }],
      ['POST', 'https://open.tiktokapis.com/v2/post/publish/video/init/', { json: { data: { publish_id: 'p' }, error: { code: 'ok' } } }],
    ]);
    await publish(job(['tiktok'], [VID]));
    expect(JSON.parse(calls[1].body!).post_info.privacy_level).toBe('SELF_ONLY');
  });
  it('reports TikTok error codes', async () => {
    const { publish } = pub([
      ['POST', 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/', { json: { data: { privacy_level_options: ['SELF_ONLY'] }, error: { code: 'ok' } } }],
      ['POST', 'https://open.tiktokapis.com/v2/post/publish/video/init/', { json: { error: { code: 'url_ownership_unverified', message: 'verify domain' } } }],
    ]);
    expect((await publish(job(['tiktok'], [VID])))[0].error).toMatch(/url_ownership_unverified/);
  });
  it('needs a video', async () => {
    expect((await pub([]).publish(job(['tiktok'], [IMG])))[0].error).toMatch(/video/i);
  });
});

describe('direct publisher: YouTube', () => {
  it('resumable upload: metadata, then the bytes', async () => {
    const { publish, calls } = pub([
      ['GET', VID.url, { text: 'VIDEOBYTES', headers: { 'content-type': 'video/mp4' } }],
      ['POST', 'https://www.googleapis.com/upload/youtube/v3/videos', { headers: { location: 'https://upload.example/session1' } }],
      ['PUT', 'https://upload.example/session1', { json: { id: 'yt1' } }],
    ]);
    const [r] = await publish(job(['youtube'], [VID]));
    expect(r).toMatchObject({ ok: true, externalId: 'yt1', url: 'https://youtube.com/shorts/yt1' });
    const meta = JSON.parse(calls.find((c) => c.method === 'POST')!.body!);
    expect(meta.snippet).toMatchObject({ title: 'Launch day', description: 'Hello world' });
    expect(meta.status).toMatchObject({ privacyStatus: 'public', selfDeclaredMadeForKids: false });
    expect(calls.find((c) => c.method === 'PUT')!.headers.authorization).toBe('Bearer tok-youtube');
  });
});

describe('direct publisher: YouTube media source', () => {
  it('only downloads from the allowed storage prefix, without following redirects', async () => {
    const f = fakeFetch([
      ['GET', 'https://proj.supabase.co/storage/v1/object/public/media/', { text: 'B', headers: { 'content-type': 'video/mp4' } }],
      ['POST', 'https://www.googleapis.com/upload/youtube/v3/videos', { headers: { location: 'https://upload.example/s' } }],
      ['PUT', 'https://upload.example/s', { json: { id: 'y' } }],
    ]);
    const publish = directPublisher({ getToken: tokens, fetch: f.impl, sleep: async () => {}, allowedMediaPrefix: 'https://proj.supabase.co/storage/v1/object/public/media/' });
    const bad = await publish(job(['youtube'], [{ url: 'http://169.254.169.254/latest/meta-data', type: 'video' }]));
    expect(bad[0].error).toMatch(/storage/i);
    expect(f.calls).toHaveLength(0);
    const good = await publish(job(['youtube'], [{ url: 'https://proj.supabase.co/storage/v1/object/public/media/u1/v.mp4', type: 'video' }]));
    expect(good[0].ok).toBe(true);
    expect(f.calls[0].redirect).toBe('error');
  });
});

describe('direct publisher: general', () => {
  it('one platform failing does not block the others', async () => {
    const { publish } = pub([['POST', 'https://api.x.com/2/tweets', { status: 201, json: { data: { id: '1' } } }]]);
    const failingTokens = directPublisher({
      getToken: async (p) => { if (p === 'linkedin') throw new Error('Connect LinkedIn in Settings first.'); return tokens(p); },
      fetch: fakeFetch([['POST', 'https://api.x.com/2/tweets', { status: 201, json: { data: { id: '1' } } }]]).impl,
      sleep: async () => {},
    });
    const rs = await failingTokens(job(['x', 'linkedin']));
    expect(rs.map((r) => [r.platform, r.ok])).toEqual([['x', true], ['linkedin', false]]);
    expect(rs[1].error).toMatch(/Connect LinkedIn/);
    void publish;
  });
});
