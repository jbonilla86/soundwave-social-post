import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, readSettings, saveSettings, ROOT } from './src/config.js';
import * as db from './src/db.js';
import * as meta from './src/meta.js';
import { publishPost, startScheduler } from './src/scheduler.js';
import * as tiktok from './src/tiktok.js';
import { buildCalendar } from './src/calendar.js';
import { syncAll, startSyncLoop, allStats, safeTimeZone, gridFromManual } from './src/analytics.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
};
const LIMITS = { instagram: 2200, facebook: 63206, tiktok: 2200 };
const TIKTOK_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ---------------- helpers ---------------- */

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function redirect(res, location) {
  res.writeHead(302, { location });
  res.end();
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2_000_000) throw new HttpError(413, 'Request body too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
}

function safeJoin(base, rel) {
  const p = path.resolve(base, '.' + path.posix.normalize('/' + rel));
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range && (range[1] || range[2])) { // video seeking
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start); end = Math.min(end, st.size - 1);
      if (start > end) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); res.end(); return; }
      res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}`, 'accept-ranges': 'bytes' });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
}

function serveUpload(req, res, pathname) {
  const file = safeJoin(config.uploadsDir, decodeURIComponent(pathname.slice('/uploads/'.length)));
  if (!file) { res.writeHead(400); res.end(); return; }
  serveFile(req, res, file);
}

/* ---------------- validation ---------------- */

function normalizeMedia(media) {
  if (!Array.isArray(media)) return [];
  return media.slice(0, 10).map((m) => {
    const url = String(m?.url || '').trim();
    const type = m?.type === 'video' ? 'video' : 'image';
    if (url.startsWith('/uploads/')) {
      const file = safeJoin(config.uploadsDir, decodeURIComponent(url.slice('/uploads/'.length)));
      if (!file || !fs.existsSync(file)) throw new HttpError(400, `Uploaded file not found: ${url}`);
    } else if (!/^https:\/\/\S+$/i.test(url)) {
      throw new HttpError(400, `Media URLs must be public https:// links (got "${url.slice(0, 80)}").`);
    }
    return { type, url };
  });
}

function parsePostBody(body, { requireAccounts }) {
  const text = String(body.text ?? '');
  const media = normalizeMedia(body.media);
  const accountIds = [...new Set((body.accountIds || []).map(Number).filter(Number.isInteger))];
  const status = body.status === 'scheduled' ? 'scheduled' : 'draft';
  const tt = body.options?.tiktok || {};
  const options = {
    tiktok: {
      privacy_level: TIKTOK_PRIVACY.includes(tt.privacy_level) ? tt.privacy_level : config.tiktokDefaultPrivacy,
      disable_comment: Boolean(tt.disable_comment),
      disable_duet: Boolean(tt.disable_duet),
      disable_stitch: Boolean(tt.disable_stitch),
    },
  };
  let scheduledAt = null;
  if (body.scheduledAt) {
    const d = new Date(body.scheduledAt);
    if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Invalid date.');
    scheduledAt = d.toISOString();
  }

  const accounts = accountIds.map((id) => {
    const a = db.getAccountWithToken(id);
    if (!a) throw new HttpError(400, `Unknown account ${id}.`);
    return a;
  });

  if (status === 'scheduled' || requireAccounts) {
    if (!accounts.length) throw new HttpError(400, 'Choose at least one account.');
    if (!text.trim() && !media.length) throw new HttpError(400, 'Add some text or media.');
    for (const a of accounts) {
      if (text.length > LIMITS[a.platform]) throw new HttpError(400, `Text is longer than ${a.platform} allows (${LIMITS[a.platform]} characters).`);
      if (a.platform === 'instagram' && !media.length) throw new HttpError(400, `Instagram (@${a.username}) needs at least one image or video.`);
      if (a.platform === 'tiktok' && (media.length !== 1 || media[0].type !== 'video')) {
        throw new HttpError(400, `TikTok (${a.name || a.username}) needs exactly one video.`);
      }
      if (a.platform === 'facebook' && media.length > 1 && media.some((m) => m.type === 'video')) {
        throw new HttpError(400, 'Facebook posts with several items must be images only.');
      }
    }
  }
  if (status === 'scheduled') {
    if (!scheduledAt) throw new HttpError(400, 'Pick a date and time to schedule.');
    if (new Date(scheduledAt).getTime() < Date.now() - 60_000) throw new HttpError(400, 'That time is in the past. Pick a future time or use Publish now.');
  }
  return { text, media, options, accountIds, status, scheduledAt };
}

