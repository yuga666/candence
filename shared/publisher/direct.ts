// SOCIAL_PROVIDER=direct: publish straight to each platform's official API
// with the user's own OAuth tokens (see shared/oauth). No third party sees
// your tokens or content.
import type { Platform } from '../types';
import { GRAPH_VERSION } from '../oauth/providers';
import { apiError, bearer, readBody, TIMEOUT_MS } from '../oauth/http';
import type { PlatformResult, Publisher, PublishJob } from './adapter';

export const LINKEDIN_VERSION = '202611';

export interface DirectDeps {
  getToken: (platform: Platform) => Promise<{ token: string; accountId: string | null }>;
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Server-side downloads (YouTube) only from here, e.g. your Supabase public media bucket. */
  allowedMediaPrefix?: string;
}

type Media = PublishJob['media'][number];
interface Ctx { mediaPrefix?: string; f: typeof fetch; token: string; accountId: string | null; caption: string; title: string; media: Media[]; sleep: (ms: number) => Promise<void> }
type Ok = { id: string; url: string | null };

async function call(f: typeof fetch, url: string, init: RequestInit = {}): Promise<{ res: Response; body: unknown }> {
  const res = await f(url, { ...init, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) });
  const body = await readBody(res);
  if (!res.ok) throw new Error(apiError(body, res.status));
  return { res, body };
}
const formInit = (fields: Record<string, string>): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(),
});
const jsonInit = (token: string, body: unknown, extra: Record<string, string> = {}): RequestInit => ({
  method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json; charset=UTF-8', ...extra }, body: JSON.stringify(body),
});
const noMedia = (label: string) => (c: Ctx) => {
  if (c.media.length) throw new Error(`Direct ${label} publishing sends text only for now. Remove the media for ${label}, or post it there by hand.`);
};

