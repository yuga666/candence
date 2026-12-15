// POST /api/retry-post  { "postId": "..." }
// Authorization: Bearer <the signed-in user's Supabase access token>
// Republishes a failed post right away, skipping platforms that already went out.

import type { Config } from '@netlify/functions';
import type { Post } from '../../shared/types';
import { publishOne } from '../../shared/publisher/runner';
import { createPublisher, mockPublisher } from '../../shared/publisher/adapter';
import { SupabaseStore, adminClient, isForceMock } from '../lib/supabase-store';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export default async (req: Request) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });

  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json(401, { error: 'Sign in again, then retry.' });

  let postId: string | undefined;
  try {
    postId = ((await req.json()) as { postId?: string }).postId;
  } catch {
    /* handled below */
  }
  if (!postId) return json(400, { error: 'Missing postId.' });

  const db = adminClient();
  const { data: userData, error: authError } = await db.auth.getUser(token);
  if (authError || !userData.user) return json(401, { error: 'Your session expired. Sign in again, then retry.' });
  const userId = userData.user.id;

  // Claim it: only a failed post owned by this user can move to publishing.
  const { data: claimed, error: claimError } = await db
    .from('posts')
    .update({ status: 'publishing' })
    .eq('id', postId)
    .eq('owner_id', userId)
    .eq('status', 'failed')
    .select('*')
    .maybeSingle();
  if (claimError) return json(500, { error: claimError.message });
  if (!claimed) return json(409, { error: "This post isn't in the failed state any more. Refresh to see its status." });

  const store = new SupabaseStore(db);
  const mock = isForceMock() || (await store.mockModeFor([userId]))[userId];
  const { update, logs } = await publishOne(
    claimed as Post,
    () => (mock ? mockPublisher() : createPublisher(process.env)),
    { now: new Date(), mock },
  );
  await store.saveOutcome(postId, update, logs);
  return json(200, { post: { ...claimed, ...update }, logs });
};

export const config: Config = {
  path: '/api/retry-post',
};
