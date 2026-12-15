// Shared domain types. Field names match the Supabase columns (snake_case)
// so rows can flow between the database, the UI and the publisher untouched.

export const PLATFORM_IDS = ['instagram', 'facebook', 'linkedin', 'x', 'tiktok', 'youtube'] as const;
export type Platform = (typeof PLATFORM_IDS)[number];

export const POST_STATUSES = ['draft', 'scheduled', 'publishing', 'published', 'failed'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export interface MediaItem {
  path: string; // storage path (or local id in demo mode)
  url: string; // public URL the social API can fetch
  type: 'image' | 'video';
  name: string;
  size: number;
}

export interface UtmParams {
  source?: string; // leave blank + autoSource=true to use the platform name
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
  autoSource?: boolean;
}

export interface Venture {
  id: string;
  owner_id?: string;
  name: string;
  color: string;
  description: string | null;
  archived: boolean;
  created_at?: string;
}

export interface Post {
  id: string;
  owner_id?: string;
  venture_id: string | null;
  title: string;
  caption: string;
  platform_captions: Partial<Record<Platform, string>>;
  platforms: Platform[];
  published_platforms: Platform[];
  media: MediaItem[];
  scheduled_at: string | null; // UTC ISO
  timezone: string; // IANA zone the author picked the time in
  status: PostStatus;
  link_url: string | null;
  utm: UtmParams | null;
  attempt_count: number;
  last_error: string | null;
  published_at: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PublishLog {
  id: string;
  owner_id?: string;
  post_id: string;
  platform: Platform;
  status: 'success' | 'failed';
  post_url: string | null;
  error_message: string | null;
  mock: boolean;
  attempt: number;
  created_at: string;
}

export interface Settings {
  mock_mode: boolean;
  timezone: string;
}
