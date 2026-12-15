import { useState } from 'react';
import { CircleCheck, ExternalLink, FlaskConical, Inbox, RotateCw, TriangleAlert } from 'lucide-react';
import type { Post } from '../../shared/types';
import { PLATFORMS } from '../../shared/platforms';
import { formatInZone } from '../../shared/time';
import { useApp } from '../lib/store';
import { Button, EmptyState, PlatformIcon, Segmented, cx } from './ui';

type Tab = 'all' | 'success' | 'failed';

function relative(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function ActivityView({ onOpen }: { onOpen: (post: Post) => void }) {
  const { logs, posts, settings, retryPost, retrying } = useApp();
  const [tab, setTab] = useState<Tab>('all');
  const failedPosts = posts.filter((p) => p.status === 'failed').sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
  const shown = logs.filter((l) => tab === 'all' || l.status === tab);
  const postById = new Map(posts.map((p) => [p.id, p]));

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:px-8">
      <header className="mb-6">
        <h1 className="text-lg font-semibold">Activity</h1>
        <p className="text-sm text-muted">Every publish attempt, per platform. Failed posts wait here until you retry or reschedule them.</p>
      </header>

      {failedPosts.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-st-failed">
            <TriangleAlert className="size-3.5" /> Retry queue · {failedPosts.length}
          </h2>
          <div className="space-y-2">
            {failedPosts.map((p) => (
              <div key={p.id} className="card flex flex-col gap-3 border-st-failed/25 p-4 sm:flex-row sm:items-center">
                <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(p)}>
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{p.title || p.caption || 'Untitled post'}</span>
                    <span className="flex shrink-0 gap-0.5">{p.platforms.map((pl) => <PlatformIcon key={pl} platform={pl} size="xs" muted={p.published_platforms.includes(pl)} />)}</span>
                  </div>
                  <p className="mt-1 text-xs text-st-failed/90">{p.last_error}</p>
                  <p className="mt-0.5 text-[11px] text-faint">
                    {p.attempt_count} attempt{p.attempt_count === 1 ? '' : 's'}
                    {p.published_platforms.length > 0 && ` · already live on ${p.published_platforms.map((x) => PLATFORMS[x].label).join(', ')}`}
                  </p>
                </button>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => onOpen(p)}>Edit</Button>
                  <Button size="sm" variant="primary" icon={<RotateCw className="size-3.5" />} loading={retrying.has(p.id)} onClick={() => void retryPost(p.id)}>Retry now</Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-faint">Publish log</h2>
        <Segmented<Tab> size="sm" value={tab} onChange={setTab} options={[
          { value: 'all', label: 'All' }, { value: 'success', label: 'Published' }, { value: 'failed', label: 'Failed' },
        ]} />
      </div>

      {shown.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Inbox className="size-5" />}
            title={tab === 'failed' ? 'No failed publishes' : 'Nothing published yet'}
            body={tab === 'failed' ? 'When a platform rejects a post, the error shows up here with a retry button.' : 'When a scheduled post goes out, each platform gets a line here with a link to the live post.'} />
        </div>
      ) : (
        <ol className="card divide-y divide-line">
          {shown.map((l) => {
            const post = postById.get(l.post_id);
            const ok = l.status === 'success';
            return (
              <li key={l.id} className="flex items-start gap-3 px-4 py-3">
                <PlatformIcon platform={l.platform} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {ok ? <CircleCheck className="size-3.5 text-st-published" /> : <TriangleAlert className="size-3.5 text-st-failed" />}
                    <button className="truncate text-sm font-medium hover:underline" onClick={() => post && onOpen(post)} disabled={!post}>
                      {post?.title || post?.caption || 'Deleted post'}
                    </button>
                    <span className="text-xs text-faint">· {PLATFORMS[l.platform].label}{l.attempt > 1 ? ` · attempt ${l.attempt}` : ''}</span>
                    {l.mock && <span className="inline-flex items-center gap-1 rounded bg-st-publishing/15 px-1.5 py-px text-[10px] font-medium text-st-publishing"><FlaskConical className="size-3" />Mock</span>}
                  </div>
                  {ok ? (
                    l.post_url
                      ? <a href={l.post_url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs text-accent hover:text-accent-hover">View live post <ExternalLink className="size-3" /></a>
                      : <p className="mt-0.5 text-xs text-muted">Published. The service didn't return a link.</p>
                  ) : (
                    <p className={cx('mt-0.5 text-xs text-st-failed/90')}>{l.error_message}</p>
                  )}
                </div>
                <time className="shrink-0 text-right text-[11px] text-faint" dateTime={l.created_at}
                  title={formatInZone(l.created_at, settings.timezone, { dateStyle: 'medium', timeStyle: 'short' })}>
                  {relative(l.created_at)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
