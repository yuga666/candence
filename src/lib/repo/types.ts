import type { MediaItem, Post, PublishLog, Settings, Venture } from '../../../shared/types';

export interface Snapshot {
  ventures: Venture[];
  posts: Post[];
  logs: PublishLog[];
  settings: Settings;
}

/** Everything the UI needs from a backend. Two implementations: Supabase and Local Demo. */
export interface Repo {
  kind: 'supabase' | 'local';
  load(): Promise<Snapshot>;
  saveVenture(v: Venture): Promise<Venture>;
  deleteVenture(id: string): Promise<void>;
  savePost(p: Post): Promise<Post>;
  deletePost(id: string): Promise<void>;
  uploadMedia(file: File): Promise<MediaItem>;
  removeMedia(item: MediaItem): Promise<void>;
  saveSettings(s: Settings): Promise<Settings>;
  /** Publish a failed post again now. Resolves once the attempt is recorded. */
  retryPost(id: string): Promise<void>;
  /** Called whenever data changed outside the UI (cron job, demo publisher). */
  subscribe(onChange: () => void): () => void;
}

export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
