import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Check, CircleAlert, Info, LoaderCircle, X } from 'lucide-react';
import type { Platform, PostStatus } from '../../shared/types';
import { PLATFORMS } from '../../shared/platforms';
import { useApp } from '../lib/store';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({
  variant = 'secondary', size = 'md', loading, icon, children, className, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-accent text-white hover:bg-accent-hover shadow-[0_0_0_1px_rgba(255,255,255,0.08)_inset]',
    secondary: 'bg-surface-2 text-fg border border-line hover:border-line-strong hover:bg-surface-3',
    ghost: 'text-muted hover:text-fg hover:bg-surface-2',
    danger: 'text-st-failed hover:bg-st-failed/10 border border-transparent hover:border-st-failed/30',
  };
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
        styles[variant], className,
      )}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export const STATUS_META: Record<PostStatus, { label: string; color: string }> = {
  draft: { label: 'Draft', color: 'var(--color-st-draft)' },
  scheduled: { label: 'Scheduled', color: 'var(--color-st-scheduled)' },
  publishing: { label: 'Publishing', color: 'var(--color-st-publishing)' },
  published: { label: 'Published', color: 'var(--color-st-published)' },
  failed: { label: 'Failed', color: 'var(--color-st-failed)' },
};

export function StatusBadge({ status }: { status: PostStatus }) {
  const m = STATUS_META[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ color: m.color, background: `color-mix(in srgb, ${m.color} 14%, transparent)` }}
    >
      <span className={cx('size-1.5 rounded-full', status === 'publishing' && 'animate-pulse')} style={{ background: m.color }} />
      {m.label}
    </span>
  );
}

const PLATFORM_GLYPH: Record<Platform, string> = { instagram: 'IG', facebook: 'FB', linkedin: 'in', x: 'X', tiktok: 'TT', youtube: 'YT' };

export function PlatformIcon({ platform, size = 'md', muted }: { platform: Platform; size?: 'xs' | 'sm' | 'md'; muted?: boolean }) {
  const meta = PLATFORMS[platform];
  const dims = { xs: 'size-4 text-[8px] rounded', sm: 'size-5 text-[9px] rounded-md', md: 'size-6 text-[10px] rounded-md' }[size];
  return (
    <span
      title={meta.label}
      aria-label={meta.label}
      className={cx('inline-flex shrink-0 items-center justify-center font-bold leading-none', dims, muted && 'opacity-40')}
      style={{ color: meta.color, background: `color-mix(in srgb, ${meta.color} 16%, transparent)` }}
    >
      {PLATFORM_GLYPH[platform]}
    </span>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex size-11 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted">{icon}</div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx('relative h-6 w-11 shrink-0 rounded-full border transition-colors', checked ? 'border-accent bg-accent' : 'border-line-strong bg-surface-3')}
    >
      <span className={cx('absolute left-0 top-0.5 size-[18px] rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-0.5')} />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = 'md' }: {
  value: T; options: Array<{ value: T; label: ReactNode; title?: string }>; onChange: (v: T) => void; size?: 'sm' | 'md';
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-surface p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          title={o.title}
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'inline-flex items-center gap-1.5 rounded-md font-medium transition-colors',
            size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-sm',
            value === o.value ? 'bg-surface-3 text-fg shadow-sm' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm animate-fade-in sm:items-center" onMouseDown={onClose}>
      <div role="dialog" aria-modal aria-label={title} className="card w-full max-w-md animate-rise rounded-b-none sm:rounded-xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Close"><X className="size-4" /></button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:pr-6" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto flex w-full max-w-sm animate-rise items-start gap-3 rounded-xl border border-line-strong bg-surface-3 px-4 py-3 text-sm shadow-2xl shadow-black/50">
          {t.tone === 'success' ? <Check className="mt-0.5 size-4 shrink-0 text-st-published" /> : t.tone === 'error' ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-st-failed" /> : <Info className="mt-0.5 size-4 shrink-0 text-st-scheduled" />}
          <p className="flex-1 leading-snug">{t.message}</p>
          {t.action && (
            <button className="font-medium text-accent hover:text-accent-hover" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>
          )}
          <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="text-faint hover:text-fg"><X className="size-4" /></button>
        </div>
      ))}
    </div>
  );
}
