import { Database, FlaskConical, Globe, HardDrive, LogOut, RotateCcw } from 'lucide-react';
import { browserTimezone } from '../../shared/time';
import { useApp } from '../lib/store';
import { resetLocalDemo } from '../lib/repo/localRepo';
import { supabase } from '../lib/supabase';
import { Button, Toggle } from './ui';
import { Connections } from './Connections';

function timezones(current?: string): string[] {
  let all: string[] = [];
  try { all = (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { /* old browser */ }
  return [...new Set([current, browserTimezone(), 'UTC', ...all].filter(Boolean) as string[])].sort();
}

export function SettingsView({ email }: { email?: string }) {
  const { settings, saveSettings, repo, toast } = useApp();
  const local = repo.kind === 'local';
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-8">
      <h1 className="mb-6 text-lg font-semibold">Settings</h1>

      <Connections />

      <section className="card mb-4 p-5">
        <div className="flex items-start gap-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-st-publishing/15 text-st-publishing"><FlaskConical className="size-4" /></div>
          <div className="flex-1">
            <h2 className="text-sm font-semibold">Mock Mode</h2>
            <p className="mt-1 text-sm text-muted">
              Scheduled posts go through the full publish flow, but nothing is sent to your social accounts and no API calls are used.
              Add <code className="text-fg">#fail</code> to a caption to test the retry queue.
            </p>
            {local && <p className="mt-2 text-xs text-faint">Always on in Local Demo. Connect Supabase and Netlify to publish for real.</p>}
            {!local && !settings.mock_mode && <p className="mt-2 text-xs text-st-publishing">Live: scheduled posts will publish to your real accounts.</p>}
          </div>
          <Toggle label="Mock Mode" checked={settings.mock_mode || local} onChange={(v) => {
            if (local) return;
            void saveSettings({ ...settings, mock_mode: v }).then(() =>
              toast({ tone: 'success', message: v ? 'Mock Mode on. Nothing will be posted for real.' : 'Mock Mode off. Scheduled posts will go live.' }));
          }} />
        </div>
      </section>

      <section className="card mb-4 p-5">
        <div className="flex items-start gap-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-muted"><Globe className="size-4" /></div>
          <div className="flex-1">
            <h2 className="text-sm font-semibold">Time zone</h2>
            <p className="mt-1 text-sm text-muted">The calendar shows times in this zone. New posts use it by default. Everything is stored in UTC.</p>
            <select className="field mt-3 max-w-xs" value={settings.timezone} onChange={(e) => void saveSettings({ ...settings, timezone: e.target.value })}>
              {timezones(settings.timezone).map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
            </select>
            {settings.timezone !== browserTimezone() && (
              <button className="mt-2 block text-xs text-accent hover:text-accent-hover" onClick={() => void saveSettings({ ...settings, timezone: browserTimezone() })}>
                Use this device's zone ({browserTimezone()})
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="card p-5">
        <div className="flex items-start gap-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-muted">{local ? <HardDrive className="size-4" /> : <Database className="size-4" />}</div>
          <div className="flex-1">
            <h2 className="text-sm font-semibold">{local ? 'Local Demo' : 'Connected to Supabase'}</h2>
            <p className="mt-1 text-sm text-muted">
              {local
                ? 'Your posts are saved in this browser only. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to sync across devices and auto-publish from Netlify.'
                : `Signed in as ${email ?? 'you'}. Posts sync across your devices and publish from Netlify every 5 minutes.`}
            </p>
            <div className="mt-3">
              {local ? (
                <Button size="sm" variant="danger" icon={<RotateCcw className="size-3.5" />} onClick={() => { resetLocalDemo(); location.reload(); }}>Reset demo data</Button>
              ) : (
                <Button size="sm" icon={<LogOut className="size-3.5" />} onClick={() => void supabase?.auth.signOut()}>Sign out</Button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
