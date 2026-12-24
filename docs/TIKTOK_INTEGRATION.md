# TikTok integration (Content tab)

Owner-only. Reads the owner's own TikTok account (profile with follower /
likes / video counts) and their public videos with view, like, comment and
share counts into the Content tab, and counts a new public video toward the
"Posted today" tracker. Same shape as the Threads integration (see
`docs/THREADS_INTEGRATION.md`); separate tokens, separate Redis namespace,
never summed with any other platform.

**What TikTok does not give:** the Display API has no per-day insights for a
personal account. The sync therefore snapshots lifetime totals once a day and
the UI shows growth as the difference between snapshots. "Views gained · 7d"
is null (shown as —) until snapshots a week apart exist; followers, total
likes, video count and the views on videos posted in the last 30 days are
real from the first sync.

## One-time setup on developers.tiktok.com

1. **Register** at developers.tiktok.com with the TikTok account (or log in),
   then **Manage apps → Connect an app**. Name it (e.g. "ConfluenceTrading
   Content"), category Analytics / Tools, platform **Web**.
2. **App details**: Terms of Service URL `https://confluencetrading.app/terms`,
   Privacy Policy URL `https://confluencetrading.app/privacy`, Web/App URL
   `https://confluencetrading.app`. Apps created after Sept 2024 must **verify
   URL ownership** before submitting for review: Verify by **URL prefix**
   (download the signature file TikTok gives you and serve it at the path it
   names) or by **Domain**. Not needed for sandbox testing.
3. **Add products**: **Login Kit** and **Display API** (under Products →
   Add products). Scopes to request: `user.info.basic`, `user.info.profile`,
   `user.info.stats`, `video.list`.
4. **Login Kit → Redirect URI**: `https://confluencetrading.app/api/content/tiktok/callback`.
   Must be https, no query string; `http://localhost` is not accepted, so
   local testing goes through a tunnel or stays against prod.
5. **Sandbox** (so the owner's account works before App Review): in the app,
   **Sandbox → Create sandbox**, enable Login Kit + Display API with the same
   scopes, and add the owner's TikTok account under **Target users** (TikTok
   asks you to log in with that account; up to 10). Sandbox has its own
   **Client key / Client secret** — use *those* while in sandbox, the
   production pair after review.
6. Copy **Client key** and **Client secret** into Vercel Production as
   `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`. Redeploy.
7. In the app: Content → Platforms → **Connect TikTok**. The first sync runs
   on return.
8. Later, for production keys without the sandbox: **Submit for review** with
   a short explanation per scope ("reads my own profile stats and video list
   for a personal analytics dashboard") and a screen recording of the
   connect → dashboard flow.

## What the sync does (daily 10:20 UTC + "Sync now")

| Step | Call | Stored as |
| --- | --- | --- |
| Token | `POST /v2/oauth/token/ grant_type=refresh_token` whenever the 2-hour access token has <5 min left (i.e. every sync). The refresh token **rotates** and the new one is stored at once; a `invalid_grant` because another run rotated first falls back to the newer stored token. | `content:tiktok:conn:<userId>` (both tokens sealed) |
| Profile + stats | `GET /v2/user/info/?fields=…` | today's row in `content:tiktok:daily:<userId>` (followers, likesTotal, videoCount) |
| Videos | `POST /v2/video/list/` × 2 pages (40 newest public videos) | `content:tiktok:videos:<userId>` (max 100, counts replaced per video) |
| Snapshot | sums of view/like/comment/share counts over the cached videos | today's row (videoViews, videoLikes, videoComments, videoShares, videosCounted) |

The posting check (11 PM ET) refreshes the newest 20 videos through the same
token path and counts those whose `create_time` falls on today in ET.

## Failure modes

- **Stats null / warning about `user.info.stats`**: the consent screen did not
  grant the stats scope (the sandbox or app must list it). Reconnect.
- **Reconnect needed**: `access_token_invalid` / HTTP 401 / `invalid_grant`,
  or the 180-day refresh token lapsed (no sync for 180 days). The card shows
  **Reconnect**; the cron skips the account until then.
- **"TikTok rejected the connection" bounce**: redirect URI not registered on
  Login Kit, wrong client key/secret (sandbox vs production pair), the owner's
  account not a sandbox target user, or the state nonce expired (10 minutes).
- **Covers missing**: `cover_image_url` expires after 6 hours; the UI falls
  back to the TikTok mark. Only the newest 40 videos get fresh covers each sync.
- **Growth looks off after a video is deleted or made private**: the cached
  list keeps it until it drops off the 100-video cap, but TikTok's public
  list no longer returns it, so its counts stop updating. Rare for this account.

## Endpoints

- `GET  /api/content/tiktok/auth` → redirects to TikTok Login Kit
- `GET  /api/content/tiktok/callback` → stores the connection, bounces to `/?tab=content&view=platforms&platform=tiktok&tiktok=connected|denied|error`
- `GET  /api/content/tiktok/status` · `DELETE` disconnects (drops cached data)
- `POST /api/content/tiktok/sync` (maxDuration 60)
- `GET  /api/content/tiktok/metrics?days=` → daily snapshots, videos, summary
- `GET  /api/cron-jobs/content-tiktok-sync` (CRON_SECRET, maxDuration 120)
