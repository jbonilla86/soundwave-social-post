import * as db from './db.js';
import { publishFacebook, publishInstagram } from './meta.js';
import { publishTikTok } from './tiktok.js';
import { config } from './config.js';

const PUBLISHABLE = ['draft', 'scheduled', 'failed', 'partial'];

/** Publish every target of a post that has not gone out yet. Safe to call concurrently: only one caller wins. */
export async function publishPost(id, { fromStatuses = PUBLISHABLE } = {}) {
  if (!db.claimPostForPublishing(id, fromStatuses)) {
    throw new Error('This post is already publishing or has been published.');
  }
  try {
    const post = db.getPost(id);
    const targets = post.targets.filter((t) => t.status !== 'published');
    for (const target of targets) {
      db.updateTarget(target.id, { status: 'publishing', error: null });
      try {
        const account = db.getAccountWithToken(target.account_id);
        if (!account) throw new Error('This account was removed.');
        const publish = { instagram: publishInstagram, facebook: publishFacebook, tiktok: publishTikTok }[account.platform];
        const r = await publish(account, post);
        db.updateTarget(target.id, {
          status: 'published',
          external_id: r.externalId,
          permalink: r.permalink,
          error: null,
          published_at: new Date().toISOString(),
        });
        console.log(`[publish] post ${id} -> ${account.platform} "${account.name}" ok (${r.externalId})`);
      } catch (err) {
        db.updateTarget(target.id, { status: 'failed', error: err.message || String(err) });
        console.warn(`[publish] post ${id} -> target ${target.id} failed: ${err.message}`);
      }
    }
  } finally {
    db.finalizePostStatus(id);
  }
  return db.getPost(id);
}

let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    for (const id of db.duePostIds(new Date().toISOString())) {
      await publishPost(id, { fromStatuses: ['scheduled'] }).catch((err) => console.warn(`[scheduler] post ${id}: ${err.message}`));
    }
  } finally {
    running = false;
  }
}

export function startScheduler() {
  const recovered = db.recoverInterruptedPublishing();
  if (recovered) console.warn(`[scheduler] marked ${recovered} interrupted post(s) as failed`);
  tick();
  return setInterval(tick, config.schedulerIntervalMs);
}
