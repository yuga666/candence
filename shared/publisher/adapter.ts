// publishToSocials(): the one seam between this app and whatever unified
// social API you use. Swap providers with env vars, no code changes:
//
//   SOCIAL_PROVIDER=webhook  -> POST to SOCIAL_API_URL (Make.com, Outstand, n8n, your own API)
//   SOCIAL_PROVIDER=ayrshare -> Ayrshare REST API (SOCIAL_API_KEY)
//   SOCIAL_PROVIDER=mock     -> fake success, nothing leaves the server
//
// To add a provider: write a function returning a Publisher and register it in createPublisher().

import type { Platform } from '../types';

export interface PublishJob {
  postId: string;
  title: string;
  platforms: Platform[];
  captions: Partial<Record<Platform, string>>;
  media: Array<{ url: string; type: 'image' | 'video' }>;
}

export interface PlatformResult {
  platform: Platform;
  ok: boolean;
  url: string | null;
  externalId: string | null;
  error: string | null;
}

export type Publisher = (job: PublishJob) => Promise<PlatformResult[]>;
export type PublisherEnv = Partial<Record<'SOCIAL_PROVIDER' | 'SOCIAL_API_URL' | 'SOCIAL_API_KEY', string>>;

const REQUEST_TIMEOUT_MS = 15_000; // scheduled functions get 30s in total

const result = (platform: Platform, over: Partial<PlatformResult>): PlatformResult => ({
  platform, ok: false, url: null, externalId: null, error: null, ...over,
});

const failAll = (job: PublishJob, error: string) => job.platforms.map((p) => result(p, { error }));

function errorText(body: unknown): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    if (typeof b.error === 'string') return b.error;
    if (typeof b.message === 'string') return b.message;
  }
  return typeof body === 'string' && body ? body.slice(0, 300) : 'No details returned';
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

// ---------------------------------------------------------------- mock

export function mockPublisher(): Publisher {
  return async (job) =>
    job.platforms.map((platform) => {
      const caption = job.captions[platform] ?? '';
      if (caption.includes('#fail')) {
        return result(platform, { error: 'Mock failure: the caption contains #fail. Remove it and retry.' });
      }
      const id = `${job.postId}-${Date.now().toString(36)}`;
      return result(platform, { ok: true, url: `https://mock.social/${platform}/${id}`, externalId: id });
    });
}

// ---------------------------------------------------------------- generic webhook
// Request:  POST SOCIAL_API_URL  { postId, title, platforms, captions, media, mediaUrls }
// Response: { results: [{ platform, ok, url?, id?, error? }] }  (optional; any 2xx without it = success)

function webhookPublisher(url: string, apiKey: string | undefined, fetchImpl: typeof fetch): Publisher {
  return async (job) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...job, mediaUrls: job.media.map((m) => m.url) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      return failAll(job, `Couldn't reach the publishing service: ${(e as Error).message}`);
    }
    const body = await readJson(res);
    if (!res.ok) return failAll(job, `Publishing service returned ${res.status}: ${errorText(body)}`);

    const list = (body as { results?: unknown })?.results;
    if (!Array.isArray(list) || list.length === 0) return job.platforms.map((p) => result(p, { ok: true }));

    return job.platforms.map((platform) => {
      const r = list.find((x: { platform?: string }) => x?.platform === platform) as Record<string, unknown> | undefined;
      if (!r) return result(platform, { error: 'The publishing service returned no result for this platform.' });
      const ok = r.ok === true || r.status === 'success';
      return result(platform, {
        ok,
        url: typeof r.url === 'string' ? r.url : null,
        externalId: r.id != null ? String(r.id) : null,
        error: ok ? null : String(r.error ?? r.message ?? 'Unknown error'),
      });
    });
  };
}

// ---------------------------------------------------------------- Ayrshare
// Docs: https://www.ayrshare.com/docs/apis/post/post

