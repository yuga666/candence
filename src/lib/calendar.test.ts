import { describe, expect, it } from 'vitest';
import { monthGrid, weekDays, filterPosts, groupByDay, shiftAnchor } from './calendar';
import type { Post } from '../../shared/types';

const p = (over: Partial<Post>): Post => ({
  id: 'x', venture_id: null, title: '', caption: '', platform_captions: {}, platforms: ['x'], published_platforms: [],
  media: [], scheduled_at: null, timezone: 'UTC', status: 'draft', link_url: null, utm: null, attempt_count: 0,
  last_error: null, published_at: null, ...over,
});

describe('monthGrid', () => {
  it('returns 6 full weeks starting on Monday that cover the month', () => {
    const grid = monthGrid('2026-12-15');
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe('2026-11-30'); // Monday before Dec 1 (a Tuesday)
    expect(grid).toContain('2026-12-31');
  });

  it('can start weeks on Sunday', () => {
    expect(monthGrid('2026-12-15', 0)[0]).toBe('2026-11-29');
  });
});

describe('weekDays', () => {
  it('returns the 7 days of the week containing the anchor', () => {
    expect(weekDays('2026-12-17')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  });
});

describe('shiftAnchor', () => {
  it('moves by a month, clamping to the end of shorter months', () => {
    expect(shiftAnchor('2027-01-31', 'month', 1)).toBe('2027-02-28');
  });
  it('moves by a week', () => {
    expect(shiftAnchor('2026-12-29', 'week', 1)).toBe('2027-01-05');
  });
});

describe('filterPosts', () => {
  const posts = [
    p({ id: 'a', venture_id: 'v1', platforms: ['x', 'linkedin'], status: 'scheduled' }),
    p({ id: 'b', venture_id: 'v2', platforms: ['instagram'], status: 'failed' }),
    p({ id: 'c', venture_id: null, platforms: ['x'], status: 'draft' }),
  ];

  it('returns everything with empty filters', () => {
    expect(filterPosts(posts, {}).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('filters by venture, including "none" for unassigned posts', () => {
    expect(filterPosts(posts, { ventureIds: ['v1', 'none'] }).map((x) => x.id)).toEqual(['a', 'c']);
  });
  it('filters by any matching platform', () => {
    expect(filterPosts(posts, { platforms: ['linkedin', 'instagram'] }).map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('filters by status', () => {
    expect(filterPosts(posts, { statuses: ['failed'] }).map((x) => x.id)).toEqual(['b']);
  });
});

describe('groupByDay', () => {
  it('groups scheduled posts by their local day in the given zone, sorted by time', () => {
    const posts = [
      p({ id: 'late', scheduled_at: '2026-12-15T20:00:00.000Z' }), // Dec 16 01:30 in Colombo
      p({ id: 'early', scheduled_at: '2026-12-15T03:00:00.000Z' }),
      p({ id: 'unscheduled', scheduled_at: null }),
    ];
    const g = groupByDay(posts, 'Asia/Colombo');
    expect(g.get('2026-12-15')?.map((x) => x.id)).toEqual(['early']);
    expect(g.get('2026-12-16')?.map((x) => x.id)).toEqual(['late']);
    expect([...g.values()].flat()).toHaveLength(2);
  });
});
