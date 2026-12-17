import { describe, expect, it } from 'vitest';
import { buildJob, applyResults, runPublisher, STALE_AFTER_MS, type PublisherStore, type NewLog, type PostUpdate } from './runner';
import { mockPublisher, type Publisher } from './adapter';
import type { Post } from '../types';

const NOW = new Date('2026-12-15T12:00:00.000Z');

const post = (over: Partial<Post> = {}): Post => ({
  id: 'p1', owner_id: 'u1', venture_id: null, title: 'Launch', caption: 'Hello', platform_captions: { x: 'Hi X' },
  platforms: ['x', 'linkedin'], published_platforms: [], media: [], scheduled_at: '2026-12-15T11:55:00.000Z',
  timezone: 'UTC', status: 'scheduled', link_url: null, utm: null, attempt_count: 0, last_error: null,
  published_at: null, ...over,
});

/** In-memory store with the same contract as the Supabase one. */
class MemoryStore implements PublisherStore {
  logs: NewLog[] = [];
  constructor(public posts: Post[], public mock: Record<string, boolean> = {}) {}
  async timeoutStale(cutoffIso: string) {
    let n = 0;
    for (const p of this.posts) {
      if (p.status === 'publishing' && (p.updated_at ?? '') < cutoffIso) {
        p.status = 'failed';
        p.last_error = 'timeout';
        n++;
      }
    }
    return n;
  }
  async claimDue(nowIso: string, limit: number) {
    const due = this.posts.filter((p) => p.status === 'scheduled' && p.scheduled_at! <= nowIso).slice(0, limit);
    due.forEach((p) => { p.status = 'publishing'; p.updated_at = nowIso; });
    return due.map((p) => ({ ...p }));
  }
  async mockModeFor(ownerIds: string[]) {
    return Object.fromEntries(ownerIds.map((id) => [id, this.mock[id] ?? false]));
  }
  async saveOutcome(postId: string, update: PostUpdate, logs: NewLog[]) {
    Object.assign(this.posts.find((p) => p.id === postId)!, update);
    this.logs.push(...logs);
  }
}

describe('buildJob', () => {
  it('only includes platforms that have not published yet', () => {
    const job = buildJob(post({ published_platforms: ['x'] }));
    expect(job.platforms).toEqual(['linkedin']);
  });

  it('resolves the final caption per platform', () => {
    expect(buildJob(post()).captions).toEqual({ x: 'Hi X', linkedin: 'Hello' });
  });
});

describe('applyResults', () => {
  it('marks the post published when every platform succeeds', () => {
    const { update, logs } = applyResults(post(), [
      { platform: 'x', ok: true, url: 'https://x/1', externalId: '1', error: null },
      { platform: 'linkedin', ok: true, url: 'https://li/1', externalId: '2', error: null },
    ], { now: NOW, mock: false });
    expect(update).toMatchObject({ status: 'published', published_platforms: ['x', 'linkedin'], last_error: null, attempt_count: 1, published_at: NOW.toISOString() });
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ post_id: 'p1', platform: 'x', status: 'success', post_url: 'https://x/1', attempt: 1, mock: false });
  });

  it('marks the post failed on a partial failure but remembers what went out', () => {
    const { update } = applyResults(post(), [
      { platform: 'x', ok: true, url: 'https://x/1', externalId: '1', error: null },
      { platform: 'linkedin', ok: false, url: null, externalId: null, error: 'Token expired' },
    ], { now: NOW, mock: false });
    expect(update).toMatchObject({ status: 'failed', published_platforms: ['x'], last_error: 'LinkedIn: Token expired' });
  });

  it('fails platforms the provider never answered for', () => {
    const { update, logs } = applyResults(post(), [
      { platform: 'x', ok: true, url: null, externalId: null, error: null },
    ], { now: NOW, mock: false });
    expect(update.status).toBe('failed');
    expect(logs[1]).toMatchObject({ platform: 'linkedin', status: 'failed', error_message: 'No result came back for this platform.' });
  });
});

describe('runPublisher', () => {
  it('publishes due posts and leaves future ones alone', async () => {
    const store = new MemoryStore([post(), post({ id: 'future', scheduled_at: '2026-12-15T13:00:00.000Z' })]);
    const summary = await runPublisher({ store, now: NOW, getPublisher: () => mockPublisher() });
    expect(summary).toMatchObject({ claimed: 1, published: 1, failed: 0 });
    expect(store.posts[0].status).toBe('published');
    expect(store.posts[1].status).toBe('scheduled');
  });

  it('uses the mock publisher for owners with Mock Mode on', async () => {
    const store = new MemoryStore([post()], { u1: true });
    const used: boolean[] = [];
    await runPublisher({ store, now: NOW, getPublisher: (mock) => { used.push(mock); return mockPublisher(); } });
    expect(used).toEqual([true]);
    expect(store.logs.every((l) => l.mock)).toBe(true);
  });

  it('forces mock for everyone when forceMock is set', async () => {
    const store = new MemoryStore([post()], { u1: false });
    const used: boolean[] = [];
    await runPublisher({ store, now: NOW, forceMock: true, getPublisher: (mock) => { used.push(mock); return mockPublisher(); } });
    expect(used).toEqual([true]);
  });

  it("passes each post's owner to getPublisher so direct publishing uses that user's tokens", async () => {
    const store = new MemoryStore([post(), post({ id: 'p2', owner_id: 'u2' })]);
    const owners: string[] = [];
    await runPublisher({ store, now: NOW, getPublisher: (_mock, ownerId) => { owners.push(ownerId); return mockPublisher(); } });
    expect(owners.sort()).toEqual(['u1', 'u2']);
  });

  it('records a failure for every platform when the provider throws', async () => {
    const store = new MemoryStore([post()]);
    const boom: Publisher = async () => { throw new Error('socket hang up'); };
    const summary = await runPublisher({ store, now: NOW, getPublisher: () => boom });
    expect(summary.failed).toBe(1);
    expect(store.posts[0]).toMatchObject({ status: 'failed', last_error: 'X: socket hang up; LinkedIn: socket hang up' });
  });

  it('records a failure when the provider is misconfigured', async () => {
    const store = new MemoryStore([post()]);
    await runPublisher({ store, now: NOW, getPublisher: () => { throw new Error('SOCIAL_API_URL is not set.'); } });
    expect(store.posts[0].last_error).toContain('SOCIAL_API_URL is not set.');
  });

  it('times out posts stuck in publishing', async () => {
    const stuckAt = new Date(NOW.getTime() - STALE_AFTER_MS - 1000).toISOString();
    const store = new MemoryStore([post({ status: 'publishing', updated_at: stuckAt })]);
    const summary = await runPublisher({ store, now: NOW, getPublisher: () => mockPublisher() });
    expect(summary.timedOut).toBe(1);
  });
});
