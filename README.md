# SoundWave Social Post

A local, self-hosted social media manager for **Instagram**, **TikTok** and **Facebook Pages**. It finds each account's best posting times from its own post history, then schedules and publishes your content. It talks directly to Meta and TikTok through **your own** developer apps. No third-party service, AI or MCP server sits in between, and all analysis runs on your computer.

- **Insights:** pulls recent posts with their likes, comments, shares, saves and reach or views. Shows a day-by-hour heatmap of what performs best for each account.
- **Best times:** the strongest and weakest posting slots for each account, and how formats compare (Reels vs photos, for example). Plan a post for any slot in one click.
- **Follower activity:** when each account's followers are online, shown beside your post results. Best times that line up with it are tagged "followers online". Accounts are optional: the Insights page shows a Connect card for each platform until you link it.
- **Planner:** calendar of drafts, scheduled, published and failed posts.
- **Composer:** per-account previews and character limits, plus best-time shortcuts that fill in the date and time. TikTok settings cover privacy, comments, duets and stitches.
- **Auto-publish:** checks every 30 seconds and publishes due posts **while the app is running**. Each account gets its own status, live link, error and retry.
- **Local data:** everything stays on this computer in `data/soundwave.db` (SQLite) and `data/uploads/`.

## Requirements

- Node.js 22.13 or newer (it uses the built-in `node:sqlite`). No `npm install` needed: there are no dependencies.
- **Instagram:** a Business or Creator account linked to a Facebook Page you manage.
- **TikTok:** a TikTok account, and a TikTok developer app (below).

## 1. Meta app (Instagram + Facebook)

1. Go to <https://developers.facebook.com/apps> and click **Create app**. Choose the **Business** type, or the use cases for managing Pages and Instagram content.
2. Add **Facebook Login** (or **Facebook Login for Business**) and the **Instagram Graph API** ("Instagram API with Facebook Login" in newer dashboards).
3. Under **Facebook Login → Settings → Valid OAuth Redirect URIs**, add `http://localhost:4747/auth/meta/callback`.
4. Under **App settings → Basic**, copy the **App ID** and **App Secret** into `.env`.
5. Leave the app in **Development mode**. As its admin, you can use it on your own accounts without App Review.

Permissions requested: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`, `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`. If you set up Facebook Login for Business, create a *configuration* with these and put its id in `META_LOGIN_CONFIG_ID`.

Accounts you connected before analytics existed need one **Reconnect** to grant `instagram_manage_insights`. Until then, reach and saves come back empty and scoring falls back to likes and comments.

## 2. TikTok app

1. Go to <https://developers.tiktok.com/apps> and create an app.
2. Add **Login Kit**, the **Content Posting API** (turn on Direct Post) and the **Display API**.
3. Request these scopes: `user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`, `video.publish`.
4. Register a **redirect URI**:
   - Try `http://localhost:4747/auth/tiktok/callback` first. If TikTok accepts it, login finishes automatically.
   - If TikTok insists on `https`, register any https page you control and put it in `TIKTOK_REDIRECT_URI`. After you approve, TikTok sends the browser there. Copy the full address from the address bar and paste it under **Accounts → TikTok → Finish**.
5. Under **Sandbox**, add your TikTok account as a target user. Then copy the **Client key** and **Client secret** into `.env`.

**About TikTok's audit:** until TikTok approves your app, every post it publishes is private ("Only me"). That's a TikTok rule, and the app refuses other privacy settings with a clear message. You can make a post public in the TikTok app afterwards, or submit your app for TikTok's audit to post publicly. TikTok posts must be a single video; carousels and photos are not supported yet. Logins last a day and are refreshed automatically for up to a year.

## 3. Run

Double-click **Start SoundWave.command** (Mac) or **Start SoundWave.bat** (Windows), or run:

```bash
npm start
```

It opens <http://localhost:4747> in your browser:

1. **Accounts → App keys:** paste your Meta and TikTok app keys. They are saved to `.env` in this folder and apply right away, with no restart needed.
2. **Accounts:** connect Facebook/Instagram and TikTok.
3. **Insights → Sync data:** pulls up to 150 recent posts per account. It also re-syncs every 6 hours while the app runs.
4. Click **+** next to a best time, or use the best-time chips in **New post**, then **Schedule**.

## Sharing with someone else

### Ready-to-run copy (recommended when you set it up for someone)

The person only double-clicks and signs in with their own accounts. Nothing needs installing.

1. **Your developer apps:** create the Meta and TikTok apps as described above, then enter their keys in **Accounts → App keys** on your own copy.
2. **Give the person access** while your apps are unreviewed (Development mode / Sandbox):
   - **Meta:** App roles → Roles → add their Facebook account as a **Tester**. They accept at developers.facebook.com/requests.
   - **TikTok:** Sandbox → **Target users** → add their TikTok account.
