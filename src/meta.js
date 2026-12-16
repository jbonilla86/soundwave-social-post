// Minimal client for the Meta Graph API: Facebook Login, Pages and Instagram content publishing.
import fs from 'node:fs';
import path from 'node:path';
import { config, SCOPES } from './config.js';
import { upsertAccount } from './db.js';

export class GraphError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function graphUrl(pathname) {
  if (/^https?:\/\//.test(pathname)) return new URL(pathname); // paging.next links
  return new URL(`${config.graphBase}/${config.graphVersion}/${pathname.replace(/^\/+/, '')}`);
}

async function graph(method, pathname, params = {}, { form } = {}) {
  const url = graphUrl(pathname);
  let body;
  if (method === 'GET') {
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));
  } else if (form) {
    for (const [k, v] of Object.entries(params)) if (v != null) form.append(k, String(v));
    body = form;
  } else {
    body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null) body.set(k, String(v));
  }

  let res;
  try {
    res = await fetch(url, { method, body, signal: AbortSignal.timeout(5 * 60 * 1000) });
  } catch (err) {
    throw new GraphError(`Could not reach the Graph API: ${err.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    const msg = e.error_user_msg || e.message || `Graph API returned HTTP ${res.status}`;
    throw new GraphError(msg, { status: res.status, code: e.code, subcode: e.error_subcode, fbtrace_id: e.fbtrace_id });
  }
  return data;
}

/* ---------------- OAuth / account import ---------------- */

export function loginUrl(state) {
  const url = new URL(`${config.dialogBase}/${config.graphVersion}/dialog/oauth`);
  url.searchParams.set('client_id', config.metaAppId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  if (config.metaLoginConfigId) url.searchParams.set('config_id', config.metaLoginConfigId);
  else url.searchParams.set('scope', SCOPES.join(','));
  return url.toString();
}

export async function exchangeCode(code) {
  const short = await graph('GET', 'oauth/access_token', {
    client_id: config.metaAppId,
    client_secret: config.metaAppSecret,
    redirect_uri: config.redirectUri,
    code,
  });
  return toLongLivedUserToken(short.access_token);
}

/** Swap a short-lived user token for a ~60-day one. Page tokens derived from it do not expire. */
export async function toLongLivedUserToken(token) {
  if (!config.metaConfigured) return token;
  try {
    const long = await graph('GET', 'oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: config.metaAppId,
      client_secret: config.metaAppSecret,
      fb_exchange_token: token,
    });
    return long.access_token || token;
  } catch {
    return token; // already long-lived, or issued for another app: use as is
  }
}

/** Store every Page the user manages, plus the Instagram professional account linked to each. */
export async function importAccounts(userToken) {
  const pages = [];
  let next = 'me/accounts';
  let params = {
    access_token: userToken,
    limit: 100,
    fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}',
  };
  while (next) {
    const page = await graph('GET', next, params);
    pages.push(...(page.data || []));
    next = page.paging?.next || null;
    params = {};
  }

  let facebook = 0;
  let instagram = 0;
  for (const p of pages) {
    if (!p.access_token) continue;
    upsertAccount({
      platform: 'facebook',
      external_id: p.id,
      name: p.name,
      picture_url: p.picture?.data?.url,
      access_token: p.access_token,
      page_id: p.id,
    });
    facebook++;
    const ig = p.instagram_business_account;
    if (ig?.id) {
      upsertAccount({
        platform: 'instagram',
        external_id: ig.id,
        name: ig.name || ig.username,
        username: ig.username,
        picture_url: ig.profile_picture_url,
        access_token: p.access_token,
        page_id: p.id,
      });
      instagram++;
    }
  }
  return { facebook, instagram };
}

/* ---------------- media helpers ---------------- */

function isLocal(item) {
  return typeof item.url === 'string' && item.url.startsWith('/uploads/');
}

function localPath(item) {
  const file = path.basename(decodeURIComponent(item.url));
  return path.join(config.uploadsDir, file);
}

/** URL that Meta's servers can download. */
function publicUrl(item, platformLabel) {
  if (!isLocal(item)) return item.url;
  if (!config.publicMediaBaseUrl) {
    throw new GraphError(`${platformLabel} downloads media from a public URL, and "${path.basename(item.url)}" only exists on this computer. ` +
      'Use a public media URL instead, or set PUBLIC_MEDIA_BASE_URL (see README).');
  }
  return `${config.publicMediaBaseUrl}${item.url}`;
}

async function fileForm(item) {
  const form = new FormData();
  const blob = await fs.openAsBlob(localPath(item));
  form.append('source', blob, path.basename(item.url));
  return form;
}

/* ---------------- Facebook Page publishing ---------------- */

async function fbPermalink(id, token) {
  try {
    const r = await graph('GET', id, { fields: 'permalink_url', access_token: token });
    if (!r.permalink_url) return null;
    return r.permalink_url.startsWith('http') ? r.permalink_url : `https://www.facebook.com${r.permalink_url}`;
  } catch {
    return null;
  }
}