const PUBLISHERS: Record<Platform, (c: Ctx) => Promise<Ok>> = {
  async x(c) {
    noMedia('X')(c);
    const { body } = await call(c.f, 'https://api.x.com/2/tweets', jsonInit(c.token, { text: c.caption }));
    const id = (body as { data: { id: string } }).data.id;
    return { id, url: `https://x.com/i/web/status/${id}` };
  },

  async linkedin(c) {
    noMedia('LinkedIn')(c);
    const { res } = await call(c.f, 'https://api.linkedin.com/rest/posts', jsonInit(c.token, {
      author: `urn:li:person:${c.accountId}`,
      commentary: c.caption,
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }, { 'Linkedin-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' }));
    const id = res.headers.get('x-restli-id') ?? '';
    return { id, url: id ? `https://www.linkedin.com/feed/update/${id}` : null };
  },

  async facebook(c) {
    const G = `https://graph.facebook.com/${GRAPH_VERSION}/${c.accountId}`;
    if (c.media.length > 1) throw new Error('Facebook posts take one photo or video here. Keep one file, or make a separate post.');
    const first = c.media[0];
    const [path, fields] = !first
      ? ['feed', { message: c.caption }]
      : first.type === 'video'
        ? ['videos', { file_url: first.url, description: c.caption }]
        : ['photos', { url: first.url, caption: c.caption }];
    const { body } = await call(c.f, `${G}/${path}`, formInit({ ...fields, access_token: c.token }));
    const b = body as { id: string; post_id?: string };
    const id = b.post_id ?? b.id;
    return { id, url: `https://www.facebook.com/${id}` };
  },

  async instagram(c) {
    if (!c.media.length) throw new Error('Instagram needs a photo or video.');
    if (c.media.length > 10) throw new Error('Instagram carousels take at most 10 files.');
    const notJpeg = c.media.find((m) => m.type === 'image' && !/\.jpe?g$/i.test(new URL(m.url).pathname));
    if (notJpeg) throw new Error(`Instagram only accepts JPEG photos. Convert ${notJpeg.url.split('/').pop()} to .jpg and re-upload.`);
    const G = `https://graph.instagram.com/${GRAPH_VERSION}`;
    const container = async (fields: Record<string, string>) =>
      ((await call(c.f, `${G}/${c.accountId}/media`, formInit({ ...fields, access_token: c.token }))).body as { id: string }).id;
    const waitReady = async (id: string) => {
      // ~9 s at most: scheduled functions get 30 s in total, and the outcome must be saved.
      for (let i = 0; i < 6; i++) {
        const u = new URL(`${G}/${id}`);
        u.search = new URLSearchParams({ fields: 'status_code', access_token: c.token }).toString();
        const s = ((await call(c.f, u.toString())).body as { status_code?: string }).status_code;
        if (s === 'FINISHED' || s === 'PUBLISHED') return;
        if (s === 'ERROR' || s === 'EXPIRED') throw new Error('Instagram processing failed for this file. Check its format and size.');
        await c.sleep(1500);
      }
      throw new Error('Instagram is still processing the file. Nothing was posted; retry in a few minutes.');
    };
    const item = (m: Media, extra: Record<string, string>) =>
      m.type === 'video' ? { media_type: extra.is_carousel_item ? 'VIDEO' : 'REELS', video_url: m.url, ...extra } : { image_url: m.url, ...extra };

    let creation: string;
    if (c.media.length === 1) {
      creation = await container(item(c.media[0], { caption: c.caption }));
    } else {
      const children: string[] = [];
      for (const m of c.media) children.push(await container(item(m, { is_carousel_item: 'true' })));
      for (const id of children) await waitReady(id);
      creation = await container({ media_type: 'CAROUSEL', children: children.join(','), caption: c.caption });
    }
    await waitReady(creation);
    const { body } = await call(c.f, `${G}/${c.accountId}/media_publish`, formInit({ creation_id: creation, access_token: c.token }));
    const id = (body as { id: string }).id;
    let url: string | null = null;
    try {
      const u = new URL(`${G}/${id}`);
      u.search = new URLSearchParams({ fields: 'permalink', access_token: c.token }).toString();
      url = ((await call(c.f, u.toString())).body as { permalink?: string }).permalink ?? null;
    } catch { /* the post is live; the link is a nice-to-have */ }
    return { id, url };
  },

  async tiktok(c) {
    const video = c.media.find((m) => m.type === 'video');
    if (!video) throw new Error('TikTok needs a video.');
    const tt = async (path: string, payload: unknown) => {
      const { body } = await call(c.f, `https://open.tiktokapis.com/v2/post/publish/${path}`, jsonInit(c.token, payload));
      const b = body as { data?: Record<string, unknown>; error?: { code?: string; message?: string } };
      if (b.error?.code && b.error.code !== 'ok') throw new Error(`${b.error.code}${b.error.message ? `: ${b.error.message}` : ''}`);
      return b.data ?? {};
    };
    const info = await tt('creator_info/query/', {});
    const options = (info.privacy_level_options as string[] | undefined) ?? [];
    // Public when allowed; unaudited TikTok apps may only post privately.
    const privacy = options.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : options.includes('SELF_ONLY') ? 'SELF_ONLY' : options[0];
    if (!privacy) throw new Error('TikTok returned no allowed privacy levels for this account.');
    const data = await tt('video/init/', {
      post_info: { title: c.caption, privacy_level: privacy },
      source_info: { source: 'PULL_FROM_URL', video_url: video.url },
    });
    return { id: String(data.publish_id), url: null };
  },

  async youtube(c) {
    const video = c.media.find((m) => m.type === 'video');
    if (!video) throw new Error('YouTube Shorts needs a video.');
    if (!video.url.startsWith('https://') || (c.mediaPrefix && !video.url.startsWith(c.mediaPrefix))) {
      throw new Error('YouTube videos must come from your Cadence media storage. Re-upload the video in the post.');
    }
    const file = await c.f(video.url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!file.ok) throw new Error(`Couldn't download the video (${file.status}).`);
    const bytes = await file.arrayBuffer();
    const type = file.headers.get('content-type') ?? 'video/mp4';
    const { res } = await call(c.f, 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', jsonInit(c.token, {
      snippet: { title: (c.title || c.caption).slice(0, 100) || 'New video', description: c.caption, categoryId: '22' },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
    }, { 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(bytes.byteLength) }));
    const session = res.headers.get('location');
    if (!session) throw new Error('YouTube did not return an upload session.');
    const { body } = await call(c.f, session, { method: 'PUT', headers: { ...bearer(c.token), 'Content-Type': type }, body: bytes });
    const id = (body as { id: string }).id;
    return { id, url: `https://youtube.com/shorts/${id}` };
  },
};

export function directPublisher(d: DirectDeps): Publisher {
  const sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  return async (job) =>
    Promise.all(job.platforms.map(async (platform): Promise<PlatformResult> => {
      try {
        const { token, accountId } = await d.getToken(platform);
        const out = await PUBLISHERS[platform]({
          mediaPrefix: d.allowedMediaPrefix, f: d.fetch, token, accountId, caption: job.captions[platform] ?? '', title: job.title, media: job.media, sleep,
        });
        return { platform, ok: true, url: out.url, externalId: out.id, error: null };
      } catch (e) {
        return { platform, ok: false, url: null, externalId: null, error: (e as Error).message || 'Unknown error' };
      }
    }));
}
