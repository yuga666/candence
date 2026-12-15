# Cadence: Marketing Tracker & Social Auto-Scheduler

A personal, dark-mode command center for planning, scheduling and auto-publishing social posts.
React (Vite) + TypeScript + Tailwind + Lucide on the front, Supabase for data and media,
and a Netlify Scheduled Function that publishes due posts every 5 minutes.

## Try it in 30 seconds (no accounts needed)

```bash
npm install
npm run dev      # http://localhost:5173
```

With no Supabase keys set, the app runs in **Local Demo** mode: sample ventures and posts are
saved in your browser, and a built-in mock publisher runs every 15 seconds. A "Launch countdown"
post auto-publishes 2 minutes after first load, and "Teaser #2" sits in the retry queue
(captions containing `#fail` always fail in Mock Mode, so you can test retries).

## Folder structure

```
.
├── netlify.toml                      # build, functions dir, SPA redirect, security headers
├── netlify/
│   ├── functions/
│   │   ├── auto-publisher.ts         # Scheduled Function, cron */5 * * * * (UTC)
│   │   └── retry-post.ts             # POST /api/retry-post  ("Retry now" button)
│   └── lib/supabase-store.ts         # Supabase implementation of the publisher store
├── shared/                           # Pure, tested logic used by BOTH browser and functions
│   ├── types.ts
│   ├── time.ts                       # local time zone <-> UTC (DST-safe), drag-drop rescheduling
│   ├── platforms.ts                  # per-platform limits, X link weighting, validation
│   ├── utm.ts                        # UTM link builder
│   └── publisher/
│       ├── adapter.ts                # publishToSocials(): webhook | ayrshare | mock
│       └── runner.ts                 # claim due posts -> publish -> record logs
├── supabase/schema.sql               # tables, RLS, claim function, storage bucket + policies
├── src/
│   ├── App.tsx                       # shell, sidebar / mobile tab bar, auth gate
│   ├── lib/
│   │   ├── store.tsx                 # React context: data + optimistic actions + toasts
│   │   ├── calendar.ts               # month/week grids, filters, grouping
│   │   ├── supabase.ts
│   │   └── repo/                     # supabaseRepo.ts (real) and localRepo.ts (demo)
│   └── components/
│       ├── Calendar.tsx              # Month / Week / List, drag-and-drop (dnd-kit, touch-friendly)
│       ├── FilterBar.tsx             # Venture / Platform / Status filters
│       ├── Composer.tsx              # post drawer: platforms, per-platform captions, media, time zone, UTM
│       ├── MediaUploader.tsx         # drag-drop upload to Supabase Storage with previews
│       ├── Ventures.tsx              # venture/campaign tracker
│       ├── Activity.tsx              # publish log + retry queue
│       ├── SettingsView.tsx          # Mock Mode, time zone, sign out
│       ├── SignIn.tsx                # email magic link
│       └── ui.tsx                    # buttons, badges, modal, toasts
└── .env.example
```

## Deploy

### 1. Supabase
1. Create a project at supabase.com.
2. **SQL Editor > New query**, paste `supabase/schema.sql`, **Run**. It's safe to re-run.
   It creates `ventures`, `posts`, `publish_logs`, `settings`, Row Level Security, the
   `claim_due_posts()` function and a public `media` storage bucket.
3. **Authentication > URL Configuration**: set Site URL to your Netlify URL (e.g. `https://your-site.netlify.app`).
4. Sign in once from the deployed app (magic link), then **Authentication > Providers > Email**:
   turn off **Allow new users to sign up** so nobody else can create an account.

### 2. Netlify
1. Push this folder to a Git repo and **Add new site > Import an existing project**.
   Build command and publish dir are read from `netlify.toml`.
2. Paste the environment variables below, then deploy.
3. **Functions > auto-publisher** should show a *Scheduled* badge. Click **Run now** to test it immediately.

### Netlify environment variable checklist

Site configuration > Environment variables > Add a variable. Set every one before the first deploy
(VITE_ variables are baked in at build time, so redeploy after changing them).

