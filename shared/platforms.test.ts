import { describe, expect, it } from 'vitest';
import { PLATFORMS, countChars, captionFor, validatePost } from './platforms';
import type { Post } from './types';

const basePost = (over: Partial<Post> = {}): Post => ({
  id: 'p1', venture_id: null, title: 'Launch', caption: 'Hello world', platform_captions: {},
  platforms: ['linkedin'], published_platforms: [], media: [], scheduled_at: '2030-01-01T00:00:00.000Z',
  timezone: 'UTC', status: 'scheduled', link_url: null, utm: null, attempt_count: 0, last_error: null,
  published_at: null, ...over,
});

describe('character limits', () => {
  it('uses each network\'s published caption limit', () => {
    expect(PLATFORMS.x.limit).toBe(280);
    expect(PLATFORMS.instagram.limit).toBe(2200);
    expect(PLATFORMS.linkedin.limit).toBe(3000);
    expect(PLATFORMS.facebook.limit).toBe(63206);
    expect(PLATFORMS.tiktok.limit).toBe(2200);
    expect(PLATFORMS.youtube.limit).toBe(5000);
  });

  it('counts emoji as one character, not two UTF-16 units', () => {
    expect(countChars('🚀🚀', 'instagram')).toBe(2);
  });

  it('counts every link as 23 characters on X', () => {
    expect(countChars('see https://example.com/a/very/long/path/that/goes/on', 'x')).toBe(4 + 23);
  });

  it('counts links literally on other networks', () => {
    expect(countChars('https://ex.co', 'linkedin')).toBe(13);
  });
});

describe('captionFor', () => {
  it('falls back to the master caption', () => {
    expect(captionFor(basePost(), 'linkedin')).toBe('Hello world');
  });

  it('uses the per-platform override when present', () => {
    expect(captionFor(basePost({ platform_captions: { x: 'Short' } }), 'x')).toBe('Short');
  });

  it('ignores a blank override', () => {
    expect(captionFor(basePost({ platform_captions: { x: '   ' } }), 'x')).toBe('Hello world');
  });

  it('appends the UTM-tagged link, with the platform as source when auto-source is on', () => {
    const post = basePost({ link_url: 'https://shop.example.com', utm: { medium: 'social', campaign: 'launch', autoSource: true } });
    expect(captionFor(post, 'x')).toBe(
      'Hello world\n\nhttps://shop.example.com/?utm_source=x&utm_medium=social&utm_campaign=launch',
    );
  });

  it('replaces a {link} placeholder instead of appending', () => {
    const post = basePost({ caption: 'Grab it: {link} today', link_url: 'https://ex.com' });
    expect(captionFor(post, 'linkedin')).toBe('Grab it: https://ex.com/ today');
  });
});

describe('validatePost', () => {
  it('accepts a valid post', () => {
    expect(validatePost(basePost())).toEqual([]);
  });

  it('flags a caption over the X limit, naming the platform and the overage', () => {
    const issues = validatePost(basePost({ platforms: ['x'], caption: 'a'.repeat(290) }));
    expect(issues).toContainEqual({ platform: 'x', message: 'X caption is 10 characters over the 280 limit.' });
  });

  it('requires media for Instagram, TikTok and YouTube Shorts', () => {
    const issues = validatePost(basePost({ platforms: ['instagram', 'tiktok', 'youtube'] }));
    expect(issues.map((i) => i.platform)).toEqual(['instagram', 'tiktok', 'youtube']);
    expect(issues[1].message).toBe('TikTok needs a video. Add one in Media.');
  });

  it('requires a video, not an image, for TikTok and YouTube Shorts', () => {
    const media = [{ path: 'a', url: 'https://x/a.jpg', type: 'image' as const, name: 'a.jpg', size: 1 }];
    const issues = validatePost(basePost({ platforms: ['tiktok'], media }));
    expect(issues).toEqual([{ platform: 'tiktok', message: 'TikTok needs a video. Add one in Media.' }]);
  });

  it('requires at least one platform for a scheduled post', () => {
    expect(validatePost(basePost({ platforms: [] }))).toEqual([{ message: 'Pick at least one platform.' }]);
  });

  it('requires a time for a scheduled post', () => {
    expect(validatePost(basePost({ scheduled_at: null }))).toEqual([{ message: 'Pick a date and time to schedule this post.' }]);
  });

  it('lets drafts skip platform and time checks', () => {
    expect(validatePost(basePost({ status: 'draft', platforms: [], scheduled_at: null }))).toEqual([]);
  });

  it('caps YouTube titles at 100 characters', () => {
    const media = [{ path: 'a', url: 'https://x/a.mp4', type: 'video' as const, name: 'a.mp4', size: 1 }];
    const issues = validatePost(basePost({ platforms: ['youtube'], media, title: 't'.repeat(101) }));
    expect(issues).toEqual([{ platform: 'youtube', message: 'YouTube Shorts title is 1 character over the 100 limit.' }]);
  });
});
