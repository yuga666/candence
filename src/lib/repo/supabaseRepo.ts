import type { SupabaseClient } from '@supabase/supabase-js';
import type { MediaItem, Post, PublishLog, Settings, Venture } from '../../../shared/types';
import { browserTimezone } from '../../../shared/time';
import { newId, type Repo, type Snapshot } from './types';

const BUCKET = 'media';

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Couldn't ${what}: ${res.error.message}`);
  return res.data as T;
}

// Columns the client may write. owner_id is filled by the database default (auth.uid()).
const postColumns = (p: Post) => ({
  id: p.id, venture_id: p.venture_id, title: p.title, caption: p.caption, platform_captions: p.platform_captions,
  platforms: p.platforms, published_platforms: p.published_platforms, media: p.media, scheduled_at: p.scheduled_at,
  timezone: p.timezone, status: p.status, link_url: p.link_url, utm: p.utm, attempt_count: p.attempt_count,
  last_error: p.last_error, published_at: p.published_at,
});

export function supabaseRepo(db: SupabaseClient): Repo {
  return {
    kind: 'supabase',

    async load(): Promise<Snapshot> {
      const [ventures, posts, logs, settingsRow] = await Promise.all([
        db.from('ventures').select('*').order('created_at'),
        db.from('posts').select('*').order('scheduled_at', { ascending: true, nullsFirst: false }),
        db.from('publish_logs').select('*').order('created_at', { ascending: false }).limit(300),
        db.from('settings').select('mock_mode, timezone').maybeSingle(),
      ]);
      let settings = must(settingsRow, 'load settings') as Settings | null;
      if (!settings) {
        // First visit: create the row so the cron job knows Mock Mode is on.
        settings = must(
          await db.from('settings').insert({ mock_mode: true, timezone: browserTimezone() }).select('mock_mode, timezone').single(),
          'create settings',
        ) as Settings;
      }
      return {
        ventures: must(ventures, 'load ventures') as Venture[],
        posts: must(posts, 'load posts') as Post[],
        logs: must(logs, 'load the activity log') as PublishLog[],
        settings,
      };
    },

    async saveVenture(v) {
      const row = { id: v.id, name: v.name, color: v.color, description: v.description, archived: v.archived };
      return must(await db.from('ventures').upsert(row).select('*').single(), 'save the venture') as Venture;
    },

    async deleteVenture(id) {
      must(await db.from('ventures').delete().eq('id', id), 'delete the venture');
    },

    async savePost(p) {
      return must(await db.from('posts').upsert(postColumns(p)).select('*').single(), 'save the post') as Post;
    },

    async deletePost(id) {
      must(await db.from('posts').delete().eq('id', id), 'delete the post');
    },

    async uploadMedia(file) {
      const { data: userData } = await db.auth.getUser();
      if (!userData.user) throw new Error('Your session expired. Sign in again to upload.');
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `${userData.user.id}/${newId()}-${safeName}`;
      const { error } = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      const { data } = db.storage.from(BUCKET).getPublicUrl(path);
      return {
        path,
        url: data.publicUrl,
        type: file.type.startsWith('video/') ? 'video' : 'image',
        name: file.name,
        size: file.size,
      } satisfies MediaItem;
    },

    async removeMedia(item) {
      await db.storage.from(BUCKET).remove([item.path]);
    },

    async saveSettings(s) {
      return must(
        await db.from('settings').update({ mock_mode: s.mock_mode, timezone: s.timezone, updated_at: new Date().toISOString() })
          .not('owner_id', 'is', null).select('mock_mode, timezone').single(),
        'save settings',
      ) as Settings;
    },

    async retryPost(id) {
      const { data } = await db.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Your session expired. Sign in again, then retry.');
      const res = await fetch('/api/retry-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ postId: id }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Retry failed (${res.status}). Try again in a minute.`);
      }
    },

    subscribe(onChange) {
      const channel = db
        .channel('posts-and-logs')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, onChange)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'publish_logs' }, onChange)
        .subscribe();
      // Fallback poll in case Realtime is off for the project.
      const timer = setInterval(onChange, 60_000);
      return () => {
        clearInterval(timer);
        db.removeChannel(channel);
      };
    },
  };
}

export type { PublishLog };
