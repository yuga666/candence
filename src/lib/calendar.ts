import type { Platform, Post, PostStatus } from '../../shared/types';
import { addDays, utcToZonedParts, weekdayOf } from '../../shared/time';

export type CalendarMode = 'month' | 'week' | 'list';

export interface Filters {
  ventureIds?: string[]; // 'none' = posts without a venture
  platforms?: Platform[];
  statuses?: PostStatus[];
}

function startOfWeek(dateKey: string, weekStart: number): string {
  return addDays(dateKey, -((weekdayOf(dateKey) - weekStart + 7) % 7));
}

/** 42 date keys (6 weeks) covering the anchor's month. */
export function monthGrid(anchor: string, weekStart = 1): string[] {
  const first = `${anchor.slice(0, 7)}-01`;
  const start = startOfWeek(first, weekStart);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function weekDays(anchor: string, weekStart = 1): string[] {
  const start = startOfWeek(anchor, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function shiftAnchor(anchor: string, mode: CalendarMode, dir: number): string {
  if (mode !== 'month') return addDays(anchor, 7 * dir);
  const [y, m, d] = anchor.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + dir, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function filterPosts(posts: Post[], f: Filters): Post[] {
  return posts.filter((post) => {
    if (f.ventureIds?.length && !f.ventureIds.includes(post.venture_id ?? 'none')) return false;
    if (f.platforms?.length && !post.platforms.some((pl) => f.platforms!.includes(pl))) return false;
    if (f.statuses?.length && !f.statuses.includes(post.status)) return false;
    return true;
  });
}

/** Scheduled posts keyed by local YYYY-MM-DD in `tz`, each day sorted by time. */
export function groupByDay(posts: Post[], tz: string): Map<string, Post[]> {
  const map = new Map<string, Post[]>();
  const sorted = posts.filter((p) => p.scheduled_at).sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!));
  for (const post of sorted) {
    const key = utcToZonedParts(post.scheduled_at!, tz).dateKey;
    map.set(key, [...(map.get(key) ?? []), post]);
  }
  return map;
}