/* ---------------- routes ---------------- */

const oauthStates = new Map(); // state -> expiry

const routes = [
  ['GET', /^\/api\/status$/, () => ({
    metaConfigured: config.metaConfigured,
    redirectUri: config.redirectUri,
    graphVersion: config.graphVersion,
    publicMediaBaseUrl: config.publicMediaBaseUrl || null,
    tiktokConfigured: config.tiktokConfigured,
    tiktokRedirect: config.tiktokRedirect,
    tiktokPasteBack: config.tiktokRedirect !== config.tiktokLocalCallback,
    tiktokDefaultPrivacy: config.tiktokDefaultPrivacy,
    schedulerIntervalSeconds: Math.round(config.schedulerIntervalMs / 1000),
    now: new Date().toISOString(),
  })],

  ['GET', /^\/api\/settings$/, () => ({ settings: readSettings(), metaRedirect: config.redirectUri, tiktokLocalCallback: config.tiktokLocalCallback })],

  ['PUT', /^\/api\/settings$/, async (req) => {
    const body = await readJson(req);
    try { saveSettings(body.settings); } catch (err) { throw new HttpError(400, err.message); }
    return { ok: true, settings: readSettings() };
  }],

  ['GET', /^\/api\/accounts$/, () => db.listAccounts()],

  ['DELETE', /^\/api\/accounts\/(\d+)$/, (req, [id]) => {
    if (!db.deleteAccount(Number(id))) throw new HttpError(404, 'Account not found.');
    return { ok: true };
  }],

  ['POST', /^\/api\/accounts\/token$/, async (req) => {
    const { token } = await readJson(req);
    if (!token || typeof token !== 'string') throw new HttpError(400, 'Paste a user access token.');
    const userToken = await meta.toLongLivedUserToken(token.trim());
    return meta.importAccounts(userToken);
  }],

  ['GET', /^\/api\/posts$/, (req, _m, url) => db.listPosts({ status: url.searchParams.get('status') || undefined })],

  ['GET', /^\/api\/posts\/(\d+)$/, (req, [id]) => {
    const post = db.getPost(Number(id));
    if (!post) throw new HttpError(404, 'Post not found.');
    return post;
  }],

  ['POST', /^\/api\/posts$/, async (req) => {
    const data = parsePostBody(await readJson(req), { requireAccounts: false });
    return db.getPost(db.createPost(data));
  }],

  ['PUT', /^\/api\/posts\/(\d+)$/, async (req, [id]) => {
    const post = db.getPost(Number(id));
    if (!post) throw new HttpError(404, 'Post not found.');
    if (!['draft', 'scheduled', 'failed'].includes(post.status)) {
      throw new HttpError(409, `A ${post.status} post can't be edited.`);
    }
    const data = parsePostBody(await readJson(req), { requireAccounts: false });
    db.updatePost(post.id, data);
    return db.getPost(post.id);
  }],

  ['DELETE', /^\/api\/posts\/(\d+)$/, (req, [id]) => {
    const post = db.getPost(Number(id));
    if (!post) throw new HttpError(404, 'Post not found.');
    if (post.status === 'publishing') throw new HttpError(409, 'Wait until publishing finishes.');
    db.deletePost(post.id);
    return { ok: true };
  }],

  ['POST', /^\/api\/posts\/(\d+)\/publish$/, async (req, [id]) => {
    const post = db.getPost(Number(id));
    if (!post) throw new HttpError(404, 'Post not found.');
    parsePostBody({ ...post, accountIds: post.targets.map((t) => t.account_id), status: 'draft' }, { requireAccounts: true });
    if (post.status !== 'partial' && post.status !== 'failed') db.setScheduledAt(post.id, new Date().toISOString());
    try {
      return await publishPost(post.id);
    } catch (err) {
      throw new HttpError(409, err.message);
    }
  }],

  ['POST', /^\/api\/uploads$/, async (req, _m, url) => {
    const name = url.searchParams.get('name') || 'file';
    const ext = path.extname(name).toLowerCase();
    const type = IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null;
    if (!type) throw new HttpError(400, 'Upload a .jpg, .png, .webp, .gif, .mp4 or .mov file.');
    const file = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}${ext}`;
    const dest = path.join(config.uploadsDir, file);
    let size = 0;
    const counter = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > config.maxUploadBytes) cb(new HttpError(413, 'File is larger than 1 GB.'));
        else cb(null, chunk);
      },
    });
    try {
      await pipeline(req, counter, fs.createWriteStream(dest));
    } catch (err) {
      fs.rmSync(dest, { force: true });
      throw err instanceof HttpError ? err : new HttpError(400, 'Upload failed.');
    }
    if (!size) { fs.rmSync(dest, { force: true }); throw new HttpError(400, 'The file is empty.'); }
    return { type, url: `/uploads/${file}`, name, size };
  }],

  ['GET', /^\/auth\/tiktok\/start$/, (req, _m, _u, res) => {
    if (!config.tiktokConfigured) return redirect(res, '/#/accounts?error=' + encodeURIComponent('Add your TikTok client key and secret under App keys first.'));
    const state = crypto.randomBytes(16).toString('hex');
    oauthStates.set(state, Date.now() + 15 * 60_000);
    redirect(res, tiktok.loginUrl(state));
  }],

  ['GET', /^\/auth\/tiktok\/callback$/, async (req, _m, url, res) => {
    try {
      await finishTikTokLogin(url.searchParams);
      redirect(res, '/#/accounts?connected=1');
    } catch (err) {
      redirect(res, '/#/accounts?error=' + encodeURIComponent(err.message));
    }
  }],

  // When TikTok redirects to a page other than this app, the address from the browser bar is pasted here.
  ['POST', /^\/api\/accounts\/tiktok\/complete$/, async (req) => {
    const { url: pasted } = await readJson(req);
    let params;
    try { params = new URL(String(pasted || '').trim()).searchParams; } catch { throw new HttpError(400, 'Paste the full address from the browser bar, starting with https://'); }
    try {
      const user = await finishTikTokLogin(params);
      return { ok: true, name: user.display_name || user.username };
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  }],

  // Follower activity copied from the Instagram app or TikTok Studio.
  ['PUT', /^\/api\/accounts\/(\d+)\/activity$/, async (req, [id]) => {
    const account = db.getAccountWithToken(Number(id));
    if (!account) throw new HttpError(404, 'Account not found.');
    if (account.platform === 'facebook') throw new HttpError(400, 'Follower activity is for Instagram and TikTok accounts.');
    const body = await readJson(req);
    const tz = safeTimeZone(body.timezone || 'UTC');
    let grid;
    try { grid = gridFromManual(body); } catch (err) { throw new HttpError(400, err.message); }
    db.setActivity(account.id, { source: 'manual', timezone: tz, grid, inputs: { hours: body.hours, days: body.days || null } });
    return { ok: true };
  }],

  ['DELETE', /^\/api\/accounts\/(\d+)\/activity$/, (req, [id]) => {
    db.deleteActivity(Number(id));
    return { ok: true };
  }],

  ['GET', /^\/api\/insights$/, (req, _m, url) => {
    const tz = safeTimeZone(url.searchParams.get('tz') || 'UTC');
    return { timeZone: tz, stats: allStats(tz) };
  }],

  ['POST', /^\/api\/insights\/sync$/, async () => ({ results: await syncAll() })],

  ['GET', /^\/auth\/meta\/start$/, (req, _m, _u, res) => {
    if (!config.metaConfigured) return redirect(res, '/#/accounts?error=' + encodeURIComponent('Add your Meta app ID and secret under App keys first.'));
    const state = crypto.randomBytes(16).toString('hex');
    oauthStates.set(state, Date.now() + 10 * 60_000);
    redirect(res, meta.loginUrl(state));
  }],

  ['GET', /^\/auth\/meta\/callback$/, async (req, _m, url, res) => {
    const fail = (msg) => redirect(res, '/#/accounts?error=' + encodeURIComponent(msg));
    const state = url.searchParams.get('state');
    const expiry = state && oauthStates.get(state);
    oauthStates.delete(state);
    if (url.searchParams.get('error')) return fail(url.searchParams.get('error_description') || 'Facebook login was cancelled.');
    if (!expiry || expiry < Date.now()) return fail('The login link expired. Try connecting again.');
    try {
      const token = await meta.exchangeCode(url.searchParams.get('code'));
      const r = await meta.importAccounts(token);
      redirect(res, `/#/accounts?connected=${r.facebook + r.instagram}`);
    } catch (err) {
      fail(err.message);
    }
  }],
];

