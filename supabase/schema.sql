-- =====================================================================
-- Marketing Tracker & Auto-Scheduler: Supabase schema
-- Paste into Supabase > SQL Editor > New query, then Run. Safe to re-run.
-- =====================================================================

create extension if not exists pgcrypto;

do $$ begin
  create type public.post_status as enum ('draft', 'scheduled', 'publishing', 'published', 'failed');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- ventures: brands, products or campaigns that group posts
-- ---------------------------------------------------------------------
create table if not exists public.ventures (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  color       text not null default '#7C5CFF' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  description text,
  archived    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists ventures_owner_idx on public.ventures (owner_id);

-- ---------------------------------------------------------------------
-- posts
-- ---------------------------------------------------------------------
create table if not exists public.posts (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  venture_id          uuid references public.ventures (id) on delete set null,
  title               text not null default '',
  caption             text not null default '',
  platform_captions   jsonb not null default '{}'::jsonb,   -- { "x": "short version", ... }
  platforms           text[] not null default '{}',
  published_platforms text[] not null default '{}',          -- platforms that already went out (retry skips them)
  media               jsonb not null default '[]'::jsonb,   -- [{ path, url, type, name, size }]
  scheduled_at        timestamptz,                           -- always UTC
  timezone            text not null default 'UTC',           -- IANA zone the time was picked in
  status              public.post_status not null default 'draft',
  link_url            text,
  utm                 jsonb,                                 -- { source, medium, campaign, term, content, autoSource }
  attempt_count       integer not null default 0,
  last_error          text,
  published_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint posts_platforms_valid check (
    platforms <@ array['instagram','facebook','linkedin','x','tiktok','youtube']::text[]
  ),
  constraint posts_scheduled_needs_time check (status <> 'scheduled' or scheduled_at is not null)
);
create index if not exists posts_owner_idx on public.posts (owner_id, scheduled_at);
-- The cron job's hot path: due scheduled posts.
create index if not exists posts_due_idx on public.posts (scheduled_at) where status = 'scheduled';
create index if not exists posts_publishing_idx on public.posts (updated_at) where status = 'publishing';

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists posts_touch on public.posts;
create trigger posts_touch before update on public.posts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- publish_logs: one row per platform per attempt
-- ---------------------------------------------------------------------
create table if not exists public.publish_logs (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users (id) on delete cascade,
  post_id       uuid not null references public.posts (id) on delete cascade,
  platform      text not null,
  status        text not null check (status in ('success', 'failed')),
  post_url      text,
  error_message text,
  mock          boolean not null default false,
  attempt       integer not null default 1,
  created_at    timestamptz not null default now()
);
create index if not exists publish_logs_owner_idx on public.publish_logs (owner_id, created_at desc);
create index if not exists publish_logs_post_idx on public.publish_logs (post_id);

-- ---------------------------------------------------------------------
-- settings: one row per user (Mock Mode lives here so the cron job can read it)
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  owner_id   uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  mock_mode  boolean not null default true,   -- new accounts start safe
  timezone   text not null default 'UTC',
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Row Level Security: every row belongs to its owner
-- (the Netlify function uses the service role key, which bypasses RLS)
-- ---------------------------------------------------------------------
alter table public.ventures     enable row level security;
alter table public.posts        enable row level security;
alter table public.publish_logs enable row level security;
alter table public.settings     enable row level security;

drop policy if exists "own ventures" on public.ventures;
create policy "own ventures" on public.ventures for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "own posts" on public.posts;
create policy "own posts" on public.posts for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Logs are written only by the server; users can read their own.
drop policy if exists "read own logs" on public.publish_logs;
create policy "read own logs" on public.publish_logs for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists "own settings" on public.settings;
create policy "own settings" on public.settings for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ---------------------------------------------------------------------
-- social_connections: one OAuth connection per user per platform.
-- Tokens are AES-256-GCM encrypted by the Netlify functions before they get
-- here (key: TOKEN_ENCRYPTION_KEY, never in the database). On top of that the
-- browser role can't even select the token columns: only the safe ones are
-- granted. Inserts and updates come only from the server (service role).
-- ---------------------------------------------------------------------
create table if not exists public.social_connections (
  owner_id           uuid not null references auth.users (id) on delete cascade,
  platform           text not null check (platform in ('instagram','facebook','linkedin','x','tiktok','youtube')),
  account_id         text,
  account_name       text not null default '',
  access_token_enc   text not null check (access_token_enc like 'v1.%'),
  refresh_token_enc  text check (refresh_token_enc is null or refresh_token_enc like 'v1.%'),
  expires_at         timestamptz,
  refresh_expires_at timestamptz,
  scopes             text,
  status             text not null default 'active' check (status in ('active', 'expired')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (owner_id, platform)
);
alter table public.social_connections enable row level security;
revoke all on public.social_connections from anon, authenticated;
grant select (owner_id, platform, account_name, expires_at, status, scopes, created_at, updated_at)
  on public.social_connections to authenticated;
grant delete on public.social_connections to authenticated;   -- "Disconnect" in Settings

drop policy if exists "read own connections" on public.social_connections;
create policy "read own connections" on public.social_connections for select to authenticated
  using (owner_id = auth.uid());
drop policy if exists "delete own connections" on public.social_connections;
create policy "delete own connections" on public.social_connections for delete to authenticated
  using (owner_id = auth.uid());

-- ---------------------------------------------------------------------
-- oauth_states: short-lived, single-use login attempts (hashed state +
-- encrypted PKCE verifier). Server-only: RLS on with no policies.
-- ---------------------------------------------------------------------
create table if not exists public.oauth_states (
  state_hash   text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
  binding_hash text not null check (binding_hash ~ '^[0-9a-f]{64}$'),  -- HttpOnly cookie in the starting browser
  owner_id     uuid not null references auth.users (id) on delete cascade,
  platform     text not null,
  verifier_enc text,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now()
);
-- Upgrade path for a table created before binding_hash existed (rows are disposable).
do $$ begin
  alter table public.oauth_states add column binding_hash text not null check (binding_hash ~ '^[0-9a-f]{64}$');
exception when duplicate_column then null; when not_null_violation then
  delete from public.oauth_states;
  alter table public.oauth_states add column binding_hash text not null check (binding_hash ~ '^[0-9a-f]{64}$');
end $$;
create index if not exists oauth_states_owner_idx on public.oauth_states (owner_id, expires_at);
alter table public.oauth_states enable row level security;
revoke all on public.oauth_states from anon, authenticated;

-- ---------------------------------------------------------------------
-- claim_due_posts: atomically flips due posts to 'publishing' so two
-- overlapping cron runs can never publish the same post twice.
-- ---------------------------------------------------------------------
create or replace function public.claim_due_posts(batch_size integer default 10)
returns setof public.posts
language sql
security definer
set search_path = public
as $$
  update public.posts p
     set status = 'publishing'
   where p.id in (
     select id from public.posts
      where status = 'scheduled' and scheduled_at <= now()
      order by scheduled_at
      limit batch_size
      for update skip locked
   )
  returning p.*;
$$;

revoke all on function public.claim_due_posts(integer) from public, anon, authenticated;
grant execute on function public.claim_due_posts(integer) to service_role;

-- ---------------------------------------------------------------------
-- Storage: public "media" bucket (social APIs must be able to fetch the files)
-- Users can only write inside their own folder: media/<user id>/...
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 524288000,  -- 500 MB
        array['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/quicktime','video/webm'])
on conflict (id) do update set public = excluded.public,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "media upload own folder" on storage.objects;
create policy "media upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media update own folder" on storage.objects;
create policy "media update own folder" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media delete own folder" on storage.objects;
create policy "media delete own folder" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

-- Live updates in the UI (status changes from the cron job show up without a refresh).
do $$ begin
  alter publication supabase_realtime add table public.posts, public.publish_logs;
exception when duplicate_object then null; when undefined_object then null; end $$;
