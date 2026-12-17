// The auto-publisher loop, independent of Netlify and Supabase so it can be
// unit-tested and reused (the browser runs it in Local Demo mode, the
// retry-post function runs it for one post).

import type { Platform, Post, PostStatus, PublishLog } from '../types';
import { PLATFORMS, captionFor } from '../platforms';
import type { PlatformResult, Publisher, PublishJob } from './adapter';

export const STALE_AFTER_MS = 15 * 60_000;
export const DEFAULT_BATCH = 10;

export type NewLog = Omit<PublishLog, 'id' | 'created_at'>;
export type PostUpdate = Pick<Post, 'status' | 'published_platforms' | 'attempt_count' | 'last_error' | 'published_at'>;

export interface PublisherStore {
  /** Mark posts stuck in "publishing" since before `cutoffIso` as failed. Returns how many. */
  timeoutStale(cutoffIso: string): Promise<number>;
  /** Atomically move due posts from "scheduled" to "publishing" and return them. */
  claimDue(nowIso: string, limit: number): Promise<Post[]>;
  mockModeFor(ownerIds: string[]): Promise<Record<string, boolean>>;
  saveOutcome(postId: string, update: PostUpdate, logs: NewLog[]): Promise<void>;
}

export function buildJob(post: Post): PublishJob {
  const platforms = post.platforms.filter((p) => !post.published_platforms.includes(p));
  const captions: Partial<Record<Platform, string>> = {};
  for (const p of platforms) captions[p] = captionFor(post, p);
  return {
    postId: post.id,
    title: post.title,
    platforms,
    captions,
    media: post.media.map((m) => ({ url: m.url, type: m.type })),
  };
}

export function applyResults(
  post: Post,
  results: PlatformResult[],
  opts: { now: Date; mock: boolean },
): { update: PostUpdate; logs: NewLog[] } {
  const attempt = post.attempt_count + 1;
  const pending = post.platforms.filter((p) => !post.published_platforms.includes(p));
  const resolved = pending.map(
    (p) => results.find((r) => r.platform === p) ?? { platform: p, ok: false, url: null, externalId: null, error: 'No result came back for this platform.' },
  );

  const logs: NewLog[] = resolved.map((r) => ({
    owner_id: post.owner_id,
    post_id: post.id,
    platform: r.platform,
    status: r.ok ? 'success' : 'failed',
    post_url: r.url,
    error_message: r.ok ? null : r.error,
    mock: opts.mock,
    attempt,
  }));

  const published = [...post.published_platforms, ...resolved.filter((r) => r.ok).map((r) => r.platform)];
  const failures = resolved.filter((r) => !r.ok);
  const status: PostStatus = failures.length ? 'failed' : 'published';

  return {
    update: {
      status,
      published_platforms: post.platforms.filter((p) => published.includes(p)),
      attempt_count: attempt,
      last_error: failures.length ? failures.map((f) => `${PLATFORMS[f.platform].label}: ${f.error}`).join('; ') : null,
      published_at: status === 'published' ? opts.now.toISOString() : post.published_at,
    },
    logs,
  };
}

/** Publish one already-claimed post. Never throws. */
export async function publishOne(post: Post, publisher: () => Publisher, opts: { now: Date; mock: boolean }) {
  const job = buildJob(post);
  let results: PlatformResult[];
  try {
    results = await publisher()(job);
  } catch (e) {
    const error = (e as Error).message || 'Unknown error';
    results = job.platforms.map((platform) => ({ platform, ok: false, url: null, externalId: null, error }));
  }
  return applyResults(post, results, opts);
}

export interface RunSummary {
  timedOut: number;
  claimed: number;
  published: number;
  failed: number;
}

export async function runPublisher(opts: {
  store: PublisherStore;
  getPublisher: (mock: boolean, ownerId: string) => Publisher;
  now?: Date;
  batchSize?: number;
  forceMock?: boolean;
}): Promise<RunSummary> {
  const now = opts.now ?? new Date();
  const { store } = opts;

  const timedOut = await store.timeoutStale(new Date(now.getTime() - STALE_AFTER_MS).toISOString());
  const posts = await store.claimDue(now.toISOString(), opts.batchSize ?? DEFAULT_BATCH);
  const owners = [...new Set(posts.map((p) => p.owner_id ?? ''))];
  const mockByOwner = posts.length ? await store.mockModeFor(owners) : {};

  // Publish in parallel: Netlify gives scheduled functions 30 seconds in total.
  const outcomes = await Promise.all(
    posts.map(async (post) => {
      const mock = Boolean(opts.forceMock || mockByOwner[post.owner_id ?? '']);
      const { update, logs } = await publishOne(post, () => opts.getPublisher(mock, post.owner_id ?? ''), { now, mock });
      await store.saveOutcome(post.id, update, logs);
      return update.status;
    }),
  );

  return {
    timedOut,
    claimed: posts.length,
    published: outcomes.filter((s) => s === 'published').length,
    failed: outcomes.filter((s) => s === 'failed').length,
  };
}
