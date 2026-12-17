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
│   │   ├── retry-post.ts             # POST /api/retry-post  ("Retry now" button)
│   │   ├── oauth-start.ts            # POST /api/oauth/start  -> platform consent URL
│   │   └── oauth-callback.ts         # GET  /api/oauth/callback/:platform (code exchange)
│   └── lib/                          # Supabase store, OAuth storage, per-user publisher
├── shared/                           # Pure, tested logic used by BOTH browser and functions
│   ├── types.ts
│   ├── time.ts                       # local time zone <-> UTC (DST-safe), drag-drop rescheduling
│   ├── platforms.ts                  # per-platform limits, X link weighting, validation
│   ├── utm.ts                        # UTM link builder
│   ├── oauth/                        # server-only: providers + scopes, PKCE, AES-GCM vault, connect flow, refresh
│   └── publisher/
│       ├── direct.ts                 # official APIs: X, LinkedIn, Facebook, Instagram, TikTok, YouTube
│       ├── adapter.ts                # webhook | ayrshare | mock
│       ├── select.ts                 # picks direct / third party / mock per user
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
│       ├── Connections.tsx           # connect / disconnect social accounts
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
| `SOCIAL_PROVIDER` | `direct` (default: official APIs, your own OAuth apps), `webhook`, `ayrshare`, or `mock` | Functions | No |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. Encrypts every OAuth token at rest. **Secret** | Functions | If `direct` |
| `FACEBOOK_PAGE_ID` | Only if you share several Pages: the one to post to | Functions | No |
| `APP_URL` | Your site URL, e.g. `https://your-site.netlify.app` (defaults to Netlify's `URL`) | Functions | Recommended |
| `<P>_CLIENT_ID` / `<P>_CLIENT_SECRET` | One pair per platform you use: `X_`, `LINKEDIN_`, `FACEBOOK_`, `INSTAGRAM_`, `TIKTOK_`, `YOUTUBE_`. See below. **Secrets** | Functions | Per platform |
| `SOCIAL_API_URL` | Your webhook/API endpoint (e.g. Make.com custom webhook URL) | Functions | If `webhook` |
| `SOCIAL_API_KEY` | Ayrshare API key, or the bearer token your webhook expects | Functions | If `ayrshare`; optional for `webhook` |
| `FORCE_MOCK_MODE` | `true` makes every publish a mock, whatever the in-app toggle says | Functions | No (default `false`) |

Mark `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY`, every `*_CLIENT_SECRET` and `SOCIAL_API_KEY` as **Contains secret values** and scope them to **Functions**.

## Connecting social accounts (OAuth)

**Settings > Connected accounts > Connect** sends you to each platform's own consent screen.
Nothing is pasted by hand and no password ever touches Cadence.

Security model:
- **Official OAuth 2.0 authorization-code flow**, server-side, with **PKCE (S256)** on X and YouTube
  (the platforms that support it for web apps) and a single-use, 10-minute, hashed `state` on all of them.
- **Least-privilege scopes**: only what publishing needs (table below). No read access to DMs, analytics or followers.
- **Tokens never reach the browser.** The code exchange happens in a Netlify function. Tokens are
  **AES-256-GCM encrypted** with `TOKEN_ENCRYPTION_KEY` (kept only in Netlify) and bound to their
  owner + platform, so a copied row can't be decrypted as someone else's.
- **Database lock-down**: `social_connections` has RLS, and the browser role can't select the token
  columns or write at all (only read its own account names and disconnect). `oauth_states` is server-only.
- **Refresh**: tokens are refreshed shortly before they expire (Instagram a week early). If a refresh
  fails the connection is marked *expired* and the post fails with "Reconnect it in Settings".
- **Login-CSRF protection**: the flow only completes in the browser that started it (an HttpOnly,
  Secure, host-only cookie whose hash is stored with the state).
- Token refreshes use compare-and-swap updates, so parallel runs or a Disconnect mid-refresh can't
  overwrite newer tokens or bring a removed account back. Only a 400/401 from the platform marks a
  connection expired; outages just retry on the next run.
- Redirects always come back to your own `/settings`, never to a URL from the request.

Create one developer app per platform. Redirect URI for every platform:
`https://<your site>/api/oauth/callback/<platform>` (`x`, `linkedin`, `facebook`, `instagram`, `tiktok`, `youtube`).

| Platform | Where | Scopes requested | Notes |
|---|---|---|---|
| X | developer.x.com > Project > App > User authentication: **Web App (confidential)**, Read and write | `tweet.read tweet.write users.read offline.access` | Text posts. Paid API tier needed for posting volume. |
| LinkedIn | linkedin.com/developers > app > Products: **Share on LinkedIn** + **Sign In with LinkedIn using OpenID Connect** | `openid profile w_member_social` | Text posts to your personal profile. Tokens last 60 days; reconnect when Settings says so. |
| Facebook | developers.facebook.com > app (Business) > **Facebook Login for Business** | `pages_show_list pages_read_engagement pages_manage_posts` | Tick one Page (or set `FACEBOOK_PAGE_ID` if you share several). One photo or video per post. Uses a non-expiring Page token; your user token isn't kept. |
| Instagram | Same Meta app > **Instagram API with Instagram Login** (Business/Creator account) | `instagram_business_basic instagram_business_content_publish` | Photo (JPEG only), Reel, or carousel (up to 10). Media must be a public URL (the Supabase `media` bucket is). |
| TikTok | developers.tiktok.com > app > Login Kit + **Content Posting API (Direct Post)** | `user.info.basic video.publish` | Verify your Supabase storage URL prefix in the TikTok portal (PULL_FROM_URL). Until TikTok audits the app, posts are private. |
| YouTube | console.cloud.google.com > enable **YouTube Data API v3** > OAuth client (Web) | `youtube.upload` | Shorts upload, only from your Supabase `media` bucket. Keep videos small: scheduled functions have ~30 s. |

Meta and TikTok require app review before anyone but the app's own admins/testers can connect.
For your own accounts, add yourself as a tester and it works straight away.

## How publishing works

1. Every 5 minutes (UTC) `auto-publisher` runs. It first fails any post stuck in `publishing`
   for 15+ minutes, then calls `claim_due_posts(10)`, which atomically flips due `scheduled`
   posts to `publishing` (`FOR UPDATE SKIP LOCKED`, so overlapping runs never double-post).
2. For each post it checks the owner's **Mock Mode** (on by default for new accounts) and publishes
   only the platforms that haven't gone out yet, with that owner's own connected accounts
   (`shared/publisher/direct.ts`), or the webhook/Ayrshare provider if you chose one.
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
