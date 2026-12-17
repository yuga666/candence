import { describe, expect, it } from 'vitest';
import { selectPublisher } from './select';
import type { Publisher } from './adapter';

const direct: Publisher = async (job) => job.platforms.map((platform) => ({ platform, ok: true, url: 'direct', externalId: null, error: null }));
const job = { postId: 'p', title: '', platforms: ['x' as const], captions: { x: 'hi' }, media: [] };

describe('selectPublisher', () => {
  it('uses direct (official APIs, your own tokens) when SOCIAL_PROVIDER is unset', async () => {
    expect((await selectPublisher({ mock: false, env: {}, direct: () => direct })(job))[0].url).toBe('direct');
  });
  it('mock wins over everything', async () => {
    expect((await selectPublisher({ mock: true, env: {}, direct: () => direct })(job))[0].url).toMatch(/mock\.social/);
  });
  it('still supports the webhook provider', () => {
    expect(() => selectPublisher({ mock: false, env: { SOCIAL_PROVIDER: 'webhook' }, direct: () => direct })).toThrow(/SOCIAL_API_URL/);
  });
});