3. **Build the copy:**

   ```bash
   npm run package:ready
   ```

   This creates `dist/SoundWave-Social-Post-<version>-mac-ready.zip` (about 75 MB). It includes this Mac's Node.js, which is universal (Intel and Apple Silicon), and your app keys. It never includes your `data/` folder.
4. Send it to that person only. Anyone with the copy holds your app secret, so treat it like a password.

For a Windows PC, run `npm run package -- --with-keys` and have them install Node.js from nodejs.org, or build the ready copy on a Windows PC.

### Plain copy

```bash
npm run package
```

This builds `dist/SoundWave-Social-Post-<version>.zip` with only the app's own files: no `.env` (keys) and no `data/` folder (account tokens, posts, uploads). The recipient follows **GETTING STARTED.md** inside it and uses their own developer apps.

## Calendar feed

`http://localhost:4747/calendar.ics` lists every scheduled and published post. **Planner → Add to calendar** walks through Apple Calendar (subscribe, stored On My Mac), Outlook (subscribe) and Google Calendar (import a one-time file, because Google can't reach this computer).

## How the best times are calculated

Each post is scored against the account's own typical post: 1.0 is the median post, and 2.0 is twice as good. When most posts have reach or views, the score uses engagement rate, (likes + comments + shares + saves) ÷ reach or views. Otherwise it uses total interactions. Scores are averaged per weekday and hour in your browser's time zone. Slots with only one or two posts are pulled toward 1.0, so a single lucky post doesn't top the list.

The more you post at varied times, the better the results get. Accounts with fewer than 15 posts get a note to treat their times as early signals.

## Follower activity

- **Instagram:** each sync tries to fetch the `online_followers` metric. Meta no longer lists it in its current API reference, and it needs 100+ followers, so it may come back empty. When it does, use **Add follower activity** on the account card and copy the numbers from the Instagram app: *Insights → Total followers → Most active times*. The 8 three-hour bars are enough.
- **TikTok:** TikTok's API doesn't share this, so it's always entered by hand from *TikTok Studio → Analytics → Followers → Follower activity*.
- Only the shape matters, so rough numbers or percentages work. Pick the time zone the platform shows the hours in, and the app converts it to yours.
- Hand-entered data is never overwritten by a sync. Remove it to go back to Instagram's own data.

## Media rules

| | Facebook | Instagram | TikTok |
|---|---|---|---|
| Text only | yes | no | no |
| Images | up to 10 | up to 10 (JPEG) | no |
| Video | 1 | 1 (posted as a Reel), or inside a carousel | exactly 1 |
| Upload from this computer | yes | needs a public URL (see below) | yes (uploaded in chunks) |
| Caption limit | 63,206 | 2,200 | 2,200 |

**Instagram needs public media URLs.** It downloads every file from a public `https://` link. Either paste public URLs, or set `MEDIA_PORT=4748`, point a tunnel at that port only (`cloudflared tunnel --url http://localhost:4748`), and set `PUBLIC_MEDIA_BASE_URL` to the tunnel's address. That port serves your uploads and nothing else. Never tunnel the main port (4747): it holds your account tokens.

## How publishing works

- **Schedule** stores the post, and the scheduler publishes it on time as long as `npm start` is running. If the Mac is asleep or the app is closed, due posts go out the next time it starts.
- **Publish now** sends it immediately.
- If one account fails, the post is marked *partial* or *failed* with the platform's error. **Retry failed** re-sends only to the accounts that failed.
- If the app stops in the middle of publishing, those posts are marked failed rather than retried automatically, so nothing goes out twice.

To keep it running in the background, use `pm2`, a `launchd` agent, or leave a terminal tab open.

## Files

```
Start SoundWave.*  Double-click launchers (Mac .command, Windows .bat); use runtime/ Node.js if present
launch.js          Checks the Node.js version, starts the server, opens the browser
server.js          HTTP server, API routes, static files (listens on 127.0.0.1 only)
src/config.js      .env loading and settings
src/db.js          SQLite schema, migrations and queries
src/meta.js        Meta Graph API: login, Facebook + Instagram publishing, Instagram stats
src/tiktok.js      TikTok: login + token refresh, video stats, chunked video publishing
src/analytics.js   Stats sync and the weekday × hour scoring
src/scheduler.js   Due-post loop and publishing state machine
src/calendar.js    The .ics calendar feed of posts
scripts/package.js Builds the shareable zips in dist/
public/            The web UI (plain HTML/CSS/JS)
data/              Your database and uploads (git-ignored)
```
