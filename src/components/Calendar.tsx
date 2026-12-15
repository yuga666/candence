import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext, DragOverlay, PointerSensor, TouchSensor, KeyboardSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, Lock, Plus } from 'lucide-react';
import type { Post, Venture } from '../../shared/types';
import { formatInZone, rescheduleToDay, rescheduleToSlot, todayKey, utcToZonedParts } from '../../shared/time';
import { filterPosts, groupByDay, monthGrid, shiftAnchor, weekDays, type CalendarMode, type Filters } from '../lib/calendar';
import { useApp } from '../lib/store';
import { Button, EmptyState, PlatformIcon, STATUS_META, Segmented, StatusBadge, cx } from './ui';
import { FilterBar } from './FilterBar';

export type ColorBy = 'status' | 'venture';
export type ComposerSeed = { post?: Post; localStart?: string };

const DRAGGABLE: Post['status'][] = ['draft', 'scheduled', 'failed'];
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function chipColor(post: Post, colorBy: ColorBy, ventures: Venture[]) {
  if (colorBy === 'venture') return ventures.find((v) => v.id === post.venture_id)?.color ?? 'var(--color-st-draft)';
  return STATUS_META[post.status].color;
}

export function CalendarView({ filters, setFilters, onOpen }: {
  filters: Filters; setFilters: (f: Filters) => void; onOpen: (seed: ComposerSeed) => void;
}) {
  const { posts, ventures, settings, reschedule, toast } = useApp();
  const tz = settings.timezone;
  const isSmall = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  const [mode, setMode] = useState<CalendarMode>(() => (localStorage.getItem('cadence:mode') as CalendarMode) || (isSmall ? 'list' : 'month'));
  const [colorBy, setColorBy] = useState<ColorBy>(() => (localStorage.getItem('cadence:colorBy') as ColorBy) || 'status');
  const [anchor, setAnchor] = useState(() => todayKey(tz));
  const [dragging, setDragging] = useState<Post | null>(null);

  useEffect(() => localStorage.setItem('cadence:mode', mode), [mode]);
  useEffect(() => localStorage.setItem('cadence:colorBy', colorBy), [colorBy]);

  const visible = useMemo(() => filterPosts(posts, filters), [posts, filters]);
  const byDay = useMemo(() => groupByDay(visible, tz), [visible, tz]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const onDragStart = (e: DragStartEvent) => setDragging(posts.find((p) => p.id === e.active.id) ?? null);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const post = posts.find((p) => p.id === e.active.id);
    const target = e.over?.id ? String(e.over.id) : null;
    if (!post || !target) return;
    const [kind, dateKey, hour] = target.split('|');
    const iso = kind === 'slot' ? rescheduleToSlot(post.scheduled_at, dateKey, Number(hour), tz) : rescheduleToDay(post.scheduled_at, dateKey, tz);
    if (new Date(iso).getTime() < Date.now() && post.status !== 'draft') {
      toast({ tone: 'error', message: 'That time has already passed. Drop the post on a future slot, or save it as a draft.' });
      return;
    }
    void reschedule(post.id, iso);
  };

  const title = mode === 'week'
    ? weekTitle(weekDays(anchor), tz)
    : formatInZone(`${anchor}T12:00:00Z`, 'UTC', { month: 'long', year: 'numeric' });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 md:px-6">
        <h1 className="mr-2 min-w-0 truncate text-base font-semibold md:text-lg">{mode === 'list' ? 'Upcoming' : title}</h1>
        {mode !== 'list' && (
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" aria-label="Previous" onClick={() => setAnchor(shiftAnchor(anchor, mode, -1))}><ChevronLeft className="size-4" /></Button>
            <Button variant="secondary" size="sm" onClick={() => setAnchor(todayKey(tz))}>Today</Button>
            <Button variant="ghost" size="sm" aria-label="Next" onClick={() => setAnchor(shiftAnchor(anchor, mode, 1))}><ChevronRight className="size-4" /></Button>
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Segmented<ColorBy> size="sm" value={colorBy} onChange={setColorBy} options={[{ value: 'status', label: 'Status', title: 'Color by status' }, { value: 'venture', label: 'Venture', title: 'Color by venture' }]} />
          <Segmented<CalendarMode> size="sm" value={mode} onChange={setMode} options={[
            { value: 'month', label: <><CalendarDays className="size-3.5" /><span className="hidden sm:inline">Month</span></>, title: 'Month view' },
            { value: 'week', label: <><CalendarRange className="size-3.5" /><span className="hidden sm:inline">Week</span></>, title: 'Week view' },
            { value: 'list', label: <><List className="size-3.5" /><span className="hidden sm:inline">List</span></>, title: 'List view' },
          ]} />
        </div>
      </header>
      <FilterBar filters={filters} setFilters={setFilters} />
      <Legend colorBy={colorBy} ventures={ventures} />

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <div className="min-h-0 flex-1 overflow-auto">
          {mode === 'month' && <MonthView anchor={anchor} byDay={byDay} tz={tz} colorBy={colorBy} onOpen={onOpen} />}
          {mode === 'week' && <WeekView anchor={anchor} posts={visible} tz={tz} colorBy={colorBy} onOpen={onOpen} />}
          {mode === 'list' && <ListView posts={visible} tz={tz} colorBy={colorBy} onOpen={onOpen} />}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging && <div className="w-48 rotate-1 opacity-90"><PostChip post={dragging} tz={tz} colorBy={colorBy} overlay /></div>}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function weekTitle(days: string[], tz: string) {
  const a = formatInZone(`${days[0]}T12:00:00Z`, 'UTC', { month: 'short', day: 'numeric' });
  const b = formatInZone(`${days[6]}T12:00:00Z`, 'UTC', { month: 'short', day: 'numeric', year: 'numeric' });
  void tz;
  return `${a} – ${b}`;
}

function Legend({ colorBy, ventures }: { colorBy: ColorBy; ventures: Venture[] }) {
  const items = colorBy === 'status'
    ? Object.values(STATUS_META).map((s) => ({ label: s.label, color: s.color }))
    : [...ventures.filter((v) => !v.archived).map((v) => ({ label: v.name, color: v.color })), { label: 'No venture', color: 'var(--color-st-draft)' }];
  return (
    <div className="flex gap-3 overflow-x-auto border-b border-line px-4 py-2 text-[11px] text-muted md:px-6">
      {items.map((i) => (
        <span key={i.label} className="flex shrink-0 items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: i.color }} />{i.label}</span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ chips

function PostChip({ post, tz, colorBy, overlay, onOpen, compact }: {
  post: Post; tz: string; colorBy: ColorBy; overlay?: boolean; onOpen?: (s: ComposerSeed) => void; compact?: boolean;
}) {
  const { ventures } = useApp();
  const canDrag = DRAGGABLE.includes(post.status) && !overlay;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: post.id, disabled: !canDrag });
  const color = chipColor(post, colorBy, ventures);
  const time = post.scheduled_at ? formatInZone(post.scheduled_at, tz, { hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <button
      ref={overlay ? undefined : setNodeRef}
      {...(overlay ? {} : attributes)}
      {...(overlay ? {} : listeners)}
      onClick={() => onOpen?.({ post })}
      title={`${post.title || post.caption || 'Untitled'} · ${STATUS_META[post.status].label}${canDrag ? '' : ' (locked)'}`}
      className={cx(
        'group flex w-full items-center gap-1.5 rounded-md border border-line bg-surface-2 py-1 pl-1.5 pr-1.5 text-left text-[11px] leading-tight transition-colors hover:border-line-strong hover:bg-surface-3',
        isDragging && 'opacity-30',
        overlay && 'shadow-2xl shadow-black/60 border-accent',
        canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
        post.status === 'published' && 'opacity-70',
      )}
      style={{ boxShadow: `inset 3px 0 0 ${color}` }}
    >
      <span className="ml-1 shrink-0 font-mono text-[10px] text-muted tabular-nums">{time}</span>
      <span className={cx('min-w-0 flex-1 truncate', post.status === 'failed' && 'text-st-failed')}>{post.title || post.caption || 'Untitled post'}</span>
      {!compact && (
        <span className="hidden shrink-0 -space-x-1 lg:flex">
          {post.platforms.slice(0, 3).map((p) => <PlatformIcon key={p} platform={p} size="xs" />)}
        </span>
      )}
      {!canDrag && !overlay && post.status !== 'draft' && <Lock className="size-2.5 shrink-0 text-faint" aria-hidden />}
    </button>
  );
}

// ------------------------------------------------------------------ month

function DayCell({ dateKey, inMonth, isToday, posts, tz, colorBy, onOpen }: {
  dateKey: string; inMonth: boolean; isToday: boolean; posts: Post[]; tz: string; colorBy: ColorBy; onOpen: (s: ComposerSeed) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `day|${dateKey}` });
  const day = Number(dateKey.slice(8));
  const shown = posts.slice(0, 4);
  return (
    <div
      ref={setNodeRef}
      className={cx(
        'group relative flex min-h-[112px] flex-col gap-1 border-b border-r border-line p-1.5 transition-colors',
        !inMonth && 'bg-bg/60',
        isOver && 'bg-accent/10 ring-1 ring-inset ring-accent',
      )}
    >
      <div className="flex items-center justify-between">
        <span className={cx('flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
          isToday ? 'bg-accent font-semibold text-white' : inMonth ? 'text-fg' : 'text-faint')}>{day}</span>
        <button
          onClick={() => onOpen({ localStart: `${dateKey}T09:00` })}
          className="rounded p-0.5 text-faint opacity-0 transition-opacity hover:bg-surface-3 hover:text-fg focus:opacity-100 group-hover:opacity-100"
          aria-label={`New post on ${dateKey}`}
        ><Plus className="size-3.5" /></button>
      </div>
      {shown.map((p) => <PostChip key={p.id} post={p} tz={tz} colorBy={colorBy} onOpen={onOpen} />)}
      {posts.length > shown.length && <span className="px-1 text-[10px] text-muted">+{posts.length - shown.length} more</span>}
    </div>
  );
}

function MonthView({ anchor, byDay, tz, colorBy, onOpen }: {
  anchor: string; byDay: Map<string, Post[]>; tz: string; colorBy: ColorBy; onOpen: (s: ComposerSeed) => void;
}) {
  const days = monthGrid(anchor);
  const today = todayKey(tz);
  const month = anchor.slice(0, 7);
  return (
    <div className="min-w-[720px]">
      <div className="sticky top-0 z-10 grid grid-cols-7 border-b border-line bg-bg/95 backdrop-blur">
        {WEEKDAY_LABELS.map((d) => <div key={d} className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 border-l border-line">
        {days.map((d) => (
          <DayCell key={d} dateKey={d} inMonth={d.startsWith(month)} isToday={d === today} posts={byDay.get(d) ?? []} tz={tz} colorBy={colorBy} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ week

function HourSlot({ dateKey, hour, children, onOpen }: { dateKey: string; hour: number; children: React.ReactNode; onOpen: (s: ComposerSeed) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: `slot|${dateKey}|${hour}` });
  return (
    <div
      ref={setNodeRef}
      onDoubleClick={() => onOpen({ localStart: `${dateKey}T${String(hour).padStart(2, '0')}:00` })}
      className={cx('flex min-h-12 flex-col gap-0.5 border-b border-r border-line p-0.5', isOver && 'bg-accent/10 ring-1 ring-inset ring-accent')}
    >
      {children}
    </div>
  );
}

function WeekView({ anchor, posts, tz, colorBy, onOpen }: {
  anchor: string; posts: Post[]; tz: string; colorBy: ColorBy; onOpen: (s: ComposerSeed) => void;
}) {
  const days = weekDays(anchor);
  const today = todayKey(tz);
  const scroller = useRef<HTMLDivElement>(null);
  const bySlot = useMemo(() => {
    const m = new Map<string, Post[]>();
    for (const p of posts) {
      if (!p.scheduled_at) continue;
      const z = utcToZonedParts(p.scheduled_at, tz);
      const k = `${z.dateKey}|${z.hour}`;
      m.set(k, [...(m.get(k) ?? []), p].sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!)));
    }
    return m;
  }, [posts, tz]);
  useEffect(() => { scroller.current?.scrollTo({ top: 8 * 48 }); }, []);

  return (
    <div ref={scroller} className="h-full overflow-auto">
      <div className="min-w-[760px]">
        <div className="sticky top-0 z-10 grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-line bg-bg/95 backdrop-blur">
          <div className="border-r border-line" />
          {days.map((d, i) => (
            <div key={d} className="border-r border-line px-2 py-2">
              <div className="text-[11px] font-medium uppercase tracking-wider text-faint">{WEEKDAY_LABELS[i]}</div>
              <div className={cx('text-sm font-semibold tabular-nums', d === today && 'text-accent')}>{Number(d.slice(8))}</div>
            </div>
          ))}
        </div>
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))]">
            <div className="border-b border-r border-line pr-2 pt-1 text-right font-mono text-[10px] text-faint">
              {formatInZone(`2000-01-01T${String(h).padStart(2, '0')}:00:00Z`, 'UTC', { hour: 'numeric' })}
            </div>
            {days.map((d) => (
              <HourSlot key={d} dateKey={d} hour={h} onOpen={onOpen}>
                {(bySlot.get(`${d}|${h}`) ?? []).map((p) => <PostChip key={p.id} post={p} tz={tz} colorBy={colorBy} onOpen={onOpen} compact />)}
              </HourSlot>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ list

function ListView({ posts, tz, colorBy, onOpen }: { posts: Post[]; tz: string; colorBy: ColorBy; onOpen: (s: ComposerSeed) => void }) {
  const { ventures } = useApp();
  const [showPast, setShowPast] = useState(false);
  const today = todayKey(tz);
  const byDay = groupByDay(posts, tz);
  const keys = [...byDay.keys()].filter((k) => showPast || k >= today);
  const undated = posts.filter((p) => !p.scheduled_at);
  const pastCount = [...byDay.keys()].filter((k) => k < today).reduce((n, k) => n + byDay.get(k)!.length, 0);

  if (!keys.length && !undated.length) {
    return (
      <EmptyState
        icon={<CalendarDays className="size-5" />}
        title="Nothing on the calendar"
        body={pastCount ? 'No upcoming posts match these filters.' : 'Schedule your first post and it will show up here.'}
        action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => onOpen({})}>New post</Button>}
      />
    );
  }

  const Row = ({ p }: { p: Post }) => {
    const v = ventures.find((x) => x.id === p.venture_id);
    return (
      <button onClick={() => onOpen({ post: p })} className="flex w-full items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 text-left transition-colors hover:border-line hover:bg-surface-2"
        style={{ boxShadow: `inset 3px 0 0 ${chipColor(p, colorBy, ventures)}` }}>
        <span className="w-16 shrink-0 font-mono text-xs text-muted tabular-nums">
          {p.scheduled_at ? formatInZone(p.scheduled_at, tz, { hour: 'numeric', minute: '2-digit' }) : '—'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{p.title || p.caption || 'Untitled post'}</span>
          <span className="block truncate text-xs text-muted">{v?.name ?? 'No venture'}{p.caption && p.title ? ` · ${p.caption}` : ''}</span>
        </span>
        <span className="hidden shrink-0 gap-1 sm:flex">{p.platforms.map((pl) => <PlatformIcon key={pl} platform={pl} size="sm" />)}</span>
        <StatusBadge status={p.status} />
      </button>
    );
  };

  return (
    <div className="mx-auto max-w-3xl px-2 py-4 md:px-6">
      {pastCount > 0 && (
        <div className="mb-3 px-3">
          <button className="text-xs text-muted hover:text-fg" onClick={() => setShowPast(!showPast)}>
            {showPast ? 'Hide past posts' : `Show ${pastCount} past post${pastCount === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
      {keys.map((k) => (
        <section key={k} className="mb-5">
          <h2 className={cx('sticky top-0 z-10 bg-bg/95 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider backdrop-blur', k === today ? 'text-accent' : 'text-faint')}>
            {k === today ? 'Today · ' : ''}{formatInZone(`${k}T12:00:00Z`, 'UTC', { weekday: 'long', month: 'short', day: 'numeric' })}
          </h2>
          {byDay.get(k)!.map((p) => <Row key={p.id} p={p} />)}
        </section>
      ))}
      {undated.length > 0 && (
        <section className="mb-5">
          <h2 className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-faint">No date yet</h2>
          {undated.map((p) => <Row key={p.id} p={p} />)}
        </section>
      )}
    </div>
  );
}