async function fbPhoto(pageId, token, item, extra) {
  const params = { access_token: token, ...extra };
  if (isLocal(item)) return graph('POST', `${pageId}/photos`, params, { form: await fileForm(item) });
  return graph('POST', `${pageId}/photos`, { ...params, url: item.url });
}

export async function publishFacebook(account, post) {
  const token = account.access_token;
  const pageId = account.external_id;
  const media = post.media || [];
  let id;

  if (media.length === 0) {
    if (!post.text.trim()) throw new GraphError('A Facebook post needs text or media.');
    id = (await graph('POST', `${pageId}/feed`, { message: post.text, access_token: token })).id;
  } else if (media.length === 1 && media[0].type === 'video') {
    const item = media[0];
    const params = { description: post.text, access_token: token };
    const r = isLocal(item)
      ? await graph('POST', `${pageId}/videos`, params, { form: await fileForm(item) })
      : await graph('POST', `${pageId}/videos`, { ...params, file_url: item.url });
    id = r.id;
  } else if (media.length === 1) {
    const r = await fbPhoto(pageId, token, media[0], { caption: post.text });
    id = r.post_id || r.id;
  } else {
    if (media.some((m) => m.type === 'video')) {
      throw new GraphError('Facebook posts with several items must be images only. Post the video on its own.');
    }
    const attached = {};
    for (const [i, item] of media.entries()) {
      const r = await fbPhoto(pageId, token, item, { published: 'false' });
      attached[`attached_media[${i}]`] = JSON.stringify({ media_fbid: r.id });
    }
    id = (await graph('POST', `${pageId}/feed`, { message: post.text, access_token: token, ...attached })).id;
  }

  return { externalId: id, permalink: await fbPermalink(id, token) };
}

/* ---------------- Instagram publishing ---------------- */

async function waitForContainer(id, token) {
  const deadline = Date.now() + config.igPollTimeoutMs;
  while (true) {
    const r = await graph('GET', id, { fields: 'status_code,status', access_token: token });
    if (!r.status_code || r.status_code === 'FINISHED' || r.status_code === 'PUBLISHED') return;
    if (r.status_code === 'ERROR' || r.status_code === 'EXPIRED') {
      throw new GraphError(`Instagram could not process the media (${r.status_code}${r.status ? `: ${r.status}` : ''}).`);
    }
    if (Date.now() > deadline) throw new GraphError('Instagram took too long to process the media.');
    await sleep(config.igPollMs);
  }
}

export async function publishInstagram(account, post) {
  const token = account.access_token;
  const igId = account.external_id;
  const media = post.media || [];
  if (media.length === 0) throw new GraphError('Instagram posts need at least one image or video.');
  if (media.length > 10) throw new GraphError('Instagram carousels hold at most 10 items.');

  const createContainer = async (item, inCarousel) => {
    const params = { access_token: token };
    const url = publicUrl(item, 'Instagram');
    if (item.type === 'video') {
      params.media_type = inCarousel ? 'VIDEO' : 'REELS';
      params.video_url = url;
    } else {
      params.image_url = url;
    }
    if (inCarousel) params.is_carousel_item = 'true';
    else params.caption = post.text;
    const { id } = await graph('POST', `${igId}/media`, params);
    await waitForContainer(id, token);
    return id;
  };

  let creationId;
  if (media.length === 1) {
    creationId = await createContainer(media[0], false);
  } else {
    const children = [];
    for (const item of media) children.push(await createContainer(item, true));
    creationId = (await graph('POST', `${igId}/media`, {
      media_type: 'CAROUSEL',
      children: children.join(','),
      caption: post.text,
      access_token: token,
    })).id;
    await waitForContainer(creationId, token);
  }

  const { id } = await graph('POST', `${igId}/media_publish`, { creation_id: creationId, access_token: token });
  let permalink = null;
  try {
    permalink = (await graph('GET', id, { fields: 'permalink', access_token: token })).permalink || null;
  } catch { /* permalink is a nicety */ }
  return { externalId: id, permalink };
}

