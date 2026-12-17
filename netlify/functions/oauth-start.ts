// POST /api/oauth/start  { "platform": "linkedin" }
// Authorization: Bearer <Supabase access token>
// Returns { url } for the platform's consent screen. The PKCE verifier and
// state stay in the database; the browser only ever sees the URL.
import type { Config } from '@netlify/functions';
import { STATE_TTL_MS, startConnect } from '../../shared/oauth/flow';
import { parsePlatform } from '../../shared/oauth/callback';
import { adminClient } from '../lib/supabase-store';
import { bindingCookie, oauthDeps, userFrom } from '../lib/oauth-deps';

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

export default async (req: Request) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const db = adminClient();
  const userId = await userFrom(req, db);
  if (!userId) return json(401, { error: 'Sign in again, then connect.' });
  const platform = parsePlatform(((await req.json().catch(() => ({}))) as { platform?: string }).platform);
  if (!platform) return json(400, { error: 'Unknown platform.' });
  try {
    const { url, binding } = await startConnect(oauthDeps(db), { ownerId: userId, platform });
    return json(200, { url }, { 'Set-Cookie': bindingCookie(binding, STATE_TTL_MS / 1000) });
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }
};

export const config: Config = { path: '/api/oauth/start' };
