import { PLATFORM_IDS, type Platform } from '../../shared/types';
import { supabase } from './supabase';

/** Only the non-secret columns: the browser role can't select the token columns at all. */
export interface ConnectionInfo { platform: Platform; account_name: string; expires_at: string | null; status: 'active' | 'expired' }
export type ConnectionState = 'not_connected' | 'connected' | 'expired';

export function connectionStatus(c: Pick<ConnectionInfo, "status" | "expires_at"> | undefined): ConnectionState {
  if (!c) return 'not_connected';
  return c.status === 'expired' ? 'expired' : 'connected';
}

export function readConnectParams(search: string): { connected: Platform | null; error: string | null } {
  const q = new URLSearchParams(search);
  const c = q.get('connected');
  return { connected: (PLATFORM_IDS as readonly string[]).includes(c ?? '') ? (c as Platform) : null, error: q.get('connect_error') };
}

export async function listConnections(): Promise<ConnectionInfo[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('social_connections').select('platform, account_name, expires_at, status');
  if (error) throw new Error(error.message);
  return (data ?? []) as ConnectionInfo[];
}

export async function startConnect(platform: Platform): Promise<void> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  if (!token) throw new Error('Sign in again, then connect.');
  const res = await fetch('/api/oauth/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ platform }),
  });
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !body.url) throw new Error(body.error ?? `Couldn't start the connection (${res.status}).`);
  location.assign(body.url);
}

export async function disconnect(platform: Platform): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('social_connections').delete().eq('platform', platform);
  if (error) throw new Error(error.message);
}