async function finishTikTokLogin(params) {
  const state = params.get('state');
  const expiry = state && oauthStates.get(state);
  if (params.get('error')) throw new Error(params.get('error_description') || 'TikTok login was cancelled.');
  if (!expiry || expiry < Date.now()) throw new Error('The TikTok login link expired or does not match. Click Connect TikTok again.');
  if (!params.get('code')) throw new Error('That address has no login code in it.');
  oauthStates.delete(state);
  return tiktok.connectWithCode(params.get('code'));
}

/* ---------------- server ---------------- */

const allowedHosts = new Set([`localhost:${config.port}`, `127.0.0.1:${config.port}`, new URL(config.baseUrl).host]);

async function handle(req, res) {
  const url = new URL(req.url, config.baseUrl);
  const { pathname } = url;

  // Refuse requests addressed to another hostname (DNS rebinding) or posted from other sites.
  if (!allowedHosts.has(req.headers.host)) { res.writeHead(421); res.end('Misdirected request'); return; }
  const origin = req.headers.origin;
  if (req.method !== 'GET' && req.method !== 'HEAD' && origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) {
    sendJson(res, 403, { error: 'Cross-site request refused.' });
    return;
  }

  for (const [method, re, fn] of routes) {
    const m = re.exec(pathname);
    if (!m || method !== req.method) continue;
    try {
      const out = await fn(req, m.slice(1), url, res);
      if (!res.headersSent && out !== undefined) sendJson(res, 200, out);
    } catch (err) {
      const status = err.status || (err instanceof meta.GraphError || err instanceof tiktok.TikTokError ? 502 : 500);
      if (status >= 500) console.error(`[${req.method} ${pathname}]`, err);
      if (!res.headersSent) sendJson(res, status, { error: err.message || 'Something went wrong.' });
    }
    return;
  }

  if (pathname === '/calendar.ics' && (req.method === 'GET' || req.method === 'HEAD')) {
    const body = buildCalendar(config.baseUrl);
    res.writeHead(200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(url.searchParams.has('download') ? { 'Content-Disposition': 'attachment; filename="soundwave-posts.ics"' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found.' });
  if (pathname.startsWith('/uploads/')) return serveUpload(req, res, pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  const file = safeJoin(PUBLIC_DIR, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
  if (!file) { res.writeHead(400); res.end(); return; }
  serveFile(req, res, file);
}

export const ready = new Promise((resolve, reject) => {
  const server = http.createServer(handle);
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      const e = new Error(`Port ${config.port} is already in use. SoundWave may already be running: open ${config.baseUrl}. Otherwise set PORT to another number in .env.`);
      e.code = 'EADDRINUSE';
      reject(e);
    } else reject(err);
  });
  server.listen(config.port, config.host, () => {
    console.log(`SoundWave Social Post is running at ${config.baseUrl}`);
    if (!config.metaConfigured && !config.tiktokConfigured) console.log('  No platform keys yet: open the app and go to Accounts → App keys.');
    startScheduler();
    startSyncLoop();
    resolve(config.baseUrl);
  });
});
ready.catch((err) => { if (process.argv[1]?.endsWith('server.js')) { console.error(err.message); process.exit(1); } });

// Optional second server that exposes ONLY uploaded media, so a tunnel can make it public for Instagram.
if (config.mediaPort) {
  http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/uploads/')) return serveUpload(req, res, pathname);
    res.writeHead(404); res.end();
  }).listen(config.mediaPort, config.host, () => console.log(`Media-only server on http://localhost:${config.mediaPort}/uploads/`));
}
