// Local Demo mode: everything lives in this browser (localStorage) and a
// built-in publisher runs the real runner with the mock adapter every 15s.
// Lets you try the whole schedule -> publish -> retry loop with zero setup.

import type { MediaItem, Post, PublishLog, Settings, Venture } from '../../../shared/types';
import { browserTimezone } from '../../../shared/time';
import { publishOne, runPublisher, type NewLog, type PostUpdate, type PublisherStore } from '../../../shared/publisher/runner';
import { mockPublisher } from '../../../shared/publisher/adapter';
import { newId, type Repo, type Snapshot } from './types';

const KEY = 'cadence:demo:v1';
const TICK_MS = 15_000;
const MAX_INLINE_BYTES = 1_500_000; // bigger files are kept for this session only

function seed(): Snapshot {
  const tz = browserTimezone();
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  // Calendar-friendly times: N days from today at a given local hour.
  const day = (days: number, hour: number, minute = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };
  const v = (name: string, color: string, description: string): Venture => ({ id: newId(), name, color, description, archived: false });
  const launch = v('Product Launch', '#7C5CFF', 'Spring launch campaign');
  const tips = v('Weekly Tips', '#2BC48A', 'Evergreen how-to content, every Tuesday');
  const brandB = v('Brand B', '#F5A524', 'Side project socials');
  const base = (over: Partial<Post>): Post => ({
    id: newId(), venture_id: null, title: '', caption: '', platform_captions: {}, platforms: [], published_platforms: [],
    media: [], scheduled_at: null, timezone: tz, status: 'draft', link_url: null, utm: null, attempt_count: 0,
    last_error: null, published_at: null, created_at: at(-60 * 24 * 3), ...over,
  });
  const published = base({
    venture_id: tips.id, title: 'Tip #12: batch your content', caption: 'Batch a week of posts in one sitting. Your future self will thank you.',
    platforms: ['linkedin', 'x'], published_platforms: ['linkedin', 'x'], status: 'published', scheduled_at: day(-1, 10), published_at: day(-1, 10), attempt_count: 1,
  });
  const failed = base({
    venture_id: launch.id, title: 'Teaser #2', caption: 'Something big is coming next week. #fail',
    platform_captions: {}, platforms: ['x', 'facebook'], published_platforms: ['facebook'], status: 'failed', scheduled_at: at(-5),
    attempt_count: 1, last_error: 'X: Mock failure: the caption contains #fail. Remove it and retry.',
  });
  const posts: Post[] = [
    published,
    failed,
    base({ venture_id: launch.id, title: 'Launch countdown', caption: 'Two minutes to go. This one will auto-publish in Mock Mode while you watch.', platforms: ['linkedin', 'x'], status: 'scheduled', scheduled_at: at(2), link_url: 'example.com/launch', utm: { medium: 'social', campaign: 'spring-launch', autoSource: true } }),
    base({ venture_id: launch.id, title: 'Launch day', caption: "It's here. Meet the new release.", platforms: ['linkedin', 'x', 'facebook'], status: 'scheduled', scheduled_at: day(2, 9) }),
    base({ venture_id: tips.id, title: 'Tip #13: repurpose threads', caption: 'Turn one long post into five short ones.', platforms: ['linkedin'], status: 'scheduled', scheduled_at: day(4, 12, 30) }),
    base({ venture_id: brandB.id, title: 'Behind the scenes', caption: 'A peek at the studio this week.', platforms: ['facebook'], status: 'scheduled', scheduled_at: day(6, 17) }),
    base({ venture_id: tips.id, title: 'Idea: customer story', caption: '', platforms: ['linkedin'], status: 'draft', scheduled_at: day(9, 9) }),
  ];
  const log = (post: Post, platform: PublishLog['platform'], ok: boolean, minutes: number): PublishLog => ({
    id: newId(), post_id: post.id, platform, status: ok ? 'success' : 'failed', mock: true, attempt: 1, created_at: at(minutes),
    post_url: ok ? `https://mock.social/${platform}/${post.id.slice(0, 8)}` : null,
    error_message: ok ? null : 'Mock failure: the caption contains #fail. Remove it and retry.',
  });
  return {
    ventures: [launch, tips, brandB],
    posts,
    logs: [log(failed, 'x', false, -5), log(failed, 'facebook', true, -5), log(published, 'x', true, -60 * 24), log(published, 'linkedin', true, -60 * 24)],
    settings: { mock_mode: true, timezone: tz },
  };
}