| Variable | Where to find it | Used by | Required |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Supabase > Project Settings > API > Project URL | Browser | Yes |
| `VITE_SUPABASE_ANON_KEY` | Supabase > Project Settings > API > `anon` public key | Browser | Yes |
| `SUPABASE_URL` | Same value as `VITE_SUPABASE_URL` | Functions | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > Project Settings > API > `service_role` key. **Secret: never prefix with VITE_** | Functions | Yes |
| `SOCIAL_PROVIDER` | `webhook` (Make.com, Outstand, n8n, your own API), `ayrshare`, or `mock` | Functions | Yes |
| `SOCIAL_API_URL` | Your webhook/API endpoint (e.g. Make.com custom webhook URL) | Functions | If `webhook` |
| `SOCIAL_API_KEY` | Ayrshare API key, or the bearer token your webhook expects | Functions | If `ayrshare`; optional for `webhook` |
| `FORCE_MOCK_MODE` | `true` makes every publish a mock, whatever the in-app toggle says | Functions | No (default `false`) |

Mark `SUPABASE_SERVICE_ROLE_KEY` and `SOCIAL_API_KEY` as **Contains secret values** and scope them to **Functions**.

## How publishing works

1. Every 5 minutes (UTC) `auto-publisher` runs. It first fails any post stuck in `publishing`
   for 15+ minutes, then calls `claim_due_posts(10)`, which atomically flips due `scheduled`
   posts to `publishing` (`FOR UPDATE SKIP LOCKED`, so overlapping runs never double-post).
2. For each post it checks the owner's **Mock Mode** (on by default for new accounts) and calls
   `publishToSocials()` with only the platforms that haven't gone out yet.
3. Results are written per platform to `publish_logs` (live URL or error). The post becomes
   `published`, or `failed` with a readable `last_error`. Already-published platforms are kept in
   `published_platforms`, so **Retry now** only re-sends the ones that failed.
4. The UI updates live via Supabase Realtime (plus a 60s fallback poll).

Times: the composer takes a wall-clock time in a chosen IANA time zone and converts it to UTC
before saving (`shared/time.ts`, DST-safe). The calendar renders in your Settings time zone.
Dragging a post to another day keeps its local time of day; dropping on a Week-view hour keeps its minutes.

## Swapping social providers

`shared/publisher/adapter.ts` is the only file that talks to a social API.

**Webhook contract** (`SOCIAL_PROVIDER=webhook`): POST to `SOCIAL_API_URL` with
`Authorization: Bearer $SOCIAL_API_KEY` and body:

```json
{
  "postId": "uuid", "title": "Launch day",
  "platforms": ["x", "linkedin"],
  "captions": { "x": "final text for X with tracked link", "linkedin": "..." },
  "media": [{ "url": "https://...supabase.co/storage/v1/object/public/media/...", "type": "image" }],
  "mediaUrls": ["https://..."]
}
```

Reply with `{ "results": [{ "platform": "x", "ok": true, "url": "https://x.com/..." }, { "platform": "linkedin", "ok": false, "error": "Token expired" }] }`.
Any 2xx without `results` counts as success with no link (handy for Make.com scenarios that answer "Accepted").
Platform ids: `instagram`, `facebook`, `linkedin`, `x`, `tiktok`, `youtube`.

**Ayrshare** (`SOCIAL_PROVIDER=ayrshare`): calls `POST https://api.ayrshare.com/api/post`, groups
platforms that share a caption into one request, maps `x` to `twitter`, and sends YouTube as a Short.

To add another provider, write a function that returns a `Publisher` and add a `case` in `createPublisher()`.

## Tests

```bash
npm test         # 68 tests: time zones/DST, char limits, UTM, adapters, publisher runner, calendar math
npm run build    # type-check + production build
```

## Platform rules enforced in the composer

| Platform | Caption limit | Media |
|---|---|---|
| Instagram | 2,200 | image or video required |
| Facebook | 63,206 | optional |
| LinkedIn | 3,000 | optional |
| X | 280 (each link counts as 23) | optional |
| TikTok | 2,200 | video required |
| YouTube Shorts | 5,000 description, 100 title | video required |

Counts include the UTM-tagged link. Put `{link}` in a caption to place the link yourself.
