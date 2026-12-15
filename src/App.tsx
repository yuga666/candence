import { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Activity, CalendarDays, FlaskConical, Layers, LoaderCircle, Plus, Settings } from 'lucide-react';
import { supabase } from './lib/supabase';
import { supabaseRepo } from './lib/repo/supabaseRepo';
import { localRepo } from './lib/repo/localRepo';
import { AppProvider, useApp } from './lib/store';
import type { Filters } from './lib/calendar';
import { CalendarView, type ComposerSeed } from './components/Calendar';
import { Composer } from './components/Composer';
import { VenturesView } from './components/Ventures';
import { ActivityView } from './components/Activity';
import { SettingsView } from './components/SettingsView';
import { SignIn } from './components/SignIn';
import { Button, Toasts, cx } from './components/ui';

type View = 'calendar' | 'ventures' | 'activity' | 'settings';
const VIEWS: View[] = ['calendar', 'ventures', 'activity', 'settings'];

function useHashView(): [View, (v: View) => void] {
  const read = () => (VIEWS.find((v) => location.hash === `#/${v}`) ?? 'calendar');
  const [view, setView] = useState<View>(read);
  useEffect(() => {
    const on = () => setView(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [view, (v) => { location.hash = `/${v}`; }];
}

function Shell({ email }: { email?: string }) {
  const { loading, loadError, posts, settings, repo, refresh } = useApp();
  const [view, setView] = useHashView();
  const [composer, setComposer] = useState<ComposerSeed | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const failed = posts.filter((p) => p.status === 'failed').length;
  const mock = settings.mock_mode || repo.kind === 'local';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (composer || e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      if (e.key === 'n' || e.key === 'c') { e.preventDefault(); setComposer({}); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [composer]);

  const nav: Array<{ id: View; label: string; icon: typeof CalendarDays; badge?: number }> = [
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'ventures', label: 'Ventures', icon: Layers },
    { id: 'activity', label: 'Activity', icon: Activity, badge: failed },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-line bg-surface md:flex">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="font-semibold tracking-tight">Cadence</span>
        </div>
        <div className="px-3 pb-3">
          <Button variant="primary" className="w-full" icon={<Plus className="size-4" />} onClick={() => setComposer({})}>
            New post <kbd className="ml-auto rounded bg-white/15 px-1.5 font-mono text-[10px]">N</kbd>
          </Button>
        </div>
        <nav className="flex-1 space-y-0.5 px-2">
          {nav.map((n) => (
            <button key={n.id} onClick={() => setView(n.id)} aria-current={view === n.id ? 'page' : undefined}
              className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                view === n.id ? 'bg-surface-3 text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg')}>
              <n.icon className="size-4" />{n.label}
              {!!n.badge && <span className="ml-auto rounded-full bg-st-failed/20 px-1.5 text-[11px] font-medium text-st-failed">{n.badge}</span>}
            </button>
          ))}
        </nav>
        {mock && (
          <button onClick={() => setView('settings')} className="m-3 flex items-center gap-2 rounded-lg border border-st-publishing/30 bg-st-publishing/10 px-3 py-2 text-left text-xs text-st-publishing">
            <FlaskConical className="size-3.5 shrink-0" />
            <span><span className="font-medium">Mock Mode</span><br /><span className="opacity-80">{repo.kind === 'local' ? 'Local demo, nothing posts' : 'Nothing posts for real'}</span></span>
          </button>
        )}
      </aside>

      <main className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        {/* Mobile header */}
        <div className="flex items-center gap-2 border-b border-line px-4 py-3 md:hidden">
          <img src="/favicon.svg" alt="" className="size-6" />
          <span className="font-semibold tracking-tight">Cadence</span>
          {mock && <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-st-publishing/15 px-2 py-0.5 text-[11px] font-medium text-st-publishing"><FlaskConical className="size-3" />Mock</span>}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {loading ? (
            <div className="flex h-full items-center justify-center text-muted"><LoaderCircle className="size-5 animate-spin" /></div>
          ) : loadError ? (
            <div className="mx-auto max-w-md p-8 text-center">
              <p className="text-sm font-medium">Couldn't load your posts</p>
              <p className="mt-1 text-sm text-muted">{loadError}</p>
              <p className="mt-1 text-xs text-faint">Check that you ran supabase/schema.sql and that your Supabase keys are correct.</p>
              <Button className="mt-4" onClick={() => void refresh()}>Try again</Button>
            </div>
          ) : view === 'calendar' ? (
            <CalendarView filters={filters} setFilters={setFilters} onOpen={setComposer} />
          ) : view === 'ventures' ? (
            <VenturesView onShowInCalendar={(id) => { setFilters({ ventureIds: [id] }); setView('calendar'); }} />
          ) : view === 'activity' ? (
            <ActivityView onOpen={(post) => setComposer({ post })} />
          ) : (
            <SettingsView email={email} />
          )}
        </div>
      </main>

      {/* Mobile tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {nav.slice(0, 2).map((n) => <TabButton key={n.id} {...n} active={view === n.id} onClick={() => setView(n.id)} />)}
        <div className="flex items-center justify-center">
          <button onClick={() => setComposer({})} aria-label="New post" className="flex size-11 -translate-y-3 items-center justify-center rounded-full bg-accent text-white shadow-lg shadow-accent/30">
            <Plus className="size-5" />
          </button>
        </div>
        {nav.slice(2).map((n) => <TabButton key={n.id} {...n} active={view === n.id} onClick={() => setView(n.id)} />)}
      </nav>

      {composer && <Composer key={composer.post?.id ?? composer.localStart ?? 'new'} seed={composer} onClose={() => setComposer(null)} />}
      <Toasts />
    </div>
  );
}

function TabButton({ label, icon: Icon, badge, active, onClick }: { label: string; icon: typeof CalendarDays; badge?: number; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cx('relative flex flex-col items-center gap-0.5 py-2 text-[10px]', active ? 'text-fg' : 'text-faint')}>
      <Icon className="size-5" />{label}
      {!!badge && <span className="absolute right-[calc(50%-18px)] top-1 size-2 rounded-full bg-st-failed" />}
    </button>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  const repo = useMemo(() => (supabase ? (userId ? supabaseRepo(supabase) : null) : localRepo()), [userId]);

  if (!authReady) return <div className="flex h-full items-center justify-center text-muted"><LoaderCircle className="size-5 animate-spin" /></div>;
  if (!repo) return <SignIn />;
  return (
    <AppProvider key={userId ?? 'local'} repo={repo}>
      <Shell email={session?.user.email} />
    </AppProvider>
  );
}
