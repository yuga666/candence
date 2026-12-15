// Supabase implementation of PublisherStore. Server-side only: uses the
// service role key, which bypasses Row Level Security.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Post } from '../../shared/types';
import type { NewLog, PostUpdate, PublisherStore } from '../../shared/publisher/runner';

export function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in Netlify environment variables.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export class SupabaseStore implements PublisherStore {
  constructor(private db: SupabaseClient) {}

  async timeoutStale(cutoffIso: string): Promise<number> {
    const { data, error } = await this.db
      .from('posts')
      .update({
        status: 'failed',
        last_error: "Publishing timed out. Check the platform before retrying: the post may have gone out.",
      })
      .eq('status', 'publishing')
      .lt('updated_at', cutoffIso)
      .select('id');
    if (error) throw new Error(`timeoutStale: ${error.message}`);
    return data?.length ?? 0;
  }

  async claimDue(_nowIso: string, limit: number): Promise<Post[]> {
    // claim_due_posts compares against the database's now(), the single source of truth.
    const { data, error } = await this.db.rpc('claim_due_posts', { batch_size: limit });
    if (error) throw new Error(`claim_due_posts: ${error.message}`);
    return (data ?? []) as Post[];
  }

  async mockModeFor(ownerIds: string[]): Promise<Record<string, boolean>> {
    const { data, error } = await this.db.from('settings').select('owner_id, mock_mode').in('owner_id', ownerIds);
    if (error) throw new Error(`settings: ${error.message}`);
    // No settings row yet = Mock Mode on, matching the column default. Safe by default.
    const out: Record<string, boolean> = Object.fromEntries(ownerIds.map((id) => [id, true]));
    for (const row of data ?? []) out[row.owner_id] = row.mock_mode;
    return out;
  }

  async saveOutcome(postId: string, update: PostUpdate, logs: NewLog[]): Promise<void> {
    const { error } = await this.db.from('posts').update(update).eq('id', postId);
    if (error) throw new Error(`update post ${postId}: ${error.message}`);
    if (logs.length) {
      const { error: logError } = await this.db.from('publish_logs').insert(logs);
      if (logError) throw new Error(`insert logs for ${postId}: ${logError.message}`);
    }
  }
}

export const isForceMock = () => String(process.env.FORCE_MOCK_MODE).toLowerCase() === 'true';
