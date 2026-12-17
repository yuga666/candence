import { useCallback, useEffect, useState } from 'react';
import { Link2, ShieldCheck } from 'lucide-react';
import type { Platform } from '../../shared/types';
import { PLATFORM_LIST, PLATFORMS } from '../../shared/platforms';
import { useApp } from '../lib/store';
import { connectionStatus, disconnect, listConnections, readConnectParams, startConnect, type ConnectionInfo } from '../lib/connections';
import { Button, PlatformIcon, cx } from './ui';

export function Connections() {
  const { repo, toast } = useApp();
  const local = repo.kind === 'local';
  const [rows, setRows] = useState<ConnectionInfo[]>([]);
  const [busy, setBusy] = useState<Platform | null>(null);

  const load = useCallback(() => {
    if (!local) listConnections().then(setRows).catch((e: Error) => toast({ tone: 'error', message: e.message }));
  }, [local, toast]);

  useEffect(() => {
    load();
    // Coming back from a platform's consent screen.
    const { connected, error } = readConnectParams(location.search);
    if (connected) toast({ tone: 'success', message: `${PLATFORMS[connected].label} connected.` });
    if (error) toast({ tone: 'error', message: error });
    if (connected || error) history.replaceState(null, '', `${location.pathname}${location.hash}`);
  }, [load, toast]);

  const connect = async (p: Platform) => {
    setBusy(p);
    try { await startConnect(p); } catch (e) { toast({ tone: 'error', message: (e as Error).message }); setBusy(null); }
  };
  const remove = async (p: Platform) => {
    setBusy(p);
    try { await disconnect(p); toast({ tone: 'success', message: `${PLATFORMS[p].label} disconnected. Also remove Cadence from that platform's connected apps.` }); load(); }
    catch (e) { toast({ tone: 'error', message: (e as Error).message }); }
    setBusy(null);
  };

  return (
    <section className="card mb-4 p-5">
      <div className="flex items-start gap-4">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-muted"><Link2 className="size-4" /></div>
        <div className="flex-1">
          <h2 className="text-sm font-semibold">Connected accounts</h2>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
            <ShieldCheck className="size-3.5 shrink-0" />
            Official sign-in for each platform. Tokens are encrypted on the server and never reach this browser.
          </p>
          {local ? (
            <p className="mt-2 text-xs text-faint">Available once Supabase and Netlify are set up.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {PLATFORM_LIST.map((meta) => {
                const row = rows.find((r) => r.platform === meta.id);
                const state = connectionStatus(row);
                return (
                  <li key={meta.id} className="flex items-center gap-3 py-2.5">
                    <PlatformIcon platform={meta.id} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm">{meta.label}</div>
                      <div className={cx('truncate text-xs', state === 'expired' ? 'text-st-failed' : 'text-faint')}>
                        {state === 'connected' ? row!.account_name : state === 'expired' ? 'Access expired: reconnect' : 'Not connected'}
                      </div>
                    </div>
                    {state === 'connected' ? (
                      <Button size="sm" variant="ghost" disabled={busy === meta.id} onClick={() => void remove(meta.id)}>Disconnect</Button>
                    ) : (
                      <Button size="sm" disabled={busy === meta.id} onClick={() => void connect(meta.id)}>{state === 'expired' ? 'Reconnect' : 'Connect'}</Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
