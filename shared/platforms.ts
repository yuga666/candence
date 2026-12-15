import type { Platform, Post } from './types';
import { buildUtmUrl } from './utm';

export interface PlatformMeta {
  id: Platform;
  label: string;
  limit: number; // caption limit
  titleLimit?: number;
  needsMedia: false | 'any' | 'video';
  color: string;
}

// Caption limits as published by each network's posting API.
export const PLATFORMS: Record<Platform, PlatformMeta> = {
  instagram: { id: 'instagram', label: 'Instagram', limit: 2200, needsMedia: 'any', color: '#E1306C' },
  facebook: { id: 'facebook', label: 'Facebook', limit: 63206, needsMedia: false, color: '#1877F2' },
  linkedin: { id: 'linkedin', label: 'LinkedIn', limit: 3000, needsMedia: false, color: '#0A66C2' },
  x: { id: 'x', label: 'X', limit: 280, needsMedia: false, color: '#E7E9EA' },
  tiktok: { id: 'tiktok', label: 'TikTok', limit: 2200, needsMedia: 'video', color: '#25F4EE' },
  youtube: { id: 'youtube', label: 'YouTube Shorts', limit: 5000, titleLimit: 100, needsMedia: 'video', color: '#FF0033' },
};

export const PLATFORM_LIST = Object.values(PLATFORMS);

const URL_RE = /https?:\/\/[^\s]+/g;
const X_URL_WEIGHT = 23; // X shortens every link to a 23-character t.co URL

export function countChars(text: string, platform: Platform): number {
  if (platform === 'x') {
    const urls = text.match(URL_RE) ?? [];
    const withoutUrls = text.replace(URL_RE, '');
    return [...withoutUrls].length + urls.length * X_URL_WEIGHT;
  }
  return [...text].length;
}

/** The final text sent to a platform: override or master caption, plus the tracked link. */
export function captionFor(post: Pick<Post, 'caption' | 'platform_captions' | 'link_url' | 'utm'>, platform: Platform): string {
  const override = post.platform_captions?.[platform];
  const base = override && override.trim() ? override : post.caption;
  const link = trackedLink(post, platform);
  if (!link) return base.replace(/\{link\}/g, '').trim();
  if (base.includes('{link}')) return base.replace(/\{link\}/g, link);
  return base.trim() ? `${base.trimEnd()}\n\n${link}` : link;
}

export function trackedLink(post: Pick<Post, 'link_url' | 'utm'>, platform: Platform): string | null {
  if (!post.link_url) return null;
  const utm = post.utm ?? {};
  const source = utm.autoSource ? platform : utm.source;
  return buildUtmUrl(post.link_url, { ...utm, source });
}

export interface PostIssue {
  platform?: Platform;
  message: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Everything that would stop this post from publishing. Drafts only get length checks. */
export function validatePost(post: Post): PostIssue[] {
  const issues: PostIssue[] = [];
  const isDraft = post.status === 'draft';

  if (!isDraft && post.platforms.length === 0) issues.push({ message: 'Pick at least one platform.' });
  if (!isDraft && !post.scheduled_at) issues.push({ message: 'Pick a date and time to schedule this post.' });

  for (const platform of post.platforms) {
    const meta = PLATFORMS[platform];
    const over = countChars(captionFor(post, platform), platform) - meta.limit;
    if (over > 0) {
      issues.push({ platform, message: `${meta.label} caption is ${plural(over, 'character')} over the ${meta.limit} limit.` });
    }
    if (meta.titleLimit) {
      const titleOver = [...(post.title || '')].length - meta.titleLimit;
      if (titleOver > 0) {
        issues.push({ platform, message: `${meta.label} title is ${plural(titleOver, 'character')} over the ${meta.titleLimit} limit.` });
      }
    }
    if (!isDraft && meta.needsMedia) {
      const ok = meta.needsMedia === 'video' ? post.media.some((m) => m.type === 'video') : post.media.length > 0;
      if (!ok) {
        const what = meta.needsMedia === 'video' ? 'a video' : 'an image or video';
        issues.push({ platform, message: `${meta.label} needs ${what}. Add one in Media.` });
      }
    }
  }
  return issues;
}
