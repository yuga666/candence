// GET /api/oauth/callback/:platform?code=...&state=...
// The redirect URI registered with each platform. Exchanges the code
// server-side, stores encrypted tokens, then sends the browser back to Settings.
import type { Config, Context } from '@netlify/functions';
import { finishConnect } from '../../shared/oauth/flow';
import { callbackRedirect, parsePlatform } from '../../shared/oauth/callback';
import { adminClient } from '../lib/supabase-store';
import { BINDING_COOKIE, appUrl, bindingCookie, oauthDeps, readCookie } from '../lib/oauth-deps';

export default async (req: Request, context: Context) => {
  const app = appUrl();
  const platform = parsePlatform(context.params.platform);
  const q = new URL(req.url).searchParams;
  const result = platform
    ? await finishConnect(oauthDeps(adminClient()), { platform, code: q.get('code'), state: q.get('state'), error: q.get('error'), binding: readCookie(req, BINDING_COOKIE) })
    : { ok: false as const, message: 'Unknown platform.' };
  if (!result.ok) console.warn('oauth callback failed:', platform, result.message);
  return new Response(null, {
    status: 302,
    headers: {
      Location: callbackRedirect(app, result),
      'Set-Cookie': bindingCookie('', 0), // single use
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
};

export const config: Config = { path: '/api/oauth/callback/:platform' };
