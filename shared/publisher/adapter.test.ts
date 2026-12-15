import { describe, expect, it } from 'vitest';
import { createPublisher, mockPublisher, type PublishJob } from './adapter';

const job = (over: Partial<PublishJob> = {}): PublishJob => ({
  postId: 'post-1',
  title: 'Launch day',
  platforms: ['x', 'linkedin'],
  captions: { x: 'Short one', linkedin: 'Longer LinkedIn caption' },
  media: [],
  ...over,
});

/** A tiny fake fetch that records calls and returns queued responses. */
function fakeFetch(responses: Array<{ status: number; body?: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses.shift() ?? { status: 200, body: {} };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  };
  return { impl: impl as typeof fetch, calls };
}

describe('mockPublisher', () => {
  it('succeeds for every platform with a fake post URL', async () => {
    const results = await mockPublisher()(job());
    expect(results.map((r) => [r.platform, r.ok])).toEqual([['x', true], ['linkedin', true]]);
    expect(results[0].url).toMatch(/^https:\/\/mock\.social\/x\/post-1/);
  });

  it('fails a platform whose caption contains #fail, so you can test the retry queue', async () => {
    const results = await mockPublisher()(job({ captions: { x: 'oops #fail', linkedin: 'fine' } }));
    expect(results[0]).toMatchObject({ platform: 'x', ok: false, error: expect.stringContaining('#fail') });
    expect(results[1].ok).toBe(true);
  });
});

describe('webhook provider', () => {
  const env = { SOCIAL_PROVIDER: 'webhook', SOCIAL_API_URL: 'https://hook.example.com/abc', SOCIAL_API_KEY: 'k123' };

  it('POSTs the job as JSON with a bearer token', async () => {
    const f = fakeFetch([{ status: 200, body: { results: [] } }]);
    await createPublisher(env, f.impl)(job());
    expect(f.calls[0].url).toBe('https://hook.example.com/abc');
    expect(f.calls[0].init.method).toBe('POST');
    expect((f.calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer k123');
    const body = JSON.parse(String(f.calls[0].init.body));
    expect(body).toMatchObject({ postId: 'post-1', platforms: ['x', 'linkedin'], captions: { x: 'Short one' } });
  });

  it('maps per-platform results from the response', async () => {
    const f = fakeFetch([{ status: 200, body: { results: [
      { platform: 'x', ok: true, url: 'https://x.com/1' },
      { platform: 'linkedin', ok: false, error: 'Token expired' },
    ] } }]);
    const results = await createPublisher(env, f.impl)(job());
    expect(results).toEqual([
      expect.objectContaining({ platform: 'x', ok: true, url: 'https://x.com/1' }),
      expect.objectContaining({ platform: 'linkedin', ok: false, error: 'Token expired' }),
    ]);
  });

  it('treats a 2xx with no results (e.g. Make.com "Accepted") as success without URLs', async () => {
    const f = fakeFetch([{ status: 200 }]);
    const results = await createPublisher(env, f.impl)(job());
    expect(results.every((r) => r.ok && r.url === null)).toBe(true);
  });

  it('fails every platform with the HTTP status on a non-2xx', async () => {
    const f = fakeFetch([{ status: 502, body: { error: 'Bad gateway' } }]);
    const results = await createPublisher(env, f.impl)(job());
    expect(results.every((r) => !r.ok)).toBe(true);
    expect(results[0].error).toBe('Publishing service returned 502: Bad gateway');
  });

  it('explains what is missing when the URL is not set', () => {
    expect(() => createPublisher({ SOCIAL_PROVIDER: 'webhook' }, fetch)).toThrow('SOCIAL_API_URL is not set');
  });
});

describe('ayrshare provider', () => {
  const env = { SOCIAL_PROVIDER: 'ayrshare', SOCIAL_API_KEY: 'ayr' };

  it('sends one request per distinct caption and maps X to "twitter"', async () => {
    const f = fakeFetch([
      { status: 200, body: { status: 'success', postIds: [{ platform: 'twitter', status: 'success', id: '1', postUrl: 'https://twitter.com/1' }], errors: [] } },
      { status: 200, body: { status: 'success', postIds: [{ platform: 'linkedin', status: 'success', id: '2', postUrl: 'https://linkedin.com/2' }], errors: [] } },
    ]);
    const results = await createPublisher(env, f.impl)(job());
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0].url).toBe('https://api.ayrshare.com/api/post');
    expect(JSON.parse(String(f.calls[0].init.body))).toMatchObject({ post: 'Short one', platforms: ['twitter'] });
    expect(results).toEqual([
      expect.objectContaining({ platform: 'x', ok: true, url: 'https://twitter.com/1' }),
      expect.objectContaining({ platform: 'linkedin', ok: true, url: 'https://linkedin.com/2' }),
    ]);
  });

  it('batches platforms that share a caption into one request', async () => {
    const f = fakeFetch([{ status: 200, body: { status: 'success', postIds: [], errors: [] } }]);
    await createPublisher(env, f.impl)(job({ captions: { x: 'same', linkedin: 'same' } }));
    expect(f.calls).toHaveLength(1);
    expect(JSON.parse(String(f.calls[0].init.body)).platforms).toEqual(['twitter', 'linkedin']);
  });

  it('adds YouTube Shorts options and video media', async () => {
    const f = fakeFetch([{ status: 200, body: { status: 'success', postIds: [], errors: [] } }]);
    await createPublisher(env, f.impl)(job({
      platforms: ['youtube'], captions: { youtube: 'desc' },
      media: [{ url: 'https://cdn/v.mp4', type: 'video' }],
    }));
    expect(JSON.parse(String(f.calls[0].init.body))).toMatchObject({
      platforms: ['youtube'], mediaUrls: ['https://cdn/v.mp4'], isVideo: true,
      youTubeOptions: { title: 'Launch day', shorts: true },
    });
  });

  it('maps per-platform errors back to our platform ids', async () => {
    const f = fakeFetch([{ status: 400, body: { status: 'error', postIds: [], errors: [{ platform: 'twitter', message: 'Duplicate post' }] } }]);
    const results = await createPublisher(env, f.impl)(job({ platforms: ['x'], captions: { x: 'hi' } }));
    expect(results).toEqual([expect.objectContaining({ platform: 'x', ok: false, error: 'Duplicate post' })]);
  });
});

describe('createPublisher', () => {
  it('returns the mock publisher for SOCIAL_PROVIDER=mock', async () => {
    const results = await createPublisher({ SOCIAL_PROVIDER: 'mock' }, fetch)(job());
    expect(results[0].url).toMatch(/mock\.social/);
  });

  it('rejects an unknown provider by name', () => {
    expect(() => createPublisher({ SOCIAL_PROVIDER: 'myspace' }, fetch)).toThrow('Unknown SOCIAL_PROVIDER "myspace"');
  });
});
