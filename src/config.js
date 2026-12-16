import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const env = (key, fallback = '') => String(process.env[key] ?? fallback).trim();
const trimSlash = (s) => s.replace(/\/+$/, '');

const port = Number(env('PORT', '4747')) || 4747;

export const config = {
  port,
  host: '127.0.0.1',
  baseUrl: trimSlash(env('BASE_URL', `http://localhost:${port}`)),
  metaAppId: env('META_APP_ID'),
  metaAppSecret: env('META_APP_SECRET'),
  metaLoginConfigId: env('META_LOGIN_CONFIG_ID'),
  graphVersion: env('GRAPH_API_VERSION', 'v23.0'),
  graphBase: trimSlash(env('GRAPH_API_BASE', 'https://graph.facebook.com')),
  dialogBase: trimSlash(env('META_DIALOG_BASE', 'https://www.facebook.com')),
  publicMediaBaseUrl: trimSlash(env('PUBLIC_MEDIA_BASE_URL')),
  mediaPort: Number(env('MEDIA_PORT', '0')) || 0,
  dataDir: path.resolve(ROOT, env('DATA_DIR', 'data')),
  schedulerIntervalMs: Number(env('SCHEDULER_INTERVAL_MS', '30000')) || 30000,
  igPollMs: Number(env('IG_POLL_MS', '3000')) || 3000,
  igPollTimeoutMs: Number(env('IG_POLL_TIMEOUT_MS', '600000')) || 600000,
  maxUploadBytes: 1024 * 1024 * 1024,

  tiktokClientKey: env('TIKTOK_CLIENT_KEY'),
  tiktokClientSecret: env('TIKTOK_CLIENT_SECRET'),
  tiktokRedirectUri: env('TIKTOK_REDIRECT_URI'), // must match the registered URI exactly
  tiktokApiBase: trimSlash(env('TIKTOK_API_BASE', 'https://open.tiktokapis.com')),
  tiktokAuthBase: trimSlash(env('TIKTOK_AUTH_BASE', 'https://www.tiktok.com')),
  tiktokDefaultPrivacy: env('TIKTOK_DEFAULT_PRIVACY', 'SELF_ONLY'),
  tiktokPollMs: Number(env('TIKTOK_POLL_MS', '5000')) || 5000,

  syncIntervalMs: (Number(env('SYNC_INTERVAL_HOURS', '6')) || 6) * 3600 * 1000,
  syncMaxPosts: Number(env('SYNC_MAX_POSTS', '150')) || 150,
};

config.uploadsDir = path.join(config.dataDir, 'uploads');
config.redirectUri = `${config.baseUrl}/auth/meta/callback`;
config.tiktokLocalCallback = `${config.baseUrl}/auth/tiktok/callback`;

function derive() {
  config.metaConfigured = Boolean(config.metaAppId && config.metaAppSecret);
  config.tiktokConfigured = Boolean(config.tiktokClientKey && config.tiktokClientSecret);
  // TikTok only accepts redirect URIs registered in its developer portal. When yours is not this app's own
  // callback, the browser lands on that page and you paste its address back into the app.
  config.tiktokRedirect = config.tiktokRedirectUri || config.tiktokLocalCallback;
}
derive();

/* ---------------- settings editable from the app ---------------- */

// .env key -> [config field, is secret]
export const SETTINGS = {
  META_APP_ID: ['metaAppId', false],
  META_APP_SECRET: ['metaAppSecret', true],
  META_LOGIN_CONFIG_ID: ['metaLoginConfigId', false],
  TIKTOK_CLIENT_KEY: ['tiktokClientKey', false],
  TIKTOK_CLIENT_SECRET: ['tiktokClientSecret', true],
  TIKTOK_REDIRECT_URI: ['tiktokRedirectUri', false],
  PUBLIC_MEDIA_BASE_URL: ['publicMediaBaseUrl', false],
};

/** Current settings for the UI. Secrets are never sent back, only whether they are set. */
export function readSettings() {
  return Object.fromEntries(Object.entries(SETTINGS).map(([key, [field, secret]]) =>
    [key, secret ? { set: Boolean(config[field]) } : { value: config[field] || '' }]));
}

/**
 * Save settings to .env (other lines are kept) and apply them right away.
 * A secret sent as undefined is left unchanged; an empty string clears any value.
 */
export function saveSettings(updates) {
  const clean = {};
  for (const [key, raw] of Object.entries(updates || {})) {
    if (!(key in SETTINGS) || raw === undefined || raw === null) continue;
    const v = String(raw).trim();
    if (/[\r\n]/.test(v)) throw new Error(`${key} must be a single line.`);
    if (v.length > 500) throw new Error(`${key} is too long.`);
    if (v && (key === 'TIKTOK_REDIRECT_URI' || key === 'PUBLIC_MEDIA_BASE_URL') && !/^https?:\/\/\S+$/.test(v)) {
      throw new Error(`${key} must start with http:// or https://`);
    }
    clean[key] = v;
  }
  const lines = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').split(/\r?\n/) : [];
  const seen = new Set();
  const out = lines.map((line) => {
    const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
    if (!m || !(m[1] in clean)) return line;
    seen.add(m[1]);
    return `${m[1]}=${clean[m[1]]}`;
  });
  for (const [k, v] of Object.entries(clean)) if (!seen.has(k)) out.push(`${k}=${v}`);
  while (out.length && out[out.length - 1] === '') out.pop();
  fs.writeFileSync(envFile, out.join('\n') + '\n', { mode: 0o600 });
  for (const [k, v] of Object.entries(clean)) {
    const field = SETTINGS[k][0];
    config[field] = k === 'PUBLIC_MEDIA_BASE_URL' ? trimSlash(v) : v;
  }
  derive();
}

export const SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'business_management',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_insights',
];

export const TIKTOK_SCOPES = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list', 'video.publish'];
