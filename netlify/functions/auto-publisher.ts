// Netlify Scheduled Function: every 5 minutes (UTC), publish every post with
// status = 'scheduled' and scheduled_at <= now().
// Test it without waiting: Netlify UI > Functions > auto-publisher > "Run now",
// or locally with `netlify functions:invoke auto-publisher`.

import type { Config } from '@netlify/functions';
import { runPublisher } from '../../shared/publisher/runner';
import { createPublisher, mockPublisher } from '../../shared/publisher/adapter';
import { SupabaseStore, adminClient, isForceMock } from '../lib/supabase-store';

export default async (req: Request) => {
  const startedAt = Date.now();
  let nextRun: string | undefined;
  try {
    nextRun = ((await req.json()) as { next_run?: string })?.next_run;
  } catch {
    /* invoked manually without a body */
  }

  try {
    const summary = await runPublisher({
      store: new SupabaseStore(adminClient()),
      forceMock: isForceMock(),
      getPublisher: (mock) => (mock ? mockPublisher() : createPublisher(process.env)),
    });
    console.log(JSON.stringify({ msg: 'auto-publisher done', ms: Date.now() - startedAt, nextRun, ...summary }));
  } catch (e) {
    // Database/config errors. Per-post publishing errors are recorded on the post, not thrown.
    console.error('auto-publisher failed:', (e as Error).message);
    throw e;
  }
};

export const config: Config = {
  schedule: '*/5 * * * *',
};
