# Getting started with SoundWave Social Post

SoundWave Social Post runs on your own computer and opens in your web browser. It plans and auto-publishes posts to Instagram, TikTok and Facebook Pages, and shows when your posts and followers are most active. Your logins and posts are stored only on this computer.

## If you were given a ready-to-run copy

Someone may have set SoundWave up for you, with a `runtime` folder and the app keys already inside. If so, you can skip steps 1 and most of step 3:

1. Unzip the folder and move it somewhere permanent, such as Documents.
2. Double-click **Start SoundWave.command**. The first time, right-click it and choose **Open**, as described in step 2 below.
3. In SoundWave, go to **Accounts** and click **Connect with Facebook** and **Connect TikTok**, then sign in with **your own** accounts.
   - For TikTok, after you approve you land on a web address. Copy it from the browser bar, paste it back into SoundWave and click **Finish**.
   - If Facebook or TikTok says the app isn't available to you, ask the person who shared it to add you as a tester. They know how.
4. Optional: add your posts to your calendar (see "Your calendar" below).

That's it. The rest of this guide is for setting things up from scratch.

## 1. Install Node.js (one time)

SoundWave needs **Node.js 22.13 or newer**.

1. Go to <https://nodejs.org> and download the **LTS** installer for your computer.
2. Run the installer and accept the defaults.

Already have it? You can check by opening Terminal (Mac) or Command Prompt (Windows) and typing `node -v`. Anything from v22.13 upward works.

## 2. Start SoundWave

Unzip the folder you were sent and put it somewhere permanent, such as Documents.

- **Mac:** double-click **Start SoundWave.command**.
  The first time, macOS may say it can't verify the developer. If so, right-click the file, choose **Open**, then **Open** again. If there's no Open button, go to **System Settings → Privacy & Security** and click **Open Anyway**.
- **Windows:** double-click **Start SoundWave.bat**.
  If Windows shows "Windows protected your PC", click **More info → Run anyway**.

A small window opens and SoundWave appears in your browser at <http://localhost:4747>.

**Keep that small window open.** Scheduled posts only go out while SoundWave is running and the computer is awake. To stop SoundWave, close the window or press Ctrl+C in it.

## 3. Connect your accounts

Each platform needs a free developer app that **you** own. SoundWave talks to Meta and TikTok directly through it, and no third-party service is involved. You do this once per platform. Connect only the platforms you use, whenever you're ready.

Every key goes into SoundWave through **Accounts → App keys**. You never need to edit a file.

### Instagram and Facebook (Meta)

You'll need an Instagram **Professional** account (Business or Creator) linked to a Facebook Page.

1. Go to <https://developers.facebook.com/apps> and create an app of type **Business**.
2. Add the **Facebook Login** product (or Facebook Login for Business) and the **Instagram Graph API**.
3. In **Facebook Login → Settings**, add this Valid OAuth Redirect URI:
   `http://localhost:4747/auth/meta/callback`
4. In **Settings → Basic**, copy the **App ID** and **App Secret**.
5. In SoundWave, open **Accounts → App keys**, paste them in and click **Save**.
6. Click **Connect with Facebook** and choose your Pages. Their linked Instagram accounts come in automatically.

Leave the Meta app in **Development mode**. As the app's admin, you can use it on your own Pages and Instagram accounts without Meta's App Review.

**Instagram and uploaded files:** Instagram fetches photos and videos from a public web address. Posting media with an `https://` link always works. To post files you upload from your computer to Instagram, you also need a public address for SoundWave's uploads folder. That's an advanced, optional setup described in the README. Facebook and TikTok accept uploaded files directly.

### TikTok

1. Go to <https://developers.tiktok.com/apps> and create an app.
2. Add **Login Kit**, **Content Posting API** (turn on Direct Post) and the **Display API**.
3. Request these scopes: `user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`, `video.publish`.
4. Register a **redirect URI**. TikTok requires an `https://` address on a website you control, for example `https://yourbrand.com/tiktok-callback`. The page doesn't need to exist.
5. In **Sandbox**, add your TikTok account as a target user.
6. In SoundWave, open **Accounts → App keys** and paste the **Client key**, **Client secret** and that exact **Redirect URI**, then **Save**.
7. Click **Connect TikTok** and approve. TikTok sends you to your redirect address. Copy the full address from the browser bar, paste it back into SoundWave and click **Finish**.

Until TikTok approves your app in its audit, videos can only be posted as **Only me**. You can make them public afterwards in the TikTok app.

## 4. Use it

- **Home:** what's going out this week, what needs attention, and the best upcoming times to post.
- **Planner:** calendar view. Click a day to schedule a post.
- **Insights:** click **Sync data** to see when your posts perform best. Add your follower activity from the Instagram app or TikTok Studio to see when your audience is online.

## Your calendar

On the **Planner** (or **Home → This week**), click **Add to calendar**:

- **Apple Calendar:** click **Subscribe**. When Calendar asks for a location, choose **On My Mac**. Posts then stay up to date while SoundWave is running.
- **Outlook desktop app:** copy the link and subscribe to it as an internet calendar.
- **Google Calendar:** download the file and import it in Google Calendar under **Settings → Import & export**. This is a one-time copy, because Google can't reach a calendar on your own computer. Import again after big changes.

## Troubleshooting

- **"Port 4747 is already in use":** SoundWave is probably already running, so just open <http://localhost:4747>. To run it on another port, add a line `PORT=4800` to the `.env` file in the SoundWave folder. You'd also need to change the redirect URIs in your Meta and TikTok apps to use that port.
- **"needs Node.js 22.13 or newer":** install the current LTS version from <https://nodejs.org>.
- **A post failed:** open it from **Home → Needs attention** to see the platform's error message, fix the issue, then retry it.
- **Moving to a new computer:** copy the whole SoundWave folder. The `data` folder holds your accounts and posts, and `.env` holds your keys. Treat both like passwords and never send them to anyone.
