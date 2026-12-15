import { describe, expect, it } from 'vitest';
import { zonedLocalToUtc, utcToZonedParts, rescheduleToDay, rescheduleToSlot } from './time';

describe('zonedLocalToUtc', () => {
  it('converts a winter New York time (UTC-5) to UTC', () => {
    expect(zonedLocalToUtc('2026-01-15T09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
  });

  it('converts a summer New York time (UTC-4) to UTC', () => {
    expect(zonedLocalToUtc('2026-07-15T09:00', 'America/New_York')).toBe('2026-07-15T13:00:00.000Z');
  });

  it('handles half-hour offsets (Colombo, UTC+5:30) across a date boundary', () => {
    expect(zonedLocalToUtc('2026-12-16T03:00', 'Asia/Colombo')).toBe('2026-12-15T21:30:00.000Z');
  });

  it('moves a time inside the spring-forward gap to the first valid instant after it', () => {
    // 02:30 does not exist on 2026-03-08 in New York; 03:30 EDT does.
    expect(zonedLocalToUtc('2026-03-08T02:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
  });

  it('picks the earlier instant for an ambiguous fall-back time', () => {
    // 01:30 happens twice on 2026-11-01 in New York; take the first (EDT).
    expect(zonedLocalToUtc('2026-11-01T01:30', 'America/New_York')).toBe('2026-11-01T05:30:00.000Z');
  });

  it('treats UTC as identity', () => {
    expect(zonedLocalToUtc('2026-05-01T00:00', 'UTC')).toBe('2026-05-01T00:00:00.000Z');
  });

  it('rejects malformed input', () => {
    expect(() => zonedLocalToUtc('tomorrow 9am', 'UTC')).toThrow(/Invalid date/);
  });
});

describe('utcToZonedParts', () => {
  it('returns the wall-clock parts in the target zone', () => {
    const p = utcToZonedParts('2026-12-15T21:30:00.000Z', 'Asia/Colombo');
    expect(p.dateKey).toBe('2026-12-16');
    expect(p.hour).toBe(3);
    expect(p.minute).toBe(0);
    expect(p.localInput).toBe('2026-12-16T03:00');
  });

  it('round-trips with zonedLocalToUtc', () => {
    const iso = zonedLocalToUtc('2026-07-04T18:45', 'Europe/London');
    expect(utcToZonedParts(iso, 'Europe/London').localInput).toBe('2026-07-04T18:45');
  });
});

describe('rescheduling (drag and drop)', () => {
  it('moves a post to another day and keeps its local time of day', () => {
    const original = zonedLocalToUtc('2026-12-15T09:30', 'America/New_York');
    expect(rescheduleToDay(original, '2026-12-20', 'America/New_York')).toBe(
      zonedLocalToUtc('2026-12-20T09:30', 'America/New_York'),
    );
  });

  it('keeps local time across a DST change, not the UTC time', () => {
    const original = zonedLocalToUtc('2026-03-07T09:00', 'America/New_York'); // EST
    expect(rescheduleToDay(original, '2026-03-09', 'America/New_York')).toBe('2026-03-09T13:00:00.000Z'); // EDT
  });

  it('moves a post to an hour slot and keeps its minutes', () => {
    const original = zonedLocalToUtc('2026-12-15T09:45', 'UTC');
    expect(rescheduleToSlot(original, '2026-12-16', 14, 'UTC')).toBe('2026-12-16T14:45:00.000Z');
  });

  it('gives unscheduled posts a 9:00 default when dropped on a day', () => {
    expect(rescheduleToDay(null, '2026-12-16', 'UTC')).toBe('2026-12-16T09:00:00.000Z');
  });
});
