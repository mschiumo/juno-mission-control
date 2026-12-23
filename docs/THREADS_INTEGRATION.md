# Threads integration (Content tab)

Owner-only. Reads the owner's own Threads profile, daily profile insights and
recent posts with per-post insights into the Content tab. Same shape as the
Instagram integration (see `docs/INSTAGRAM_INTEGRATION.md`); separate token,
separate Redis namespace, never summed with any other platform.

## One-time setup in the Meta App Dashboard

Threads is a *use case* on the same Meta app as Instagram, but it has **its
own app id and secret**.

1. App Dashboard → **Use cases** → add **Threads API** (if not there yet) and
   customize it to include the permissions `threads_basic`,
   `threads_manage_insights`, `threads_content_publish`,
   `threads_read_replies`, `threads_manage_replies`.
2. **Use cases → Access the Threads API → Customize → Settings**: copy
   **Threads app ID** and **Threads app secret** (*not* the Meta App ID /
   secret on App settings → Basic; Threads rejects those with "No app ID was
   sent" / "Invalid client_secret") into Vercel Production as `THREADS_APP_ID` and
   `THREADS_APP_SECRET`. Redeploy.
3. **Use cases → Access the Threads API → Customize → Settings**: fill in
   - **Redirect Callback URLs**: `https://confluencetrading.app/api/content/threads/callback`
     (for local work also `http://localhost:7900/api/content/threads/callback`)
   - **Uninstall Callback URL**: `https://confluencetrading.app/api/content/threads/uninstall`
   - **Delete Callback URL**: `https://confluencetrading.app/api/content/threads/delete`
   Both callbacks verify Meta's `signed_request` with the Threads app secret;
   uninstall flags the connection for reconnect, delete wipes its cached data.
4. **App roles → Roles → Add people → Threads Tester**: invite the owner's
   Threads account, then accept it on threads.com → Settings → Account →
   **Website permissions**. Without the accepted tester role the consent
   screen refuses the permissions until App Review.
5. In the app: Content → Platforms → **Connect Threads**. The first sync runs
   on return.

## What the sync does (daily 10:10 UTC + "Sync now")

| Step | Call | Stored as |
| --- | --- | --- |
| Token | `GET /refresh_access_token?grant_type=th_refresh_token` once the token is ≥24h old (60-day lease each time) | `content:threads:conn:<userId>` (sealed) |
| Profile + followers | `GET /me`, `GET /{id}/threads_insights?metric=followers_count` | today's row in `content:threads:daily:<userId>` |
| Profile insights | `GET /{id}/threads_insights?metric=views,likes,replies,reposts,quotes,clicks&since&until` for the last 3 UTC days | per-day rows |
| Posts | `GET /me/threads` (25) + `GET /{media}/insights?metric=views,likes,replies,reposts,quotes,shares` | `content:threads:media:<userId>` (max 100, merged) |

Non-fatal problems are kept as `lastSyncWarnings` and shown on the card.

## Failure modes

- **Permission refused on insights** (#10 / #2xx): the consent screen did not
  grant `threads_manage_insights`. Press **Reconnect** and approve all
  permissions; the account must have accepted the Threads tester invite.
- **Expired / revoked token**: the API answers code 190 or 401, or the stored
  expiry has passed (tokens not refreshed for 60 days die for good). The
  card shows **Reconnect**; the cron skips the account until then.
- **"Threads rejected the connection" bounce**: redirect URL not registered,
  wrong app id/secret (Meta's instead of Threads'), or the state nonce
  expired (10 minutes).
- **Posts show no views**: `views` and `shares` are marked "in development" by
  Meta; the ranking falls back to likes + replies + reposts.

## Endpoints

- `GET  /api/content/threads/auth` → redirects to threads.com consent
- `GET  /api/content/threads/callback` → stores the connection, bounces to `/?tab=content&view=platforms&platform=threads&threads=connected|denied|error`
- `GET  /api/content/threads/status` · `DELETE` disconnects (drops cached data)
- `POST /api/content/threads/sync` (maxDuration 60)
- `GET  /api/content/threads/metrics?days=` → daily rows, media, summary
- `GET  /api/cron-jobs/content-threads-sync` (CRON_SECRET, maxDuration 120)
- `POST /api/content/threads/uninstall` · `POST /api/content/threads/delete` (Meta callbacks, signed_request-authenticated, no session)
