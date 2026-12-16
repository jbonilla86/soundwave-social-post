// Pull post performance from Instagram and TikTok, then work out which weekday/hour slots perform best.
import * as db from './db.js';
import { config } from './config.js';
import { fetchInstagramPerformance, fetchInstagramOnlineFollowers } from './meta.js';
import { fetchPerformance as fetchTikTokPerformance } from './tiktok.js';

export const ANALYTICS_PLATFORMS = ['instagram', 'tiktok'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/* ---------------- sync ---------------- */

let syncing = null;

export async function syncAccount(account) {
  try {
    const fetcher = account.platform === 'tiktok' ? fetchTikTokPerformance : fetchInstagramPerformance;
    const { rows, followers } = await fetcher(account, config.syncMaxPosts);
    db.upsertMetrics(account.id, rows);
    if (account.platform === 'instagram' && db.getActivity(account.id)?.source !== 'manual') {
      const act = await fetchInstagramOnlineFollowers(account);
      if (act) db.setActivity(account.id, { source: 'api', timezone: act.timezone, grid: act.grid, inputs: { days: act.days } });
    }
    db.updateAccountFields(account.id, {
      last_synced_at: new Date().toISOString(),
      sync_error: null,
      ...(followers != null ? { followers_count: followers } : {}),
    });
    return { accountId: account.id, posts: rows.length };
  } catch (err) {
    db.updateAccountFields(account.id, { sync_error: err.message || String(err) });
    return { accountId: account.id, error: err.message };
  }
}

/** Sync every Instagram and TikTok account. Concurrent callers share one run. */
export function syncAll() {
  if (!syncing) {
    syncing = (async () => {
      const results = [];
      for (const account of db.listAccountsWithTokens(ANALYTICS_PLATFORMS)) results.push(await syncAccount(account));
      return results;
    })().finally(() => { syncing = null; });
  }
  return syncing;
}

export function startSyncLoop() {
  const run = () => syncAll().then((r) => {
    if (r.length) console.log(`[sync] ${r.map((x) => (x.error ? `account ${x.accountId}: ${x.error}` : `account ${x.accountId}: ${x.posts} posts`)).join('; ')}`);
  });
  setTimeout(run, 5000);
  return setInterval(run, config.syncIntervalMs);
}

/* ---------------- follower activity ---------------- */

/** Minutes ahead of UTC for a time zone at a given moment. */
function tzOffsetMinutes(tz, at = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, Number(parts.hour) % 24, parts.minute);
  return Math.round((asUtc - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

/** Move a weekday × hour grid from one time zone to another, carrying across midnight and the week boundary. */
function shiftGrid(grid, fromTz, toTz) {
  const shift = Math.round((tzOffsetMinutes(toTz) - tzOffsetMinutes(fromTz)) / 60);
  if (!shift) return grid;
  const out = WEEKDAYS.map(() => new Array(24).fill(0));
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const t = (((d * 24 + h + shift) % 168) + 168) % 168;
      out[Math.floor(t / 24)][t % 24] = grid[d][h];
    }
  }
  return out;
}

/** Fill weekdays with no data from the other days' hourly average, then scale so the average cell is 1.0. */
function normalizeGrid(grid) {
  const hasDay = grid.map((row) => row.some((x) => x > 0));
  const daysWithData = hasDay.filter(Boolean).length;
  if (!daysWithData) return null;
  const hourMean = Array.from({ length: 24 }, (_, h) => grid.reduce((n, row, d) => n + (hasDay[d] ? row[h] : 0), 0) / daysWithData);
  const filled = grid.map((row, d) => (hasDay[d] ? row : [...hourMean]));
  const mean = filled.flat().reduce((a, b) => a + b, 0) / 168;
  return filled.map((row) => row.map((x) => Math.round((x / mean) * 100) / 100));
}

/**
 * Build a grid from numbers copied out of the Instagram app or TikTok Studio.
 * hours: 24 hourly values, or 8 three-hour values (Instagram's bars); days: optional 7 weekday weights (Mon first).
 */
export function gridFromManual({ hours, days }) {
  const nums = (arr) => (Array.isArray(arr) ? arr.map((x) => Math.max(0, Number(x) || 0)) : null);
  let hourly = nums(hours);
  if (!hourly || (hourly.length !== 24 && hourly.length !== 8)) throw new Error('Enter 24 hourly values, or 8 three-hour values.');
  if (hourly.length === 8) hourly = hourly.flatMap((v) => [v, v, v]);
  if (!hourly.some((x) => x > 0)) throw new Error('Enter at least one value above zero.');
  let weights = nums(days);
  if (!weights || weights.length !== 7 || !weights.some((x) => x > 0)) weights = new Array(7).fill(1);
  const avgW = weights.reduce((a, b) => a + b, 0) / 7;
  return WEEKDAYS.map((_, d) => hourly.map((v) => v * (weights[d] / avgW || 0)));
}

export function audienceFor(accountId, timeZone) {
  const act = db.getActivity(accountId);
  if (!act) return null;
  const grid = normalizeGrid(shiftGrid(act.grid, act.timezone, timeZone));
  if (!grid) return null;
  const byHour = Array.from({ length: 24 }, (_, h) => round(grid.reduce((n, row) => n + row[h], 0) / 7));
  const byDay = grid.map((row) => round(row.reduce((a, b) => a + b, 0) / 24));
  const peaks = [];
  grid.forEach((row, d) => row.forEach((v, h) => peaks.push({ weekday: WEEKDAYS[d], hour: h, level: v })));
  peaks.sort((a, b) => b.level - a.level);
  return {
    source: act.source,
    entered_timezone: act.timezone,
    updated_at: act.updated_at,
    inputs: act.inputs,
    grid,
    by_hour: byHour,
    by_day: byDay,
    peaks: peaks.slice(0, 6),
  };
}

/* ---------------- statistics ---------------- */

export function safeTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

function slotOf(iso, fmt) {
  const parts = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { weekday: WEEKDAYS.indexOf(parts.weekday), hour: Number(parts.hour) % 24 };
}

function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/**
 * Score each post against the account's own typical post (1.0 = median), then average by weekday × hour.
 * Engagement rate (engagement / reach or views) is used when most posts have reach; raw engagement otherwise.
 */
export function accountStats(account, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
  const rows = db.metricsForAccount(account.id);

  const posts = rows.map((r) => {
    const engagement = (r.likes || 0) + (r.comments || 0) + (r.shares || 0) + (r.saves || 0);
    const audience = r.reach || r.views || null;
    return { ...r, engagement, rate: audience ? engagement / audience : null, ...slotOf(r.posted_at, fmt) };
  });

  const withRate = posts.filter((p) => p.rate != null).length;
  const basis = posts.length && withRate >= posts.length / 2 ? 'engagement_rate' : 'engagement';
  const value = (p) => (basis === 'engagement_rate' ? p.rate : p.engagement);
  const typical = median(posts.map(value).filter((x) => x != null)) || 0;
  for (const p of posts) {
    const v = value(p);
    p.score = v == null ? null : typical > 0 ? v / typical : 1;
  }
  const scored = posts.filter((p) => p.score != null);

  const cell = () => ({ n: 0, sum: 0 });
  const grid = WEEKDAYS.map(() => Array.from({ length: 24 }, cell));
  const byHour = Array.from({ length: 24 }, cell);
  const byDay = WEEKDAYS.map(cell);
  for (const p of scored) {
    for (const c of [grid[p.weekday][p.hour], byHour[p.hour], byDay[p.weekday]]) { c.n++; c.sum += p.score; }
  }
  const finish = (c) => ({ n: c.n, avg: c.n ? round(c.sum / c.n) : null });

  // Shrink small samples toward "typical" (1.0) so one lucky post doesn't top the list.
  const K = 2;
  const slots = [];
  grid.forEach((row, d) => row.forEach((c, h) => {
    if (c.n) slots.push({ weekday: WEEKDAYS[d], hour: h, posts: c.n, avg_score: round(c.sum / c.n), adjusted: round((c.sum + K) / (c.n + K)) });
  }));
  slots.sort((a, b) => b.adjusted - a.adjusted || b.posts - a.posts);

  const brief = (p) => ({
    posted_local: `${WEEKDAYS[p.weekday]} ${String(p.hour).padStart(2, '0')}:00`,
    type: p.media_type,
    score: round(p.score),
    likes: p.likes, comments: p.comments, shares: p.shares, saves: p.saves, reach: p.reach, views: p.views,
    caption: (p.caption || '').replace(/\s+/g, ' ').slice(0, 140),
  });
  const ranked = [...scored].sort((a, b) => b.score - a.score);

  const byType = {};
  for (const p of scored) (byType[p.media_type || 'OTHER'] ||= []).push(p.score);

  const audience = audienceFor(account.id, timeZone);
  const topSlots = slots.filter((s) => s.adjusted > 1).slice(0, 8);
  if (audience) {
    for (const sl of [...topSlots, ...slots]) sl.audience = audience.grid[WEEKDAYS.indexOf(sl.weekday)][sl.hour];
  }

  const dates = posts.map((p) => p.posted_at).sort();
  return {
    account: { id: account.id, platform: account.platform, name: account.name, username: account.username, followers: account.followers_count },
    last_synced_at: account.last_synced_at,
    sync_error: account.sync_error,
    posts_analyzed: scored.length,
    first_post: dates[0] || null,
    last_post: dates[dates.length - 1] || null,
    basis,
    typical_value: round(typical, basis === 'engagement_rate' ? 4 : 1),
    heatmap: grid.map((row) => row.map(finish)),
    by_hour: byHour.map(finish),
    by_day: byDay.map(finish),
    top_slots: topSlots,
    audience,
    weakest_slots: slots.filter((s) => s.posts >= 2 && s.adjusted < 1).slice(-4).reverse(),
    by_media_type: Object.fromEntries(Object.entries(byType).map(([t, s]) => [t, { posts: s.length, median_score: round(median(s)) }])),
    top_posts: ranked.slice(0, 8).map(brief),
    bottom_posts: ranked.slice(-6).reverse().map(brief),
  };
}

export function allStats(timeZone) {
  return db.listAccounts()
    .filter((a) => ANALYTICS_PLATFORMS.includes(a.platform))
    .map((a) => accountStats(a, timeZone));
}