/* ---------------- Instagram analytics ---------------- */

async function mediaInsights(mediaId, token) {
  // Metric availability differs by media type and API version: try the full set, then fall back.
  for (const metric of ['reach,saved,shares,views', 'reach,saved,shares', 'reach']) {
    try {
      const r = await graph('GET', `${mediaId}/insights`, { metric, access_token: token });
      const out = {};
      for (const m of r.data || []) out[m.name] = m.values?.[0]?.value ?? m.total_value?.value ?? null;
      return out;
    } catch { /* try the next set */ }
  }
  return {};
}

/** Recent Instagram posts with engagement and reach. */
export async function fetchInstagramPerformance(account, maxPosts) {
  const token = account.access_token;
  const profile = await graph('GET', account.external_id, { fields: 'followers_count,media_count', access_token: token }).catch(() => ({}));
  const items = [];
  let next = `${account.external_id}/media`;
  let params = {
    fields: 'id,caption,media_type,media_product_type,timestamp,like_count,comments_count,permalink',
    limit: 50,
    access_token: token,
  };
  while (next && items.length < maxPosts) {
    const page = await graph('GET', next, params);
    items.push(...(page.data || []));
    next = page.paging?.next || null;
    params = {};
  }

  const rows = [];
  for (const m of items.slice(0, maxPosts)) {
    const ins = await mediaInsights(m.id, token);
    rows.push({
      media_id: m.id,
      posted_at: new Date(m.timestamp).toISOString(),
      media_type: m.media_product_type === 'REELS' ? 'REEL' : m.media_type,
      caption: m.caption || '',
      permalink: m.permalink,
      likes: m.like_count,
      comments: m.comments_count,
      shares: ins.shares,
      saves: ins.saved,
      reach: ins.reach,
      views: ins.views,
    });
  }
  return { rows, followers: profile.followers_count ?? null };
}

/**
 * Instagram's hourly "followers online" data. Meta no longer lists this metric in its current reference, so this is
 * best effort: it returns null when the metric is unavailable (also under 100 followers) or comes back in an unknown shape.
 * Hour keys have historically been in Pacific time; the caller stores that assumption with the data.
 */
export async function fetchInstagramOnlineFollowers(account) {
  let r;
  try {
    r = await graph('GET', `${account.external_id}/insights`, { metric: 'online_followers', period: 'lifetime', access_token: account.access_token });
  } catch {
    return null;
  }
  const values = r.data?.find((m) => m.name === 'online_followers')?.values || [];
  const sums = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const counts = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let days = 0;
  for (const v of values) {
    if (!v?.value || typeof v.value !== 'object' || !v.end_time) continue;
    // end_time marks the end of the day the counts belong to: step back a minute to get that day.
    const day = new Date(new Date(v.end_time).getTime() - 60_000);
    const weekday = (new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short' }).format(day));
    const d = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday);
    let any = false;
    for (const [hour, count] of Object.entries(v.value)) {
      const h = Number(hour);
      if (d < 0 || !Number.isInteger(h) || h < 0 || h > 23 || !Number.isFinite(Number(count))) continue;
      sums[d][h] += Number(count);
      counts[d][h]++;
      any = true;
    }
    if (any) days++;
  }
  if (!days) return null;
  const grid = sums.map((row, d) => row.map((s, h) => (counts[d][h] ? s / counts[d][h] : 0)));
  if (!grid.flat().some((x) => x > 0)) return null;
  return { grid, timezone: 'America/Los_Angeles', days };
}
