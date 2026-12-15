import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { PLATFORM_IDS, POST_STATUSES, type Platform, type PostStatus } from '../../shared/types';
import { PLATFORMS } from '../../shared/platforms';
import type { Filters } from '../lib/calendar';
import { useApp } from '../lib/store';
import { PlatformIcon, STATUS_META, cx } from './ui';

function Dropdown<T extends string>({ label, options, selected, onChange }: {
  label: string;
  options: Array<{ value: T; label: string; icon?: ReactNode }>;
  selected: T[];
  onChange: (v: T[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const active = selected.length > 0;
  const summary = active
    ? selected.length === 1 ? options.find((o) => o.value === selected[0])?.label : `${selected.length} selected`
    : 'All';
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={cx('inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors',
          active ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg')}
      >
        <span className="text-faint">{label}:</span> <span className="max-w-28 truncate">{summary}</span>
        <ChevronDown className="size-3" />
      </button>
      {open && (
        <div className="absolute left-0 top-9 z-30 w-56 animate-fade-in rounded-lg border border-line-strong bg-surface-3 p-1 shadow-2xl shadow-black/50">
          {options.map((o) => {
            const on = selected.includes(o.value);
            return (
              <button key={o.value}
                onClick={() => onChange(on ? selected.filter((s) => s !== o.value) : [...selected, o.value])}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2">
                <span className={cx('flex size-4 items-center justify-center rounded border', on ? 'border-accent bg-accent' : 'border-line-strong')}>
                  {on && <Check className="size-3 text-white" />}
                </span>
                {o.icon}
                <span className="truncate">{o.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function FilterBar({ filters, setFilters }: { filters: Filters; setFilters: (f: Filters) => void }) {
  const { ventures } = useApp();
  const any = !!(filters.ventureIds?.length || filters.platforms?.length || filters.statuses?.length);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 md:px-6">
      <Dropdown<string>
        label="Venture"
        selected={filters.ventureIds ?? []}
        onChange={(ventureIds) => setFilters({ ...filters, ventureIds })}
        options={[
          ...ventures.filter((v) => !v.archived).map((v) => ({ value: v.id, label: v.name, icon: <span className="size-2.5 rounded-sm" style={{ background: v.color }} /> })),
          { value: 'none', label: 'No venture' },
        ]}
      />
      <Dropdown<Platform>
        label="Platform"
        selected={filters.platforms ?? []}
        onChange={(platforms) => setFilters({ ...filters, platforms })}
        options={PLATFORM_IDS.map((p) => ({ value: p, label: PLATFORMS[p].label, icon: <PlatformIcon platform={p} size="xs" /> }))}
      />
      <Dropdown<PostStatus>
        label="Status"
        selected={filters.statuses ?? []}
        onChange={(statuses) => setFilters({ ...filters, statuses })}
        options={POST_STATUSES.map((s) => ({ value: s, label: STATUS_META[s].label, icon: <span className="size-2 rounded-full" style={{ background: STATUS_META[s].color }} /> }))}
      />
      {any && (
        <button onClick={() => setFilters({})} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted hover:text-fg">
          <X className="size-3" /> Clear filters
        </button>
      )}
    </div>
  );
}