export function localRepo(): Repo {
  let state: Snapshot = (() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw) as Snapshot;
    } catch { /* corrupted: reseed */ }
    return seed();
  })();
  const listeners = new Set<() => void>();
  const persist = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      console.warn('Local demo storage is full. Remove some media or reset the demo in Settings.');
    }
  };
  const notify = () => listeners.forEach((l) => l());
  persist();

  const store: PublisherStore = {
    async timeoutStale(cutoffIso) {
      let n = 0;
      state.posts.forEach((p) => {
        if (p.status === 'publishing' && (p.updated_at ?? '') < cutoffIso) { p.status = 'failed'; p.last_error = 'Publishing timed out.'; n++; }
      });
      return n;
    },
    async claimDue(nowIso, limit) {
      const due = state.posts.filter((p) => p.status === 'scheduled' && p.scheduled_at && p.scheduled_at <= nowIso).slice(0, limit);
      due.forEach((p) => { p.status = 'publishing'; p.updated_at = nowIso; });
      return due.map((p) => ({ ...p }));
    },
    async mockModeFor(ids) {
      return Object.fromEntries(ids.map((id) => [id, true]));
    },
    async saveOutcome(postId: string, update: PostUpdate, logs: NewLog[]) {
      const at = new Date().toISOString();
      state.posts = state.posts.map((p) => (p.id === postId ? { ...p, ...update, updated_at: at } : p));
      state.logs = [...logs.map((l) => ({ ...l, id: newId(), created_at: at })), ...state.logs].slice(0, 300);
    },
  };

  const tick = async () => {
    const summary = await runPublisher({ store, getPublisher: () => mockPublisher(), forceMock: true });
    if (summary.claimed || summary.timedOut) { persist(); notify(); }
  };

  return {
    kind: 'local',
    async load() {
      return structuredClone(state);
    },
    async saveVenture(v) {
      state.ventures = state.ventures.some((x) => x.id === v.id) ? state.ventures.map((x) => (x.id === v.id ? v : x)) : [...state.ventures, v];
      persist();
      return v;
    },
    async deleteVenture(id) {
      state.ventures = state.ventures.filter((v) => v.id !== id);
      state.posts = state.posts.map((p) => (p.venture_id === id ? { ...p, venture_id: null } : p));
      persist();
    },
    async savePost(p) {
      const saved = { ...p, updated_at: new Date().toISOString() };
      state.posts = state.posts.some((x) => x.id === p.id) ? state.posts.map((x) => (x.id === p.id ? saved : x)) : [...state.posts, saved];
      persist();
      return saved;
    },
    async deletePost(id) {
      state.posts = state.posts.filter((p) => p.id !== id);
      state.logs = state.logs.filter((l) => l.post_id !== id);
      persist();
    },
    async uploadMedia(file) {
      const type: MediaItem['type'] = file.type.startsWith('video/') ? 'video' : 'image';
      const url = file.size <= MAX_INLINE_BYTES
        ? await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(new Error("Couldn't read that file."));
            r.readAsDataURL(file);
          })
        : URL.createObjectURL(file);
      return { path: `local/${newId()}`, url, type, name: file.name, size: file.size };
    },
    async removeMedia() {},
    async saveSettings(s: Settings) {
      state.settings = { ...s, mock_mode: true }; // no server to publish for real
      persist();
      return state.settings;
    },
    async retryPost(id) {
      const post = state.posts.find((p) => p.id === id);
      if (!post || post.status !== 'failed') throw new Error("This post isn't in the failed state any more.");
      const { update, logs } = await publishOne(post, () => mockPublisher(), { now: new Date(), mock: true });
      await store.saveOutcome(id, update, logs);
      persist();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      const timer = setInterval(tick, TICK_MS);
      void tick();
      return () => { listeners.delete(onChange); clearInterval(timer); };
    },
  };
}

export function resetLocalDemo() {
  localStorage.removeItem(KEY);
}
