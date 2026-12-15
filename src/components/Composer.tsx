import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, Copy, ExternalLink, Link2, RotateCw, Trash2, X } from 'lucide-react';
import { PLATFORM_IDS, type Platform, type Post, type Venture } from '../../shared/types';
import { PLATFORMS, captionFor, countChars, trackedLink, validatePost } from '../../shared/platforms';
import { browserTimezone, formatInZone, utcToZonedParts, zonedLocalToUtc } from '../../shared/time';
import { newId } from '../lib/repo/types';
import { useApp } from '../lib/store';
import type { ComposerSeed } from './Calendar';
import { MediaUploader } from './MediaUploader';
import { Button, Modal, PlatformIcon, StatusBadge, Toggle, cx } from './ui';

const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function blankPost(tz: string, localStart?: string, ventureId?: string | null): Post {
  return {
    id: newId(), venture_id: ventureId ?? null, title: '', caption: '', platform_captions: {}, platforms: [],
    published_platforms: [], media: [], scheduled_at: localStart ? zonedLocalToUtc(localStart, tz) : null, timezone: tz,
    status: 'draft', link_url: null, utm: { medium: 'social', autoSource: true }, attempt_count: 0, last_error: null, published_at: null,
  };
}

function timezones(current?: string): string[] {
  let all: string[] = [];
  try { all = (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { /* old browser */ }
  return [...new Set([current, browserTimezone(), 'UTC', ...all].filter(Boolean) as string[])].sort();
}

function Counter({ post, platform }: { post: Post; platform: Platform }) {
  const n = countChars(captionFor(post, platform), platform);
  const limit = PLATFORMS[platform].limit;
  const tone = n > limit ? 'text-st-failed' : n > limit * 0.9 ? 'text-st-publishing' : 'text-muted';
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-md bg-surface-2 py-0.5 pl-0.5 pr-1.5 font-mono text-[11px] tabular-nums', tone)}
      title={`${PLATFORMS[platform].label}: ${n} of ${limit} characters${platform === 'x' ? ' (links count as 23)' : ''}`}>
      <PlatformIcon platform={platform} size="xs" />{n.toLocaleString()}/{limit.toLocaleString()}
    </span>
  );
}

export function Composer({ seed, onClose }: { seed: ComposerSeed; onClose: () => void }) {
  const { ventures, logs, settings, savePost, deletePost, retryPost, retrying, saveVenture, toast } = useApp();
  const initial = useMemo(() => seed.post ? structuredClone(seed.post) : blankPost(settings.timezone, seed.localStart), [seed, settings.timezone]);
  const [post, setPost] = useState<Post>(initial);
  const [customize, setCustomize] = useState(Object.values(initial.platform_captions).some((c) => c?.trim()));
  const [tab, setTab] = useState<'all' | Platform>('all');
  const [busy, setBusy] = useState<'draft' | 'schedule' | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null);
  const [newVenture, setNewVenture] = useState<string | null>(null);

  const [isNew, setIsNew] = useState(!seed.post);
  const locked = post.status === 'published' || post.status === 'publishing';
  const dirty = JSON.stringify(post) !== JSON.stringify(initial);
  const tz = post.timezone;
  const set = (patch: Partial<Post>) => setPost((p) => ({ ...p, ...patch }));
  const venture = ventures.find((v) => v.id === post.venture_id);
  const postLogs = logs.filter((l) => l.post_id === post.id);

  const scheduleIssues = validatePost({ ...post, status: 'scheduled' });
  const inPast = post.scheduled_at ? new Date(post.scheduled_at).getTime() < Date.now() - 60_000 : false;

  const close = () => (dirty && !locked ? setConfirm('discard') : onClose());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirm) close();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !locked) void save('scheduled');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function togglePlatform(p: Platform) {
    const platforms = post.platforms.includes(p) ? post.platforms.filter((x) => x !== p) : PLATFORM_IDS.filter((x) => x === p || post.platforms.includes(x));
    set({ platforms });
    if (tab === p && !platforms.includes(p)) setTab('all');
  }

  async function save(status: 'draft' | 'scheduled') {
    if (status === 'scheduled') {
      if (scheduleIssues.length) { setShowIssues(true); return; }
      if (inPast) { setShowIssues(true); return; }
    }
    setBusy(status === 'draft' ? 'draft' : 'schedule');
    try {
      const platform_captions = customize ? post.platform_captions : {};
      const utm = post.link_url ? { ...post.utm, campaign: post.utm?.campaign || (venture ? slug(venture.name) : undefined) } : post.utm;
      await savePost({ ...post, status, platform_captions, utm, last_error: status === 'scheduled' ? null : post.last_error });
      const when = post.scheduled_at ? formatInZone(post.scheduled_at, settings.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      toast({ tone: 'success', message: status === 'scheduled' ? `Scheduled for ${when}${settings.mock_mode ? ' (Mock Mode)' : ''}` : 'Draft saved' });
      onClose();
    } catch { /* toast already shown */ } finally { setBusy(null); }
  }

  async function addVenture() {
    const name = newVenture?.trim();
    if (!name) return;
    const palette = ['#7C5CFF', '#2BC48A', '#F5A524', '#4C8DFF', '#F2555A', '#E879F9', '#22D3EE'];
    const v: Venture = { id: newId(), name, color: palette[ventures.length % palette.length], description: null, archived: false };
    await saveVenture(v);
    set({ venture_id: v.id });
    setNewVenture(null);
  }

  const localValue = post.scheduled_at ? utcToZonedParts(post.scheduled_at, tz).localInput : '';
  const previewLink = post.link_url ? trackedLink(post, post.platforms[0] ?? 'linkedin') : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-[2px] animate-fade-in" onMouseDown={close}>
      <aside
        role="dialog" aria-modal aria-label={isNew ? 'New post' : 'Edit post'}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-full w-full animate-slide-in flex-col border-l border-line bg-surface shadow-2xl shadow-black md:max-w-[600px]"
      >
        <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold">{isNew ? 'New post' : locked ? 'Post details' : 'Edit post'}</h2>
          {!isNew && <StatusBadge status={post.status} />}
          <button onClick={close} className="ml-auto rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Close"><X className="size-4" /></button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {post.status === 'failed' && post.last_error && (
            <div className="flex gap-3 rounded-lg border border-st-failed/30 bg-st-failed/10 p-3 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-st-failed" />
              <div className="flex-1">
                <p className="font-medium">This post didn't fully publish</p>
                <p className="mt-0.5 text-muted">{post.last_error}</p>
                {post.published_platforms.length > 0 && <p className="mt-1 text-xs text-faint">Already live on {post.published_platforms.map((p) => PLATFORMS[p].label).join(', ')}. Retrying skips those.</p>}
              </div>
              <Button size="sm" variant="secondary" loading={retrying.has(post.id)} icon={<RotateCw className="size-3.5" />} onClick={() => void retryPost(post.id).then(onClose)} disabled={dirty}>Retry now</Button>
            </div>
          )}
          {locked && (
            <div className="rounded-lg border border-line bg-surface-2 p-3 text-sm text-muted">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex-1">{post.status === 'publishing' ? 'Publishing now. You can edit again if it fails.' : 'Published posts are locked. Duplicate it to post again.'}</span>
                {post.status === 'published' && (
                  <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => {
                    setIsNew(true);
                    setPost({ ...post, id: newId(), status: 'draft', published_platforms: [], scheduled_at: null, attempt_count: 0, last_error: null, published_at: null, title: post.title ? `${post.title} (copy)` : '' });
                  }}>Duplicate as draft</Button>
                )}
              </div>
              {postLogs.filter((l) => l.post_url).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {postLogs.filter((l) => l.post_url).map((l) => (
                    <a key={l.id} href={l.post_url!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-fg hover:border-line-strong">
                      <PlatformIcon platform={l.platform} size="xs" /> View on {PLATFORMS[l.platform].label} <ExternalLink className="size-3" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          <fieldset disabled={locked} className="space-y-6">
            {/* Platforms */}
            <section>
              <span className="label">Platforms</span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {PLATFORM_IDS.map((p) => {
                  const on = post.platforms.includes(p);
                  return (
                    <label key={p} className={cx('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-sm transition-colors',
                      on ? 'border-accent/60 bg-accent/10' : 'border-line hover:border-line-strong')}>
                      <input type="checkbox" className="sr-only" checked={on} onChange={() => togglePlatform(p)} />
                      <PlatformIcon platform={p} size="sm" muted={!on} />
                      <span className={on ? 'text-fg' : 'text-muted'}>{PLATFORMS[p].label}</span>
                      {post.published_platforms.includes(p) && <span className="ml-auto text-[10px] text-st-published">Live</span>}
                    </label>
                  );
                })}
              </div>
            </section>

            {/* Title */}
            <section>
              <label className="label" htmlFor="title">Title <span className="font-normal text-faint">· for your calendar and YouTube</span></label>
              <input id="title" className="field" value={post.title} maxLength={140} placeholder="e.g. Launch teaser #1" onChange={(e) => set({ title: e.target.value })} />
            </section>

            {/* Caption */}
            <section>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="label mb-0">Caption</span>
                <label className="flex items-center gap-2 text-xs text-muted">
                  Customize per platform
                  <Toggle label="Customize per platform" checked={customize} onChange={(v) => { setCustomize(v); if (!v) setTab('all'); }} />
                </label>
              </div>
              {customize && post.platforms.length > 0 && (
                <div className="mb-2 flex gap-1 overflow-x-auto">
                  {(['all', ...post.platforms] as const).map((t) => (
                    <button key={t} onClick={() => setTab(t)} type="button"
                      className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs', tab === t ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg')}>
                      {t === 'all' ? 'All platforms' : <><PlatformIcon platform={t} size="xs" />{PLATFORMS[t].label}{post.platform_captions[t]?.trim() ? ' •' : ''}</>}
                    </button>
                  ))}
                </div>
              )}
              {tab === 'all' ? (
                <textarea className="field min-h-36 resize-y leading-relaxed" value={post.caption} placeholder="Write once. Customize per platform if you need to."
                  onChange={(e) => set({ caption: e.target.value })} />
              ) : (
                <>
                  <textarea className="field min-h-36 resize-y leading-relaxed" value={post.platform_captions[tab] ?? ''} placeholder={post.caption || `Caption for ${PLATFORMS[tab].label}`}
                    onChange={(e) => set({ platform_captions: { ...post.platform_captions, [tab]: e.target.value } })} />
                  {post.platform_captions[tab]?.trim() && (
                    <button type="button" className="mt-1 text-xs text-muted hover:text-fg" onClick={() => set({ platform_captions: { ...post.platform_captions, [tab]: '' } })}>
                      Use the main caption instead
                    </button>
                  )}
                </>
              )}
              {post.platforms.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(tab === 'all' ? post.platforms : [tab]).map((p) => <Counter key={p} post={customize ? post : { ...post, platform_captions: {} }} platform={p} />)}
                </div>
              )}
              <p className="mt-1.5 text-[11px] text-faint">Counts include your tracked link. Put <code className="text-muted">{'{link}'}</code> in the caption to place it yourself.</p>
            </section>

            {/* Media */}
            <section>
              <span className="label">Media</span>
              <MediaUploader media={post.media} disabled={locked} onChange={(media) => set({ media })} />
            </section>

            {/* Schedule */}
            <section className="grid gap-3 sm:grid-cols-[1fr_200px]">
              <div>
                <label className="label" htmlFor="when">Publish at</label>
                <input id="when" type="datetime-local" className="field" value={localValue}
                  onChange={(e) => set({ scheduled_at: e.target.value ? zonedLocalToUtc(e.target.value, tz) : null })} />
              </div>
              <div>
                <label className="label" htmlFor="tz">Time zone</label>
                <select id="tz" className="field" value={tz}
                  onChange={(e) => set({ timezone: e.target.value, scheduled_at: localValue ? zonedLocalToUtc(localValue, e.target.value) : null })}>
                  {timezones(tz).map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
              {post.scheduled_at && (
                <p className="text-[11px] text-faint sm:col-span-2">
                  Saved as {formatInZone(post.scheduled_at, 'UTC', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} UTC.
                  {' '}Publishes within 5 minutes of this time.
                </p>
              )}
            </section>

            {/* Venture */}
            <section>
              <label className="label" htmlFor="venture">Venture or campaign</label>
              {newVenture === null ? (
                <select id="venture" className="field" value={post.venture_id ?? ''}
                  onChange={(e) => (e.target.value === '__new' ? setNewVenture('') : set({ venture_id: e.target.value || null }))}>
                  <option value="">No venture</option>
                  {ventures.filter((v) => !v.archived || v.id === post.venture_id).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  <option value="__new">+ New venture…</option>
                </select>
              ) : (
                <div className="flex gap-2">
                  <input autoFocus className="field" placeholder="e.g. Brand A" value={newVenture} onChange={(e) => setNewVenture(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addVenture(); } }} />
                  <Button type="button" variant="primary" onClick={() => void addVenture()} disabled={!newVenture.trim()}>Add</Button>
                  <Button type="button" variant="ghost" onClick={() => setNewVenture(null)}>Cancel</Button>
                </div>
              )}
            </section>

            {/* Link + UTM */}
            <section className="rounded-xl border border-line p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-medium"><Link2 className="size-4 text-muted" /> Link & UTM tracking</div>
              <input className="field" placeholder="https://yoursite.com/page" value={post.link_url ?? ''} onChange={(e) => set({ link_url: e.target.value || null })} />
              {post.link_url && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2 flex items-center justify-between gap-3">
                    <span className="text-xs text-muted">Use the platform as utm_source</span>
                    <Toggle label="Use the platform as utm_source" checked={!!post.utm?.autoSource} onChange={(v) => set({ utm: { ...post.utm, autoSource: v } })} />
                  </div>
                  {!post.utm?.autoSource && (
                    <div><label className="label">Source</label><input className="field" placeholder="newsletter" value={post.utm?.source ?? ''} onChange={(e) => set({ utm: { ...post.utm, source: e.target.value } })} /></div>
                  )}
                  <div><label className="label">Medium</label><input className="field" placeholder="social" value={post.utm?.medium ?? ''} onChange={(e) => set({ utm: { ...post.utm, medium: e.target.value } })} /></div>
                  <div><label className="label">Campaign</label><input className="field" placeholder={venture ? slug(venture.name) : 'spring-launch'} value={post.utm?.campaign ?? ''} onChange={(e) => set({ utm: { ...post.utm, campaign: e.target.value } })} /></div>
                  <div><label className="label">Content <span className="font-normal text-faint">· optional</span></label><input className="field" placeholder="teaser-1" value={post.utm?.content ?? ''} onChange={(e) => set({ utm: { ...post.utm, content: e.target.value } })} /></div>
                  <div className="sm:col-span-2">
                    <span className="label">Preview{post.platforms[0] ? ` for ${PLATFORMS[post.platforms[0]].label}` : ''}</span>
                    {previewLink
                      ? <code className="block break-all rounded-lg bg-bg px-3 py-2 font-mono text-[11px] text-muted">{previewLink}</code>
                      : <p className="text-xs text-st-failed">That doesn't look like a link. Check for typos.</p>}
                  </div>
                </div>
              )}
            </section>
          </fieldset>
        </div>

        {!locked && (
          <footer className="border-t border-line bg-surface px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {showIssues && (scheduleIssues.length > 0 || inPast) && (
              <ul className="mb-3 space-y-1 rounded-lg border border-st-failed/30 bg-st-failed/10 p-3 text-xs">
                {inPast && <li className="flex gap-2"><CircleAlert className="size-3.5 shrink-0 text-st-failed" />That time has already passed. Pick a time in the future.</li>}
                {scheduleIssues.map((i, n) => <li key={n} className="flex gap-2"><CircleAlert className="size-3.5 shrink-0 text-st-failed" />{i.message}</li>)}
              </ul>
            )}
            <div className="flex items-center gap-2">
              {!isNew && <Button variant="danger" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirm('delete')}>Delete</Button>}
              <span className="ml-auto hidden text-[11px] text-faint sm:inline">⌘↵ to schedule</span>
              <span className="ml-auto sm:hidden" />
              <Button variant="secondary" loading={busy === 'draft'} onClick={() => void save('draft')}>Save draft</Button>
              <Button variant="primary" loading={busy === 'schedule'} onClick={() => void save('scheduled')}>
                {post.status === 'failed' ? 'Reschedule' : post.status === 'scheduled' && !isNew ? 'Update' : 'Schedule'}
              </Button>
            </div>
          </footer>
        )}
      </aside>

      <Modal open={confirm === 'discard'} onClose={() => setConfirm(null)} title="Discard changes?"
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Keep editing</Button><Button variant="primary" onClick={onClose}>Discard</Button></>}>
        <p className="text-sm text-muted">You have unsaved edits to this post. Save it as a draft to keep them.</p>
      </Modal>
      <Modal open={confirm === 'delete'} onClose={() => setConfirm(null)} title="Delete this post?"
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Keep post</Button><Button variant="danger" onClick={() => void deletePost(post.id).then(onClose)}>Delete post</Button></>}>
        <p className="text-sm text-muted">It will be removed from your calendar and activity log. Anything already published stays live on the platforms.</p>
      </Modal>
    </div>
  );
}
