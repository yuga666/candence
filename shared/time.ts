// Timezone helpers built on Intl only (no extra deps), so the browser and the
// Netlify function agree exactly on how a local wall-clock time maps to UTC.

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const HOUR = 3_600_000;

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
  dateKey: string; // YYYY-MM-DD
  localInput: string; // YYYY-MM-DDTHH:mm, the format <input type="datetime-local"> uses
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const pad = (n: number) => String(n).padStart(2, '0');
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function wallClock(ms: number, tz: string) {
  const parts: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return {
    year: +parts.year,
    month: +parts.month,
    day: +parts.day,
    hour: +parts.hour,
    minute: +parts.minute,
    second: +parts.second,
    weekday: WEEKDAYS.indexOf(parts.weekday),
  };
}

/** Offset of `tz` from UTC at instant `ms`, in milliseconds. */
function offsetAt(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Convert a wall-clock time in `tz` ("2026-12-15T09:30") to a UTC ISO string.
 * Times skipped by a DST jump move forward to the first valid instant;
 * times that happen twice resolve to the earlier one.
 */
export function zonedLocalToUtc(local: string, tz: string): string {
  const m = LOCAL_RE.exec(local);
  if (!m) throw new Error(`Invalid date "${local}". Expected YYYY-MM-DDTHH:mm.`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);

  const offsets = [offsetAt(naive - 12 * HOUR, tz), offsetAt(naive + 12 * HOUR, tz)];
  const valid = offsets
    .map((o) => naive - o)
    .filter((t) => {
      const w = wallClock(t, tz);
      return w.year === y && w.month === mo && w.day === d && w.hour === h && w.minute === mi;
    });

  // Gap (spring forward): no candidate matches. Using the pre-transition offset
  // lands on the same distance past the jump, e.g. 02:30 -> 03:30.
  const ms = valid.length ? Math.min(...valid) : naive - offsets[0];
  return new Date(ms).toISOString();
}

export function utcToZonedParts(iso: string, tz: string): ZonedParts {
  const w = wallClock(new Date(iso).getTime(), tz);
  const dateKey = `${w.year}-${pad(w.month)}-${pad(w.day)}`;
  return {
    year: w.year,
    month: w.month,
    day: w.day,
    hour: w.hour,
    minute: w.minute,
    weekday: w.weekday,
    dateKey,
    localInput: `${dateKey}T${pad(w.hour)}:${pad(w.minute)}`,
  };
}

/** Drop onto a day cell: keep the post's local time of day (default 09:00). */
export function rescheduleToDay(iso: string | null, dateKey: string, tz: string): string {
  const p = iso ? utcToZonedParts(iso, tz) : null;
  const time = p ? `${pad(p.hour)}:${pad(p.minute)}` : '09:00';
  return zonedLocalToUtc(`${dateKey}T${time}`, tz);
}

/** Drop onto an hour slot: keep the post's minutes. */
export function rescheduleToSlot(iso: string | null, dateKey: string, hour: number, tz: string): string {
  const minute = iso ? utcToZonedParts(iso, tz).minute : 0;
  return zonedLocalToUtc(`${dateKey}T${pad(hour)}:${pad(minute)}`, tz);
}

/** Today's date key in `tz`. */
export function todayKey(tz: string, now: Date = new Date()): string {
  return utcToZonedParts(now.toISOString(), tz).dateKey;
}

/** Add days to a YYYY-MM-DD key (calendar math, timezone-free). */
export function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function weekdayOf(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function formatInZone(iso: string, tz: string, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, ...opts }).format(new Date(iso));
}

export function browserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
