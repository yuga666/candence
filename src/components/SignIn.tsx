import { useState } from 'react';
import { Mail } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Button } from './ui';

export function SignIn() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!supabase || !email.trim()) return;
    setState('sending');
    setError(null);
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: location.origin } });
    if (error) { setError(error.message); setState('idle'); } else setState('sent');
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-8" />
          <span className="text-lg font-semibold tracking-tight">Cadence</span>
        </div>
        {state === 'sent' ? (
          <div className="card p-6">
            <Mail className="mb-3 size-5 text-accent" />
            <h1 className="text-base font-semibold">Check your email</h1>
            <p className="mt-1 text-sm text-muted">We sent a sign-in link to <span className="text-fg">{email}</span>. Open it on this device to continue.</p>
            <button className="mt-4 text-xs text-muted hover:text-fg" onClick={() => setState('idle')}>Use a different email</button>
          </div>
        ) : (
          <form className="card p-6" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <h1 className="text-base font-semibold">Sign in to your marketing HQ</h1>
            <p className="mt-1 text-sm text-muted">We'll email you a one-time link. No password needed.</p>
            <label className="label mt-5" htmlFor="email">Email</label>
            <input id="email" type="email" required autoFocus autoComplete="email" className="field" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            {error && <p className="mt-2 text-xs text-st-failed">{error}</p>}
            <Button type="submit" variant="primary" className="mt-4 w-full" loading={state === 'sending'}>Email me a sign-in link</Button>
          </form>
        )}
      </div>
    </div>
  );
}
