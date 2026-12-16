import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(config.uploadsDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'soundwave.db'));

const ACCOUNTS_SQL = `
  CREATE TABLE IF NOT EXISTS accounts (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    platform          TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'tiktok')),
    external_id       TEXT NOT NULL,
    name              TEXT,
    username          TEXT,
    picture_url       TEXT,
    access_token      TEXT NOT NULL,
    page_id           TEXT,
    refresh_token     TEXT,
    token_expires_at  TEXT,
    followers_count   INTEGER,
    last_synced_at    TEXT,
    sync_error        TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    UNIQUE (platform, external_id)
  );`;

db.exec('PRAGMA journal_mode = WAL;');

// Migration: databases from before TikTok support have a narrower platform CHECK. Rebuild that table, keeping rows.
const existingAccounts = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'accounts'").get();
if (existingAccounts && !existingAccounts.sql.includes("'tiktok'")) {
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN');
  // SQLite's documented order (create new, copy, drop old, rename new) so other tables' references to "accounts" stay intact.
  db.exec(ACCOUNTS_SQL.replace('IF NOT EXISTS accounts', 'accounts_new'));
  db.exec(`INSERT INTO accounts_new (id, platform, external_id, name, username, picture_url, access_token, page_id, created_at, updated_at)
           SELECT id, platform, external_id, name, username, picture_url, access_token, page_id, created_at, updated_at FROM accounts;`);
  db.exec('DROP TABLE accounts;');
  db.exec('ALTER TABLE accounts_new RENAME TO accounts;');
  db.exec('COMMIT');
  const broken = db.prepare('PRAGMA foreign_key_check').all();
  if (broken.length) console.warn(`[db] ${broken.length} foreign key problem(s) after migration`);
}
db.exec('PRAGMA foreign_keys = ON;');

db.exec(ACCOUNTS_SQL + `
  -- status: draft | scheduled | publishing | published | partial | failed
  CREATE TABLE IF NOT EXISTS posts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    text          TEXT NOT NULL DEFAULT '',
    media         TEXT NOT NULL DEFAULT '[]',
    options       TEXT NOT NULL DEFAULT '{}',
    scheduled_at  TEXT,
    status        TEXT NOT NULL DEFAULT 'draft',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS posts_due ON posts (status, scheduled_at);

  -- status: pending | publishing | published | failed
  CREATE TABLE IF NOT EXISTS post_targets (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id       INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    account_id    INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    status        TEXT NOT NULL DEFAULT 'pending',
    external_id   TEXT,
    permalink     TEXT,
    error         TEXT,
    published_at  TEXT,
    UNIQUE (post_id, account_id)
  );

  -- When an account's followers are online, by weekday (Mon=0) and hour, in the stated time zone.
  -- source: 'api' (Instagram online_followers) or 'manual' (copied from the Instagram app / TikTok Studio).
  CREATE TABLE IF NOT EXISTS audience_activity (
    account_id    INTEGER PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
    source        TEXT NOT NULL,
    timezone      TEXT NOT NULL,
    grid          TEXT NOT NULL,
    inputs        TEXT,
    updated_at    TEXT NOT NULL
  );

  -- Performance of posts already live on Instagram / TikTok, pulled from their APIs.
  CREATE TABLE IF NOT EXISTS media_metrics (
    account_id    INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    media_id      TEXT NOT NULL,
    posted_at     TEXT NOT NULL,
    media_type    TEXT,
    caption       TEXT,
    permalink     TEXT,
    likes         INTEGER,
    comments      INTEGER,
    shares        INTEGER,
    saves         INTEGER,
    reach         INTEGER,
    views         INTEGER,
    synced_at     TEXT NOT NULL,
    PRIMARY KEY (account_id, media_id)
  );

`);

// Left over from the removed Claude recommendations feature.
db.exec('DROP TABLE IF EXISTS insight_reports');

// Older posts tables lack the options column.
if (!db.prepare('PRAGMA table_info(posts)').all().some((c) => c.name === 'options')) {
  db.exec("ALTER TABLE posts ADD COLUMN options TEXT NOT NULL DEFAULT '{}'");
}

const nowIso = () => new Date().toISOString();

function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/* ---------------- accounts ---------------- */

const PUBLIC_ACCOUNT_COLS = 'id, platform, external_id, name, username, picture_url, page_id, followers_count, last_synced_at, sync_error, created_at, updated_at';