const AYRSHARE_NAMES: Record<Platform, string> = {
  instagram: 'instagram', facebook: 'facebook', linkedin: 'linkedin', x: 'twitter', tiktok: 'tiktok', youtube: 'youtube',
};
const fromAyrshare = (name: string) =>
  (Object.keys(AYRSHARE_NAMES) as Platform[]).find((p) => AYRSHARE_NAMES[p] === name);

function ayrsharePublisher(apiKey: string, fetchImpl: typeof fetch): Publisher {
  return async (job) => {
    // Ayrshare takes one caption per request, so group platforms that share one.
    const groups = new Map<string, Platform[]>();
    for (const p of job.platforms) {
      const caption = job.captions[p] ?? '';
      groups.set(caption, [...(groups.get(caption) ?? []), p]);
    }
    const out: PlatformResult[] = [];
    for (const [caption, platforms] of groups) {
      const hasVideo = job.media.some((m) => m.type === 'video');
      const payload: Record<string, unknown> = {
        post: caption,
        platforms: platforms.map((p) => AYRSHARE_NAMES[p]),
      };
      if (job.media.length) payload.mediaUrls = job.media.map((m) => m.url);
      if (hasVideo) payload.isVideo = true;
      if (platforms.includes('youtube')) payload.youTubeOptions = { title: job.title.slice(0, 100) || 'New video', shorts: true };

      let res: Response;
      try {
        res = await fetchImpl('https://api.ayrshare.com/api/post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (e) {
        out.push(...platforms.map((p) => result(p, { error: `Couldn't reach Ayrshare: ${(e as Error).message}` })));
        continue;
      }
      const body = ((await readJson(res)) ?? {}) as {
        postIds?: Array<{ platform: string; status?: string; id?: string; postUrl?: string }>;
        errors?: Array<{ platform?: string; message?: string }>;
        message?: string;
      };
      for (const p of platforms) {
        const ok = body.postIds?.find((x) => fromAyrshare(x.platform) === p && x.status !== 'error');
        const err = body.errors?.find((x) => x.platform && fromAyrshare(x.platform) === p);
        if (ok && !err) out.push(result(p, { ok: true, url: ok.postUrl ?? null, externalId: ok.id ?? null }));
        else if (err) out.push(result(p, { error: err.message ?? 'Ayrshare reported an error' }));
        else if (res.ok) out.push(result(p, { ok: true }));
        else out.push(result(p, { error: `Ayrshare returned ${res.status}: ${body.message ?? 'No details returned'}` }));
      }
    }
    // Keep the caller's platform order.
    return job.platforms.map((p) => out.find((r) => r.platform === p)!);
  };
}

// ---------------------------------------------------------------- factory

export function createPublisher(env: PublisherEnv, fetchImpl: typeof fetch = fetch): Publisher {
  const provider = (env.SOCIAL_PROVIDER || 'webhook').toLowerCase();
  switch (provider) {
    case 'mock':
      return mockPublisher();
    case 'webhook':
    case 'make':
    case 'outstand':
      if (!env.SOCIAL_API_URL) throw new Error('SOCIAL_API_URL is not set. Add it in Netlify > Site configuration > Environment variables.');
      return webhookPublisher(env.SOCIAL_API_URL, env.SOCIAL_API_KEY, fetchImpl);
    case 'ayrshare':
      if (!env.SOCIAL_API_KEY) throw new Error('SOCIAL_API_KEY is not set. Add your Ayrshare API key in Netlify.');
      return ayrsharePublisher(env.SOCIAL_API_KEY, fetchImpl);
    default:
      throw new Error(`Unknown SOCIAL_PROVIDER "${provider}". Use webhook, ayrshare or mock.`);
  }
}

/** Convenience entry point: publish one job with the provider configured in `env`. */
export async function publishToSocials(job: PublishJob, env: PublisherEnv, fetchImpl: typeof fetch = fetch) {
  return createPublisher(env, fetchImpl)(job);
}
