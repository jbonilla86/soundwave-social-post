// Minimal client for TikTok's Login Kit, Display API (video stats) and Content Posting API.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, TIKTOK_SCOPES } from './config.js';
import * as db from './db.js';

export class TikTokError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;

async function call(method, pathname, { token, query, json, form } = {}) {
  const url = new URL(`${config.tiktokApiBase}${pathname}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  const headers = {};
  let body;
  if (token) headers.authorization = `Bearer ${token}`;
  if (json) { headers['content-type'] = 'application/json; charset=UTF-8'; body = JSON.stringify(json); }
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form); }

  let res;
  try {
    res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(2 * 60 * 1000) });
  } catch (err) {
    throw new TikTokError(`Could not reach TikTok: ${err.message}`);
  }
  const data = await res.json().catch(() => ({}));
  // OAuth endpoints report errors at the top level; the v2 APIs use an error object whose code is "ok" on success.
  if (data.error && typeof data.error === 'string') {
    throw new TikTokError(data.error_description || data.error, { status: res.status });
  }
  if (!res.ok || (data.error && data.error.code && data.error.code !== 'ok')) {
    const msg = data.error?.message || `TikTok returned HTTP ${res.status}`;
    throw new TikTokError(`${msg}${data.error?.code ? ` (${data.error.code})` : ''}`, { status: res.status, log_id: data.error?.log_id });
  }
  return data;
}

/* ---------------- login ---------------- */

export function loginUrl(state) {
  const url = new URL(`${config.tiktokAuthBase}/v2/auth/authorize/`);
  url.searchParams.set('client_key', config.tiktokClientKey);
  url.searchParams.set('scope', TIKTOK_SCOPES.join(','));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', config.tiktokRedirect);
  url.searchParams.set('state', state);
  return url.toString();
}

function expiresAt(seconds) {
  return new Date(Date.now() + (Number(seconds) || 86400) * 1000).toISOString();
}

/** Exchange the code from the redirect, then store the account. */
export async function connectWithCode(code) {
  const tok = await call('POST', '/v2/oauth/token/', {
    form: {
      client_key: config.tiktokClientKey,
      client_secret: config.tiktokClientSecret,
      code: decodeURIComponent(code),
      grant_type: 'authorization_code',
      redirect_uri: config.tiktokRedirect,
    },
  });
  const user = await userInfo(tok.access_token);
  db.upsertAccount({
    platform: 'tiktok',
    external_id: tok.open_id || user.open_id,
    name: user.display_name || user.username,
    username: user.username,
    picture_url: user.avatar_url,
    access_token: tok.access_token,
    refresh_token: tok.refresh_token,
    token_expires_at: expiresAt(tok.expires_in),
    followers_count: user.follower_count,
  });
  return user;
}

async function userInfo(token) {
  const r = await call('GET', '/v2/user/info/', {
    token,
    query: { fields: 'open_id,union_id,avatar_url,display_name,username,follower_count,video_count' },
  });
  return r.data?.user || {};
}

/** Access tokens last a day: refresh shortly before they run out. Returns a usable token. */
export async function freshToken(account) {
  const expires = account.token_expires_at ? new Date(account.token_expires_at).getTime() : 0;
  if (expires - Date.now() > 5 * 60 * 1000) return account.access_token;
  if (!account.refresh_token) throw new TikTokError('This TikTok login has expired. Reconnect the account.');
  let tok;
  try {
    tok = await call('POST', '/v2/oauth/token/', {
      form: {
        client_key: config.tiktokClientKey,
        client_secret: config.tiktokClientSecret,
        grant_type: 'refresh_token',
        refresh_token: account.refresh_token,
      },
    });
  } catch (err) {
    throw new TikTokError(`TikTok login could not be refreshed (${err.message}). Reconnect the account.`);
  }
  db.updateAccountFields(account.id, {
    access_token: tok.access_token,
    refresh_token: tok.refresh_token || account.refresh_token,
    token_expires_at: expiresAt(tok.expires_in),
  });
  account.access_token = tok.access_token;
  return tok.access_token;
}

/* ---------------- analytics ---------------- */

export async function fetchPerformance(account, maxPosts) {
  const token = await freshToken(account);
  const user = await userInfo(token).catch(() => ({}));
  const rows = [];
  let cursor;
  while (rows.length < maxPosts) {
    const r = await call('POST', '/v2/video/list/', {
      token,
      query: { fields: 'id,title,video_description,create_time,share_url,duration,view_count,like_count,comment_count,share_count' },
      json: cursor ? { max_count: 20, cursor } : { max_count: 20 },
    });
    const videos = r.data?.videos || [];
    for (const v of videos) {
      rows.push({
        media_id: v.id,
        posted_at: new Date(Number(v.create_time) * 1000).toISOString(),
        media_type: 'VIDEO',
        caption: v.video_description || v.title || '',
        permalink: v.share_url,
        likes: v.like_count,
        comments: v.comment_count,
        shares: v.share_count,
        views: v.view_count,
      });
    }
    if (!r.data?.has_more || !videos.length) break;
    cursor = r.data.cursor;
  }
  return { rows: rows.slice(0, maxPosts), followers: user.follower_count ?? null };
}

/* ---------------- publishing ---------------- */

/** Local path of the video to upload. Remote URLs are downloaded first, since TikTok only pulls from verified domains. */
async function videoFile(item) {
  if (item.url.startsWith('/uploads/')) {
    return { file: path.join(config.uploadsDir, path.basename(decodeURIComponent(item.url))), temp: false };
  }
  const res = await fetch(item.url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!res.ok || !res.body) throw new TikTokError(`Could not download the video (${res.status}).`);
  const file = path.join(config.uploadsDir, `tiktok-tmp-${crypto.randomBytes(6).toString('hex')}.mp4`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
  return { file, temp: true };
}

/** TikTok's chunking rules: one chunk up to 64 MB; otherwise 10 MB chunks with the remainder in the last one. */
function chunkPlan(size) {
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

export async function publishTikTok(account, post) {
  const media = post.media || [];
  if (media.length !== 1 || media[0].type !== 'video') {
    throw new TikTokError('TikTok posts need exactly one video.');
  }
  const token = await freshToken(account);

  const creator = (await call('POST', '/v2/post/publish/creator_info/query/', { token, json: {} })).data || {};
  const opts = post.options?.tiktok || {};
  const privacy = opts.privacy_level || config.tiktokDefaultPrivacy;
  if (creator.privacy_level_options?.length && !creator.privacy_level_options.includes(privacy)) {
    throw new TikTokError(`TikTok won't accept privacy "${privacy}" for this account. Allowed: ${creator.privacy_level_options.join(', ')}. ` +
      'Apps that have not passed TikTok\'s audit can only post as SELF_ONLY.');
  }

  const { file, temp } = await videoFile(media[0]);
  try {
    const size = fs.statSync(file).size;
    const { chunkSize, count } = chunkPlan(size);
    const init = await call('POST', '/v2/post/publish/video/init/', {
      token,
      json: {
        post_info: {
          title: post.text.slice(0, 2200),
          privacy_level: privacy,
          disable_comment: Boolean(opts.disable_comment),
          disable_duet: Boolean(opts.disable_duet),
          disable_stitch: Boolean(opts.disable_stitch),
        },
        source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count },
      },
    });
    const { publish_id: publishId, upload_url: uploadUrl } = init.data || {};
    if (!publishId || !uploadUrl) throw new TikTokError('TikTok did not return an upload address.');

    const fh = await fs.promises.open(file, 'r');
    try {
      for (let i = 0; i < count; i++) {
        const start = i * chunkSize;
        const end = i === count - 1 ? size - 1 : start + chunkSize - 1;
        const buf = Buffer.alloc(end - start + 1);
        await fh.read(buf, 0, buf.length, start);
        const res = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'content-type': 'video/mp4', 'content-length': String(buf.length), 'content-range': `bytes ${start}-${end}/${size}` },
          body: buf,
          signal: AbortSignal.timeout(10 * 60 * 1000),
        });
        if (!res.ok) throw new TikTokError(`TikTok rejected video upload chunk ${i + 1}/${count} (HTTP ${res.status}).`);
      }
    } finally {
      await fh.close();
    }

    const deadline = Date.now() + 15 * 60 * 1000;
    while (true) {
      const st = (await call('POST', '/v2/post/publish/status/fetch/', { token, json: { publish_id: publishId } })).data || {};
      if (st.status === 'PUBLISH_COMPLETE') {
        const postId = st.publicaly_available_post_id?.[0];
        const permalink = postId && account.username ? `https://www.tiktok.com/@${account.username}/video/${postId}` : null;
        return { externalId: String(postId || publishId), permalink };
      }
      if (st.status === 'FAILED') throw new TikTokError(`TikTok could not publish the video (${st.fail_reason || 'unknown reason'}).`);
      if (Date.now() > deadline) throw new TikTokError('TikTok is still processing the video. Check the TikTok app before retrying.');
      await sleep(config.tiktokPollMs);
    }
  } finally {
    if (temp) fs.rmSync(file, { force: true });
  }
}