export function listAccounts() {
  return db.prepare(`SELECT ${PUBLIC_ACCOUNT_COLS} FROM accounts ORDER BY platform, name COLLATE NOCASE`).all();
}

/** Includes the access token: server-side use only. */
export function getAccountWithToken(id) {
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
}

export function upsertAccount(a) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO accounts (platform, external_id, name, username, picture_url, access_token, page_id,
                          refresh_token, token_expires_at, followers_count, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (platform, external_id) DO UPDATE SET
      name = excluded.name, username = excluded.username, picture_url = excluded.picture_url,
      access_token = excluded.access_token, page_id = excluded.page_id,
      refresh_token = COALESCE(excluded.refresh_token, accounts.refresh_token),
      token_expires_at = excluded.token_expires_at,
      followers_count = COALESCE(excluded.followers_count, accounts.followers_count),
      updated_at = excluded.updated_at
  `).run(a.platform, String(a.external_id), a.name ?? null, a.username ?? null, a.picture_url ?? null,
    a.access_token, a.page_id ?? null, a.refresh_token ?? null, a.token_expires_at ?? null,
    a.followers_count ?? null, now, now);
}

export function updateAccountFields(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE accounts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...keys.map((k) => fields[k] ?? null), nowIso(), id);
}

export function listAccountsWithTokens(platforms) {
  const marks = platforms.map(() => '?').join(', ');
  return db.prepare(`SELECT * FROM accounts WHERE platform IN (${marks}) ORDER BY id`).all(...platforms);
}

export function deleteAccount(id) {
  return db.prepare('DELETE FROM accounts WHERE id = ?').run(id).changes > 0;
}

/* ---------------- posts ---------------- */

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    media: JSON.parse(row.media || '[]'),
    options: JSON.parse(row.options || '{}'),
    targets: db.prepare(`
      SELECT t.id, t.account_id, t.status, t.external_id, t.permalink, t.error, t.published_at,
             a.platform, a.name, a.username, a.picture_url
      FROM post_targets t JOIN accounts a ON a.id = t.account_id
      WHERE t.post_id = ? ORDER BY a.platform, a.name
    `).all(row.id),
  };
}

export function listPosts({ status } = {}) {
  const rows = status
    ? db.prepare('SELECT * FROM posts WHERE status = ? ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT 2000').all(status)
    : db.prepare('SELECT * FROM posts ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT 2000').all();
  return rows.map(hydrate);
}

export function getPost(id) {
  return hydrate(db.prepare('SELECT * FROM posts WHERE id = ?').get(id));
}

export function createPost({ text, media, options = {}, scheduledAt, status, accountIds }) {
  return tx(() => {
    const now = nowIso();
    const { lastInsertRowid } = db.prepare(
      'INSERT INTO posts (text, media, options, scheduled_at, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(text, JSON.stringify(media), JSON.stringify(options), scheduledAt ?? null, status, now, now);
    const ins = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?, ?)');
    for (const accountId of accountIds) ins.run(lastInsertRowid, accountId);
    return Number(lastInsertRowid);
  });
}

export function updatePost(id, { text, media, options = {}, scheduledAt, status, accountIds }) {
  return tx(() => {
    db.prepare('UPDATE posts SET text = ?, media = ?, options = ?, scheduled_at = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(text, JSON.stringify(media), JSON.stringify(options), scheduledAt ?? null, status, nowIso(), id);
    const keep = new Set(accountIds.map(Number));
    const existing = db.prepare('SELECT id, account_id FROM post_targets WHERE post_id = ?').all(id);
    for (const t of existing) {
      if (!keep.has(t.account_id)) db.prepare('DELETE FROM post_targets WHERE id = ?').run(t.id);
    }
    const have = new Set(existing.map((t) => t.account_id));
    const ins = db.prepare('INSERT INTO post_targets (post_id, account_id) VALUES (?, ?)');
    for (const accountId of keep) if (!have.has(accountId)) ins.run(id, accountId);
    // Editing resets failed targets so they are attempted again.
    db.prepare("UPDATE post_targets SET status = 'pending', error = NULL WHERE post_id = ? AND status <> 'published'").run(id);
  });
}

export function deletePost(id) {
  return db.prepare('DELETE FROM posts WHERE id = ?').run(id).changes > 0;
}

/** Atomically move a post into 'publishing'. Returns true if this caller won the claim. */
export function claimPostForPublishing(id, fromStatuses) {
  const marks = fromStatuses.map(() => '?').join(', ');
  return db.prepare(`UPDATE posts SET status = 'publishing', updated_at = ? WHERE id = ? AND status IN (${marks})`)
    .run(nowIso(), id, ...fromStatuses).changes === 1;
}

export function setScheduledAt(id, iso) {
  db.prepare('UPDATE posts SET scheduled_at = ?, updated_at = ? WHERE id = ?').run(iso, nowIso(), id);
}

export function setPostStatus(id, status) {
  db.prepare('UPDATE posts SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
}

export function updateTarget(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE post_targets SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .run(...keys.map((k) => fields[k] ?? null), id);
}

/** Derive the post's status from its targets after a publishing run. */
export function finalizePostStatus(id) {
  const targets = db.prepare('SELECT status FROM post_targets WHERE post_id = ?').all(id);
  const published = targets.filter((t) => t.status === 'published').length;
  let status = 'failed';
  if (targets.length && published === targets.length) status = 'published';
  else if (published > 0) status = 'partial';
  setPostStatus(id, status);
  return status;
}

export function duePostIds(nowIsoStr) {
  return db.prepare("SELECT id FROM posts WHERE status = 'scheduled' AND scheduled_at <= ? ORDER BY scheduled_at")
    .all(nowIsoStr).map((r) => r.id);
}

/** After a crash or restart, nothing can still be publishing. Fail those targets rather than risk a duplicate post. */
export function recoverInterruptedPublishing() {
  const posts = db.prepare("SELECT id FROM posts WHERE status = 'publishing'").all();
  for (const { id } of posts) {
    db.prepare(`UPDATE post_targets SET status = 'failed',
      error = 'SoundWave Social Post stopped while this was publishing. Check the account to see whether it went out before retrying.'
      WHERE post_id = ? AND status IN ('publishing', 'pending')`).run(id);
    finalizePostStatus(id);
  }
  return posts.length;
}

/* ---------------- performance metrics ---------------- */

export function upsertMetrics(accountId, rows) {
  const now = nowIso();
  const stmt = db.prepare(`
    INSERT INTO media_metrics (account_id, media_id, posted_at, media_type, caption, permalink,
                               likes, comments, shares, saves, reach, views, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (account_id, media_id) DO UPDATE SET
      posted_at = excluded.posted_at, media_type = excluded.media_type, caption = excluded.caption,
      permalink = excluded.permalink, likes = excluded.likes, comments = excluded.comments,
      shares = excluded.shares, saves = excluded.saves, reach = excluded.reach, views = excluded.views,
      synced_at = excluded.synced_at
  `);
  tx(() => {
    for (const r of rows) {
      stmt.run(accountId, String(r.media_id), r.posted_at, r.media_type ?? null, r.caption ?? null, r.permalink ?? null,
        r.likes ?? null, r.comments ?? null, r.shares ?? null, r.saves ?? null, r.reach ?? null, r.views ?? null, now);
    }
  });
}

export function metricsForAccount(accountId) {
  return db.prepare('SELECT * FROM media_metrics WHERE account_id = ? ORDER BY posted_at DESC').all(accountId);
}


/* ---------------- follower activity ---------------- */

export function getActivity(accountId) {
  const row = db.prepare('SELECT * FROM audience_activity WHERE account_id = ?').get(accountId);
  if (!row) return null;
  return { ...row, grid: JSON.parse(row.grid), inputs: row.inputs ? JSON.parse(row.inputs) : null };
}

export function setActivity(accountId, { source, timezone, grid, inputs }) {
  db.prepare(`
    INSERT INTO audience_activity (account_id, source, timezone, grid, inputs, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (account_id) DO UPDATE SET source = excluded.source, timezone = excluded.timezone,
      grid = excluded.grid, inputs = excluded.inputs, updated_at = excluded.updated_at
  `).run(accountId, source, timezone, JSON.stringify(grid), inputs ? JSON.stringify(inputs) : null, nowIso());
}

export function deleteActivity(accountId) {
  return db.prepare('DELETE FROM audience_activity WHERE account_id = ?').run(accountId).changes > 0;
}
