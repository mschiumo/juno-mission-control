# Instagram integration (Content tab)

Owner-only. Connects the owner's Instagram professional account to the Content
tab so reach, views, follower count, link clicks and per-post performance show
up under **Content → Overview (Instagram)**, and keeps that data fresh with a
daily sync. Uses Meta's **Instagram API with Unified Login**, the only setup
Meta offers new apps (the Instagram-Login and Facebook-Login variants are
legacy). It needs a business portfolio but no Facebook Page.

## One-time Meta setup (owner)

1. **Switch the Instagram account to a professional account** if it isn't one:
   Instagram app → Settings → Account type and tools → Switch to professional
   account → *Creator* (or Business). Required; personal accounts have no API.
2. **Create the Meta app** at <https://developers.facebook.com/apps> → *Create
   app* → app type **Business**. App ID for ConfluenceTrading: `1839951873878901`
   (app name "Confluence").
3. **Attach a business portfolio.** Dashboard → Instagram → *API setup with
   Unified login* demands one: click **+ Business portfolio**, create a new one
   (name + email). Free; no verification. It becomes the app owner. The
   Instagram account must also be in that portfolio for the login to offer it
   (business.facebook.com → Settings → Accounts → Instagram accounts).
4. On the same page, **Create new configuration** → *Edit permissions* so it
   carries `instagram_basic`, `instagram_manage_insights` (not on by default),
   `instagram_content_publish`, `instagram_manage_comments`,
   `instagram_manage_messages` → *Use this configuration*. Under **Redirect
   URL** add `https://confluencetrading.app/api/content/instagram/callback`
   (and `http://localhost:3000/api/content/instagram/callback` for local dev)
   and save. Note the **Configuration ID**.
5. **Instagram Tester**: App roles → Roles → *Add people* → tick **Instagram
   Tester** (the box only searches Instagram usernames once that role is
   selected) → add the account. Accept at instagram.com → Settings → Website
   permissions → Apps and websites → Tester invites. With the tester in place,
   Standard Access in Development mode is enough — no App Review, no business
   verification (ignore those banners).
6. **Vercel env vars** (Production + Preview):
   ```
   INSTAGRAM_APP_ID=<Meta app ID, App settings → Basic>
   INSTAGRAM_APP_SECRET=<Meta app secret, same page, "Show">
   INSTAGRAM_CONFIG_ID=<Configuration ID from step 4>
   ```
   `BROKER_SECRET_ENC_KEY` must already be set (it is — the token is sealed
   with the same key as the SnapTrade secrets). Redeploy.
7. **Connect**: Content → Platforms → Instagram → *Connect Instagram*. On
   Meta's dialog pick the business portfolio, then the Instagram account, skip
   the ad account, approve the permissions. The first sync runs automatically
   on return.

## What syncs, and when

`/api/cron-jobs/content-instagram-sync` runs daily at 10:00 UTC (also via
*Sync now* on the card and `POST /api/content/instagram/sync`):

| Step | Source | Stored at |
| --- | --- | --- |
| Expiry check (no refresh call exists for this token type) | — | `content:ig:conn:<userId>` (sealed) |
| Profile counters (followers, following, posts) | `GET /<ig-id>` | today's row in `content:ig:daily:<userId>` |
| Account insights for the last 3 UTC days (reach, views, profile views, engaged accounts, interactions, likes, comments, shares, saves, replies, follows, website clicks, profile-link taps) | `GET /<ig-id>/insights?period=day&metric_type=total_value` | per-day rows in `content:ig:daily:<userId>` |
| 25 most recent posts + per-post insights (views, reach, likes, comments, saved, shares, interactions) | `GET /<ig-id>/media`, `GET /<media-id>/insights` | `content:ig:media:<userId>` (merged, max 100) |

Three days are re-fetched every run because Meta's insight data can lag up to
48 hours. `impressions` is deprecated on v22+; `views` is used instead. All
calls go to `graph.facebook.com/v27.0`; the token's `me` is a system user, so
the Instagram account id (from `me/assigned_instagram_accounts`) sits in every
path.

## Failure modes

- **Insights come back empty / "(#10) Application does not have permission
  for this action"** (seen on the first live connect, 2026-12-23): the Unified
  Login *configuration* did not include `instagram_manage_insights`, so the
  token can read the profile and media list but not insights. The sync now
  reads the token's granted scopes via `/debug_token` and shows the exact fix
  on the Platforms card: in App Dashboard → Instagram → API setup with Unified
  login, edit the configuration's permissions to include
  `instagram_manage_insights`, then press **Reconnect** on the card (a new
  consent issues a new token with the added scope). Reconnect keeps the cached
  data; Disconnect wipes it.

- **Token dies** (app removed from the portfolio, account moved to another
  portfolio, or the token passed the expiry set on the configuration): Meta
  returns OAuthException 190, or the sync notices the stored expiry. The connection
  is flagged `needsReconnect`, the card shows **Reconnect**, the cron skips the
  account instead of failing daily, and the last-synced numbers stay visible.
- **A metric the account can't report** (e.g. `website_clicks` with no website
  on the profile): that group is skipped for the day; the core group still saves.
- **A post rejects `views`** (posts from before July 2024): the sync retries
  that post with the reach-only metric set.
- **No account shared at login**: the callback bounces with
  `?instagram=noaccount`; the card explains to retry and pick the account.
- **Env vars missing**: the card says "Not configured" and Connect is disabled.

## Endpoints (all `requireOwner`)

| Route | Purpose |
| --- | --- |
| `GET /api/content/instagram/auth` | Start Unified Login (CSRF state in Redis, 10 min) |
| `GET /api/content/instagram/callback` | Code → system-user token → assigned account → profile → save; redirects to Content → Platforms with `?instagram=connected|denied|noaccount|error` |
| `GET /api/content/instagram/status` | Connection state (never the token) |
| `DELETE /api/content/instagram/status` | Disconnect and drop cached data |
| `POST /api/content/instagram/sync` | Run the sync now |
| `GET /api/content/instagram/metrics?days=30` | Daily rows, media, 7-day summary |

Code: `lib/content/instagram.ts` (API client), `lib/content/instagram-sync.ts`,
`lib/content/instagram-metrics.ts` (pure summaries), `lib/db/content-instagram.ts`
(Redis), `components/content/InstagramPlatformCard.tsx`,
`components/content/InstagramOverview.tsx`.
