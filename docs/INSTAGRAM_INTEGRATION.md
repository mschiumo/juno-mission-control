# Instagram integration (Content tab)

Owner-only. Connects the owner's Instagram professional account to the Content
tab so reach, views, follower count, link clicks and per-post performance show
up under **Content → Overview (Instagram)**, and keeps that data fresh with a
daily sync. Uses Meta's **Instagram API with Instagram Login** (Business Login),
which needs no Facebook Page.

## One-time Meta setup (owner)

1. **Switch the Instagram account to a professional account** if it isn't one:
   Instagram app → Settings → Account type and tools → Switch to professional
   account → *Creator* (or Business). Required; personal accounts have no API.
2. **Create the Meta app** at <https://developers.facebook.com/apps> → *Create app*
   → use case **"Manage everything on your Page"** is NOT it — pick
   **"Other" → "Business"** app type, name it (e.g. `Confluence Content`).
3. In the app dashboard → **Add product → Instagram** → *API setup with
   Instagram login*. Then:
   - **Generate access tokens / Add account**: add the owner's Instagram
     account as an **Instagram tester** and accept the invite in Instagram
     (Settings → Apps and websites → Tester invites). With the account added
     here, Standard Access is enough — no App Review.
   - **Business login settings → OAuth redirect URIs**: add
     `https://confluencetrading.app/api/content/instagram/callback`
     (and `http://localhost:3000/api/content/instagram/callback` for local dev).
   - Copy the **Instagram app ID** and **Instagram app secret** shown on that
     page (these are *not* the Meta app ID/secret at the top of the dashboard).
4. **Vercel env vars** (Production + Preview):
   ```
   INSTAGRAM_APP_ID=<Instagram app ID>
   INSTAGRAM_APP_SECRET=<Instagram app secret>
   ```
   `BROKER_SECRET_ENC_KEY` must already be set (it is — the token is sealed
   with the same key as the SnapTrade secrets). Redeploy.
5. **Connect**: Content → Platforms → Instagram → *Connect Instagram*. Approve
   the five permissions (basic, insights, publish, comments, messages — the
   last three are requested now so the generator and DM bot later don't need a
   re-consent). The first sync runs automatically on return.

## What syncs, and when

`/api/cron-jobs/content-instagram-sync` runs daily at 10:00 UTC (also via
*Sync now* on the card and `POST /api/content/instagram/sync`):

| Step | Source | Stored at |
| --- | --- | --- |
| Token refresh (once ≥24h old; new 60-day token each run) | `GET /refresh_access_token` | `content:ig:conn:<userId>` (sealed) |
| Profile counters (followers, following, posts) | `GET /me` | today's row in `content:ig:daily:<userId>` |
| Account insights for the last 3 UTC days (reach, views, profile views, engaged accounts, interactions, likes, comments, shares, saves, replies, follows, website clicks, profile-link taps) | `GET /me/insights?period=day&metric_type=total_value` | per-day rows in `content:ig:daily:<userId>` |
| 25 most recent posts + per-post insights (views, reach, likes, comments, saved, shares, interactions) | `GET /me/media`, `GET /<id>/insights` | `content:ig:media:<userId>` (merged, max 100) |

Three days are re-fetched every run because Meta's insight data can lag up to
48 hours. `impressions` is deprecated on v22+; `views` is used instead.

## Failure modes

- **Token dies** (owner changed password, removed the app, or the token went
  60 days without a refresh): Meta returns OAuthException 190. The connection
  is flagged `needsReconnect`, the card shows **Reconnect**, the cron skips the
  account instead of failing daily, and the last-synced numbers stay visible.
- **A metric the account can't report** (e.g. `website_clicks` with no website
  on the profile): that group is skipped for the day; the core group still saves.
- **A post rejects `views`** (posts from before July 2024): the sync retries
  that post with the reach-only metric set.
- **Env vars missing**: the card says "Not configured" and Connect is disabled.

## Endpoints (all `requireOwner`)

| Route | Purpose |
| --- | --- |
| `GET /api/content/instagram/auth` | Start Business Login (CSRF state in Redis, 10 min) |
| `GET /api/content/instagram/callback` | Code → short token → long token → profile → save; redirects to Content → Platforms with `?instagram=connected|denied|error` |
| `GET /api/content/instagram/status` | Connection state (never the token) |
| `DELETE /api/content/instagram/status` | Disconnect and drop cached data |
| `POST /api/content/instagram/sync` | Run the sync now |
| `GET /api/content/instagram/metrics?days=30` | Daily rows, media, 7-day summary |

Code: `lib/content/instagram.ts` (API client), `lib/content/instagram-sync.ts`,
`lib/content/instagram-metrics.ts` (pure summaries), `lib/db/content-instagram.ts`
(Redis), `components/content/InstagramPlatformCard.tsx`,
`components/content/InstagramOverview.tsx`.
