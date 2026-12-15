import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MediaItem, Post, PublishLog, Settings, Venture } from '../../shared/types';
import { browserTimezone, formatInZone } from '../../shared/time';
import type { Repo } from './repo/types';

export interface Toast {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
  action?: { label: string; run: () => void };
}

interface AppState {
  repo: Repo;
  loading: boolean;
  loadError: string | null;
  ventures: Venture[];
  posts: Post[];
  logs: PublishLog[];
  settings: Settings;
  retrying: Set<string>;
  toasts: Toast[];
  toast: (t: Omit<Toast, 'id'>) => void;
  dismissToast: (id: number) => void;
  refresh: () => Promise<void>;
  savePost: (p: Post) => Promise<Post>;
  deletePost: (id: string) => Promise<void>;
  reschedule: (id: string, iso: string) => Promise<void>;
  saveVenture: (v: Venture) => Promise<void>;
  deleteVenture: (id: string) => Promise<void>;
  uploadMedia: (f: File) => Promise<MediaItem>;
  removeMedia: (m: MediaItem) => Promise<void>;
  saveSettings: (s: Settings) => Promise<void>;
  retryPost: (id: string) => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ repo, children }: { repo: Repo; children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ventures, setVentures] = useState<Venture[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [logs, setLogs] = useState<PublishLog[]>([]);
  const [settings, setSettings] = useState<Settings>({ mock_mode: true, timezone: browserTimezone() });
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++toastId.current;
    setToasts((all) => [...all.slice(-2), { ...t, id }]);
    setTimeout(() => dismissToast(id), t.tone === 'error' ? 8000 : 5000);
  }, [dismissToast]);

  const refresh = useCallback(async () => {
    try {
      const snap = await repo.load();
      setVentures(snap.ventures);
      setPosts(snap.posts);
      setLogs(snap.logs);
      setSettings(snap.settings);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [repo]);

  useEffect(() => {
    void refresh();
    return repo.subscribe(() => void refresh());
  }, [repo, refresh]);

  const fail = useCallback((e: unknown) => {
    toast({ tone: 'error', message: (e as Error).message || 'Something went wrong. Try again.' });
    throw e;
  }, [toast]);

  const savePost = useCallback(async (p: Post) => {
    try {
      const saved = await repo.savePost(p);
      setPosts((all) => (all.some((x) => x.id === saved.id) ? all.map((x) => (x.id === saved.id ? saved : x)) : [...all, saved]));
      return saved;
    } catch (e) { return fail(e); }
  }, [repo, fail]);

  const deletePost = useCallback(async (id: string) => {
    try {
      await repo.deletePost(id);
      setPosts((all) => all.filter((p) => p.id !== id));
      setLogs((all) => all.filter((l) => l.post_id !== id));
    } catch (e) { fail(e); }
  }, [repo, fail]);

  const reschedule = useCallback(async (id: string, iso: string) => {
    const before = posts.find((p) => p.id === id);
    if (!before || before.scheduled_at === iso) return;
    const next = { ...before, scheduled_at: iso };
    setPosts((all) => all.map((p) => (p.id === id ? next : p))); // optimistic
    try {
      await repo.savePost(next);
      const when = formatInZone(iso, settings.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      toast({
        tone: 'success',
        message: `Moved to ${when}`,
        action: { label: 'Undo', run: () => { setPosts((all) => all.map((p) => (p.id === id ? before : p))); void repo.savePost(before); } },
      });
    } catch (e) {
      setPosts((all) => all.map((p) => (p.id === id ? before : p)));
      toast({ tone: 'error', message: `Couldn't move the post. ${(e as Error).message}` });
    }
  }, [posts, repo, settings.timezone, toast]);

  const saveVenture = useCallback(async (v: Venture) => {
    try {
      const saved = await repo.saveVenture(v);
      setVentures((all) => (all.some((x) => x.id === saved.id) ? all.map((x) => (x.id === saved.id ? saved : x)) : [...all, saved]));
    } catch (e) { fail(e); }
  }, [repo, fail]);

  const deleteVenture = useCallback(async (id: string) => {
    try {
      await repo.deleteVenture(id);
      setVentures((all) => all.filter((v) => v.id !== id));
      setPosts((all) => all.map((p) => (p.venture_id === id ? { ...p, venture_id: null } : p)));
    } catch (e) { fail(e); }
  }, [repo, fail]);

  const saveSettings = useCallback(async (s: Settings) => {
    const before = settings;
    setSettings(s);
    try {
      setSettings(await repo.saveSettings(s));
    } catch (e) {
      setSettings(before);
      fail(e);
    }
  }, [repo, settings, fail]);

  const retryPost = useCallback(async (id: string) => {
    setRetrying((s) => new Set(s).add(id));
    try {
      await repo.retryPost(id);
      const snap = await repo.load();
      setPosts(snap.posts);
      setLogs(snap.logs);
      const post = snap.posts.find((p) => p.id === id);
      if (post?.status === 'published') toast({ tone: 'success', message: 'Published. Every platform went through.' });
      else toast({ tone: 'error', message: `Still failing. ${post?.last_error ?? ''}`.trim() });
    } catch (e) {
      toast({ tone: 'error', message: (e as Error).message });
    } finally {
      setRetrying((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  }, [repo, toast]);

  const value = useMemo<AppState>(() => ({
    repo, loading, loadError, ventures, posts, logs, settings, retrying, toasts, toast, dismissToast, refresh,
    savePost, deletePost, reschedule, saveVenture, deleteVenture,
    uploadMedia: (f) => repo.uploadMedia(f), removeMedia: (m) => repo.removeMedia(m),
    saveSettings, retryPost,
  }), [repo, loading, loadError, ventures, posts, logs, settings, retrying, toasts, toast, dismissToast, refresh,
    savePost, deletePost, reschedule, saveVenture, deleteVenture, saveSettings, retryPost]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}
