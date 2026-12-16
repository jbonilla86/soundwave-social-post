// SoundWave Social Post front end: plain DOM, no framework. Elements are built with h() so no user text is parsed as HTML.

const LIMITS = { instagram: 2200, facebook: 63206, tiktok: 2200 };
const PLATFORM_NAME = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
const TIKTOK_PRIVACY = [['SELF_ONLY', 'Only me (private)'], ['MUTUAL_FOLLOW_FRIENDS', 'Friends'], ['FOLLOWER_OF_CREATOR', 'Followers'], ['PUBLIC_TO_EVERYONE', 'Everyone']];
const handle = (a) => (a.platform === 'facebook' ? a.name : `@${a.username || a.name}`);
const EDITABLE = ['draft', 'scheduled', 'failed'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const state = {
  status: null,
  accounts: [],
  posts: [],
  month: firstOfMonth(new Date()),
  postsFilter: 'all',
  insights: null,
  composerOpen: false,
};

/* ---------------- utils ---------------- */

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'muted') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

function icon(d, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}
const I = {
  plus: 'M12 5v14M5 12h14',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  key: 'M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z',
  x: 'M6 6l12 12M18 6 6 18',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
};

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body instanceof Blob) {
    init.body = opts.body;
    init.headers['content-type'] = opts.body.type || 'application/octet-stream';
  } else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg, bad = false) {
  const el = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}

function firstOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
function pad(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function hm(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDateTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;

function postWhen(p) { return p.scheduled_at ? new Date(p.scheduled_at) : null; }
function snippet(text, n = 80) { const t = (text || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t || '(no text)'; }

function avatar(acct) {
  const initial = (acct.name || acct.username || '?').trim()[0]?.toUpperCase() || '?';
  return h('span', { class: 'avatar', title: `${acct.name || ''}${acct.username ? ' @' + acct.username : ''} (${acct.platform})` },
    acct.picture_url ? h('img', { src: acct.picture_url, alt: '', referrerpolicy: 'no-referrer' }) : h('span', { class: 'ph' }, initial),
    h('span', { class: 'pf ' + acct.platform }));
}

function platformDots(targets) {
  const set = [...new Set(targets.map((t) => t.platform))];
  return h('span', { class: 'pdots' }, set.map((p) => h('span', { class: 'pdot ' + p })));
}

function mediaThumb(item, cls = '') {
  return item.type === 'video'
    ? h('video', { src: item.url, muted: true, preload: 'metadata', playsinline: true, class: cls })
    : h('img', { src: item.url, alt: '', class: cls, loading: 'lazy', referrerpolicy: 'no-referrer' });
}

/* ---------------- data ---------------- */

async function loadAll() {
  const [status, accounts, posts] = await Promise.all([api('/api/status'), api('/api/accounts'), api('/api/posts')]);
  Object.assign(state, { status, accounts, posts });
  const foot = document.getElementById('schedulerNote');
  foot.replaceChildren(h('span', { class: 'dot' }), `Auto-publish is on while SoundWave Social Post runs. Times are in ${tzName}.`);
}

async function refreshPosts() {
  state.posts = await api('/api/posts');
}

/* ---------------- routing ---------------- */

function route() {
  let [, view = 'home', query = ''] = /^#\/?([^?]*)\??(.*)$/.exec(location.hash) || [];
  if (!view) view = 'home';
  const params = new URLSearchParams(query);
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('active', a.dataset.view === view);
  window.scrollTo(0, 0);
  const main = document.getElementById('main');
  if (view === 'posts' && params.get('filter')) state.postsFilter = params.get('filter');
  if (view === 'posts') main.replaceChildren(renderPosts());
  else if (view === 'accounts') main.replaceChildren(renderAccounts(params));
  else if (view === 'insights') main.replaceChildren(renderInsights());
  else if (view === 'planner') main.replaceChildren(renderPlanner());
  else main.replaceChildren(renderHome());
  return { view, params };
}

function rerender() { if (!state.composerOpen) route(); }

/* ---------------- home ---------------- */

function greeting() {
  const hr = new Date().getHours();
  return hr < 5 ? 'Working late' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
}

const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const fmtDayShort = new Intl.DateTimeFormat(undefined, { weekday: 'short' });

function publishedAt(p) {
  const times = p.targets.map((t) => t.published_at).filter(Boolean).sort();
  return times.length ? new Date(times[times.length - 1]) : null;
}

function renderHome() {
  const root = h('div', { class: 'home' });
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekEnd = new Date(startToday.getTime() + 7 * 864e5);
  const monthAgo = new Date(now.getTime() - 30 * 864e5);
  const analytic = state.accounts.filter((a) => a.platform !== 'facebook');

  function paint() {
    const scheduled = state.posts.filter((p) => p.status === 'scheduled' && postWhen(p) >= now)
      .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    const thisWeek = scheduled.filter((p) => postWhen(p) < weekEnd);
    const published = state.posts.filter((p) => (p.status === 'published' || p.status === 'partial') && publishedAt(p) >= monthAgo);
    const problems = state.posts.filter((p) => p.status === 'failed' || p.status === 'partial');
    const drafts = state.posts.filter((p) => p.status === 'draft');

    const summary = [
      thisWeek.length ? `${thisWeek.length} post${thisWeek.length === 1 ? '' : 's'} going out this week` : 'Nothing scheduled this week yet',
      problems.length ? `${problems.length} need${problems.length === 1 ? 's' : ''} attention` : null,
    ].filter(Boolean).join(' · ') + '.';

    const hero = h('section', { class: 'hero card' },
      h('div', { class: 'hero-text' },
        h('div', { class: 'eyebrow' }, fmtDay.format(now)),
        h('h1', {}, `${greeting()}.`),
        h('p', {}, state.accounts.length ? summary : 'Connect your accounts to start planning, publishing and learning when your audience shows up.')),
      h('div', { class: 'hero-actions' },
        state.accounts.length
          ? h('button', { class: 'btn primary lg', onclick: () => openComposer(null) }, icon(I.plus), 'New post')
          : h('a', { class: 'btn primary lg', href: '#/accounts' }, 'Connect accounts'),
        h('a', { class: 'btn lg', href: '#/planner' }, 'Open planner')),
      h('div', { class: 'hero-wave', 'aria-hidden': 'true' }, Array.from({ length: 48 }, (_, i) =>
        h('span', { style: `--h:${Math.round(18 + 70 * Math.abs(Math.sin(i * 0.42) * Math.cos(i * 0.13)))}%; --d:${(i % 12) * 0.12}s` }))));

    const stat = (label, value, hint, href, tone = '') => h('a', { class: 'stat card ' + tone, href },
      h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), h('div', { class: 'stat-hint' }, hint));
    const followers = state.accounts.reduce((n, a) => n + (Number(a.followers_count) || 0), 0);
    const stats = h('section', { class: 'stats' },
      stat('Scheduled', scheduled.length, thisWeek.length ? `${thisWeek.length} in the next 7 days` : 'none in the next 7 days', '#/posts?filter=scheduled'),
      stat('Published', published.length, 'in the last 30 days', '#/posts?filter=published'),
      stat('Needs attention', problems.length, problems.length ? 'failed or partly published' : 'all clear', '#/posts?filter=failed', problems.length ? 'alert' : ''),
      stat('Audience', followers ? followers.toLocaleString() : state.accounts.length, followers ? `followers across ${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'}` : 'connected accounts', '#/accounts'));

    // Week strip
    const days = Array.from({ length: 7 }, (_, i) => new Date(startToday.getTime() + i * 864e5));
    const week = h('section', { class: 'card week' },
      h('div', { class: 'block-head' }, h('h2', {}, 'This week'), h('span', { class: 'spacer' }),
        h('a', { class: 'link', href: '#', onclick: (e) => { e.preventDefault(); openCalendarConnect(); } }, 'Add to calendar'),
        h('a', { class: 'link', href: '#/planner' }, 'Planner →')),
      h('div', { class: 'week-grid' }, days.map((d, i) => {
        const items = scheduled.filter((p) => { const w = postWhen(p); return w >= d && w < new Date(d.getTime() + 864e5); });
        return h('button', { class: 'week-day' + (i === 0 ? ' today' : ''), onclick: () => (items[0] ? openComposer(items[0]) : openComposer(null, d)) },
          h('span', { class: 'wd' }, i === 0 ? 'Today' : fmtDayShort.format(d)),
          h('span', { class: 'dn' }, d.getDate()),
          h('span', { class: 'wd-dots' }, items.slice(0, 4).map((p) => platformDots(p.targets))),
          h('span', { class: 'wd-count' }, items.length ? `${items.length} post${items.length === 1 ? '' : 's'}` : '—'));
      })));

    // Up next
    const upNext = h('section', { class: 'card list-block' },
      h('div', { class: 'block-head' }, h('h2', {}, 'Up next'), h('span', { class: 'spacer' }), h('a', { class: 'link', href: '#/posts?filter=scheduled' }, 'All scheduled →')),
      scheduled.length ? h('div', { class: 'timeline' }, scheduled.slice(0, 5).map((p) => h('button', { class: 'tl-item', onclick: () => openComposer(p) },
        h('div', { class: 'tl-when' }, h('b', {}, fmtTime.format(postWhen(p))), h('span', {}, fmtDayShort.format(postWhen(p)) + ' ' + postWhen(p).getDate())),
        h('div', { class: 'tl-body' }, h('div', { class: 'tl-text' }, snippet(p.text, 90)), h('span', { class: 'avatars' }, p.targets.map(avatar))),
        p.media?.[0] ? mediaThumb(p.media[0], 'thumb') : null)))
        : h('div', { class: 'empty-inline' }, 'Nothing queued. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openComposer(null); } }, 'Schedule a post'), drafts.length ? ` or finish one of your ${drafts.length} drafts.` : '.'));

    // Best times
    const picks = bestTimePicks(analytic.map((a) => a.id)).slice(0, 4);
    const best = h('section', { class: 'card list-block best' },
      h('div', { class: 'block-head' }, h('h2', {}, 'Best times coming up'), h('span', { class: 'spacer' }), h('a', { class: 'link', href: '#/insights' }, 'Insights →')),
      !analytic.length ? h('div', { class: 'empty-inline' }, 'Connect Instagram or TikTok to see when your posts land best.')
        : !state.insights ? h('div', { class: 'empty-inline' }, 'Loading…')
          : picks.length ? picks.map((pk) => h('div', { class: 'slot' },
            h('div', { class: 'slot-when' }, `${fmtDayShort.format(pk.when)} ${fmtTime.format(pk.when)}`),
            h('div', { class: 'slot-why' }, h('div', {}, pk.label), h('div', { class: 'sub' }, pk.reason)),
            h('button', { class: 'btn ghost', title: 'Plan a post for this time', onclick: () => openComposer(null, null, { when: pk.when, accountIds: analytic.filter((a) => pk.label.split(', ').includes(handle(a))).map((a) => a.id) }) }, icon(I.plus, 14))))
            : h('div', { class: 'empty-inline' }, 'No standout times yet. Sync your data on the ', h('a', { href: '#/insights' }, 'Insights'), ' page, or add follower activity.'));

    // Attention
    const attention = problems.length ? h('section', { class: 'card list-block attention' },
      h('div', { class: 'block-head' }, h('h2', {}, 'Needs attention')),
      problems.slice(0, 4).map((p) => h('button', { class: 'tl-item', onclick: () => openComposer(p) },
        h('div', { class: 'tl-body' }, h('div', { class: 'tl-text' }, snippet(p.text, 90)),
          h('div', { class: 'sub' }, p.targets.filter((t) => t.status === 'failed').map((t) => t.error).filter(Boolean)[0] || 'Some targets failed.')),
        h('span', { class: 'badge ' + p.status }, p.status)))) : null;

    // Accounts
    const accounts = h('section', { class: 'card list-block' },
      h('div', { class: 'block-head' }, h('h2', {}, 'Accounts'), h('span', { class: 'spacer' }), h('a', { class: 'link', href: '#/accounts' }, 'Manage →')),
      state.accounts.length ? h('div', { class: 'acct-row' }, state.accounts.map((a) => h('div', { class: 'acct-mini' }, avatar(a),
        h('div', { class: 'info' }, h('div', { class: 'name' }, handle(a)),
          h('div', { class: 'sub' }, PLATFORM_NAME[a.platform], a.followers_count != null ? ` · ${Number(a.followers_count).toLocaleString()}` : '')))))
        : null,
      connectPrompts().length ? h('div', { class: 'home-connect' }, connectPrompts()) : null);

    root.replaceChildren(hero, stats,
      h('div', { class: 'home-grid' },
        h('div', { class: 'home-col' }, week, upNext, attention),
        h('div', { class: 'home-col' }, best, accounts)));
  }

  paint();
  if (analytic.length && !state.insights) loadInsights().then(() => { if (root.isConnected) paint(); }, () => {});
  return root;
}

/* ---------------- planner ---------------- */

function renderPlanner() {
  const month = state.month;
  const start = new Date(month);
  start.setDate(1 - ((month.getDay() + 6) % 7)); // back to Monday
  const today = new Date();

  const byDay = new Map();
  for (const p of state.posts) {
    const d = postWhen(p);
    if (!d) continue;
    const key = ymd(d);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(p);
  }
  for (const list of byDay.values()) list.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));

  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const posts = byDay.get(ymd(d)) || [];
    const shown = posts.slice(0, 4);
    cells.push(h('div', {
      class: 'day' + (d.getMonth() !== month.getMonth() ? ' other' : '') + (sameDay(d, today) ? ' today' : ''),
      onclick: (e) => { if (e.target.closest('.chip')) return; openComposer(null, d); },
    },
      h('span', { class: 'num' }, d.getDate()),
      h('span', { class: 'add' }, icon(I.plus, 14)),
      shown.map((p) => h('div', { class: 'chip ' + p.status, title: `${p.status}: ${snippet(p.text, 200)}`, onclick: () => openComposer(p) },
        h('span', { class: 't' }, fmtTime.format(postWhen(p))),
        platformDots(p.targets),
        h('span', { class: 'x' }, snippet(p.text, 40)))),
      posts.length > shown.length ? h('span', { class: 'more' }, `+${posts.length - shown.length} more`) : null,
    ));
  }

  const drafts = state.posts.filter((p) => p.status === 'draft' && !p.scheduled_at);
  const now = Date.now();
  const upcoming = state.posts
    .filter((p) => p.status === 'scheduled' && new Date(p.scheduled_at).getTime() >= now - 60_000)
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at)).slice(0, 6);
  const problems = state.posts.filter((p) => p.status === 'failed' || p.status === 'partial').slice(0, 6);

  const sideItem = (p) => h('div', { class: 'item', onclick: () => openComposer(p) },
    h('div', { class: 'snip' }, snippet(p.text, 120)),
    h('div', { class: 'meta' }, h('span', { class: 'avatars' }, p.targets.map(avatar)),
      p.scheduled_at ? fmtDateTime.format(postWhen(p)) : 'No date'));

  const sideBlock = (title, list, emptyText) => h('div', { class: 'card side-list' },
    h('h3', {}, title), list.length ? list.map(sideItem) : h('div', { class: 'empty' }, emptyText));

  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, fmtMonth.format(month)),
      h('div', { class: 'btn-group' },
        h('button', { class: 'btn icon', title: 'Previous month', onclick: () => { state.month = new Date(month.getFullYear(), month.getMonth() - 1, 1); route(); } }, icon(I.left)),
        h('button', { class: 'btn', onclick: () => { state.month = firstOfMonth(new Date()); route(); } }, 'Today'),
        h('button', { class: 'btn icon', title: 'Next month', onclick: () => { state.month = new Date(month.getFullYear(), month.getMonth() + 1, 1); route(); } }, icon(I.right))),
      h('span', { class: 'sub' }, tzName),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: openCalendarConnect }, icon(I.cal), 'Add to calendar'),
      !state.accounts.length ? h('a', { class: 'btn', href: '#/accounts' }, 'Connect accounts') : null,
    ),
    h('div', { class: 'planner' },
      h('div', { class: 'card cal' },
        h('div', { class: 'cal-head' }, WEEKDAYS.map((d) => h('div', {}, d))),
        h('div', { class: 'cal-grid' }, cells)),
      h('div', { class: 'side-stack' },
        problems.length ? sideBlock('Needs attention', problems, '') : null,
        sideBlock('Up next', upcoming, 'Nothing scheduled.'),
        sideBlock('Unscheduled drafts', drafts, 'No drafts without a date.'))));
}

/* ---------------- posts list ---------------- */

function renderPosts() {
  const filters = [['all', 'All'], ['scheduled', 'Scheduled'], ['draft', 'Drafts'], ['published', 'Published'], ['failed', 'Failed']];
  const f = state.postsFilter;
  const list = state.posts.filter((p) => f === 'all' || p.status === f || (f === 'failed' && p.status === 'partial'));

  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, 'Posts'),
      h('div', { class: 'tabs' }, filters.map(([k, label]) =>
        h('button', { class: k === f ? 'on' : '', onclick: () => { state.postsFilter = k; route(); } }, label)))),
    h('div', { class: 'card' },
      list.length
        ? h('table', { class: 'posts' },
          h('thead', {}, h('tr', {}, ['When', 'Accounts', 'Post', 'Media', 'Status'].map((t) => h('th', {}, t)))),
          h('tbody', {}, list.map((p) => h('tr', { onclick: () => openComposer(p) },
            h('td', { class: 'when' }, p.scheduled_at ? fmtDateTime.format(postWhen(p)) : '—'),
            h('td', {}, h('span', { class: 'avatars' }, p.targets.map(avatar))),
            h('td', { class: 'text' }, h('div', { class: 'snip' }, snippet(p.text, 140))),
            h('td', {}, p.media[0] ? mediaThumb(p.media[0], 'thumb') : '—'),
            h('td', {}, h('span', { class: 'badge ' + p.status }, p.status))))))
        : h('div', { class: 'empty-state' }, h('h3', {}, 'No posts here yet'), 'Use New post to draft or schedule one.')));
}

/* ---------------- accounts ---------------- */

function renderAccounts(params) {
  const st = state.status;
  if (params.get('connected')) {
    toast(`Connected ${params.get('connected')} account(s).`);
    history.replaceState(null, '', '#/accounts');
  }
  if (params.get('error')) {
    toast(params.get('error'), true);
    history.replaceState(null, '', '#/accounts');
  }

  const tokenInput = h('input', { type: 'password', placeholder: 'Paste a user access token from Graph API Explorer', autocomplete: 'off' });
  const tokenForm = h('form', {
    class: 'token-form',
    onsubmit: async (e) => {
      e.preventDefault();
      const btn = e.currentTarget.querySelector('button');
      btn.disabled = true;
      try {
        const r = await api('/api/accounts/token', { method: 'POST', body: { token: tokenInput.value } });
        toast(`Imported ${r.facebook} Facebook page(s) and ${r.instagram} Instagram account(s).`);
        await loadAll();
        route();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    },
  }, tokenInput, h('button', { class: 'btn', type: 'submit' }, 'Import'));

  const setup = h('div', { class: 'card setup' },
    h('h2', {}, st.metaConfigured ? 'Connect Facebook Pages and Instagram' : 'Set up your Meta app'),
    st.metaConfigured
      ? h('p', {}, 'Sign in with Facebook and choose the Pages to manage. SoundWave Social Post also picks up the Instagram professional account linked to each Page. Your tokens stay in data/soundwave.db on this computer.')
      : [
        h('p', {}, 'SoundWave Social Post talks to Meta directly through your own developer app. Nothing goes through a third-party service. One-time setup:'),
        h('ol', {},
          h('li', {}, 'At ', h('a', { href: 'https://developers.facebook.com/apps', target: '_blank', rel: 'noopener' }, 'developers.facebook.com/apps'), ', create a Business app.'),
          h('li', {}, 'Add Facebook Login (or Facebook Login for Business) and the Instagram Graph API.'),
          h('li', {}, 'Under Facebook Login → Settings, add this Valid OAuth Redirect URI: ', h('span', { class: 'code' }, st.redirectUri)),
          h('li', {}, 'In your app\'s Settings → Basic, copy the App ID and App Secret. Then click ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openKeysEditor(); } }, 'App keys'), ' here and paste them in.')),
        h('p', {}, 'Leave the app in Development mode: as its admin you can use it on your own Pages and Instagram accounts without App Review.'),
      ],
    h('div', { class: 'connect-row' },
      h('a', { class: 'btn primary' + (st.metaConfigured ? '' : ' disabled'), href: st.metaConfigured ? '/auth/meta/start' : null, 'aria-disabled': st.metaConfigured ? null : 'true', style: st.metaConfigured ? '' : 'opacity:.5;pointer-events:none' },
        state.accounts.some((a) => a.platform !== 'tiktok') ? 'Reconnect / add Pages' : 'Connect with Facebook'),
      h('span', { class: 'sub', style: 'color:var(--ink-3);font-size:13px' }, `Graph API ${st.graphVersion}`)),
    h('details', {},
      h('summary', {}, 'Or paste an access token instead'),
      h('p', {}, 'In Graph API Explorer, pick your app, add the permissions pages_show_list, pages_read_engagement, pages_manage_posts, business_management, instagram_basic and instagram_content_publish, then Generate Access Token and paste it here.'),
      tokenForm));

  const fb = state.accounts.filter((a) => a.platform === 'facebook');
  const ig = state.accounts.filter((a) => a.platform === 'instagram');
  const tt = state.accounts.filter((a) => a.platform === 'tiktok');

  const pasteInput = h('input', { type: 'url', placeholder: 'https://… address TikTok sent you to (contains ?code=)' });
  const pasteForm = h('form', {
    class: 'token-form',
    onsubmit: async (e) => {
      e.preventDefault();
      const btn = e.currentTarget.querySelector('button');
      btn.disabled = true;
      try {
        const r = await api('/api/accounts/tiktok/complete', { method: 'POST', body: { url: pasteInput.value } });
        toast(`Connected TikTok: ${r.name}.`);
        await loadAll(); route();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    },
  }, pasteInput, h('button', { class: 'btn', type: 'submit' }, 'Finish'));

  const tiktokSetup = h('div', { class: 'card setup' },
    h('h2', {}, st.tiktokConfigured ? 'Connect TikTok' : 'Set up your TikTok app'),
    st.tiktokConfigured
      ? h('p', {}, 'Sign in with TikTok to post videos and read their stats. The login lasts a day and refreshes automatically for up to a year.')
      : [
        h('p', {}, 'TikTok also works through your own developer app. One-time setup:'),
        h('ol', {},
          h('li', {}, 'At ', h('a', { href: 'https://developers.tiktok.com/apps', target: '_blank', rel: 'noopener' }, 'developers.tiktok.com'), ', create an app and add Login Kit, Content Posting API (Direct Post) and the Display API.'),
          h('li', {}, 'Request the scopes user.info.basic, user.info.profile, user.info.stats, video.list and video.publish.'),
          h('li', {}, 'Register a redirect URI (TikTok needs an https address; see the setup guide), and add your TikTok account as a sandbox target user.'),
          h('li', {}, 'Click ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openKeysEditor(); } }, 'App keys'), ' and paste the client key, client secret and that redirect URI.')),
      ],
    h('div', { class: 'connect-row' },
      h('a', { class: 'btn primary', href: st.tiktokConfigured ? '/auth/tiktok/start' : null, style: st.tiktokConfigured ? '' : 'opacity:.5;pointer-events:none', target: st.tiktokPasteBack ? '_blank' : null }, tt.length ? 'Reconnect TikTok' : 'Connect TikTok'),
      h('span', { class: 'sub', style: 'color:var(--ink-3);font-size:13px' }, `New posts default to ${st.tiktokDefaultPrivacy}`)),
    st.tiktokConfigured && st.tiktokPasteBack ? [
      h('p', {}, 'Your redirect URI is ', h('span', { class: 'code' }, st.tiktokRedirect), '. After you approve, copy the full address from that tab and paste it here:'),
      pasteForm] : null,
    h('p', { style: 'font-size:13px' }, 'Until TikTok approves your app in its audit, posts can only be published as "Only me". You can make them public afterwards in the TikTok app.'));
  const grid = (list) => h('div', { class: 'accounts-grid' }, list.map((a) => h('div', { class: 'card acct' },
    avatar(a),
    h('div', { class: 'info' },
      h('div', { class: 'name' }, a.name || a.username),
      h('div', { class: 'handle' }, a.platform === 'facebook' ? `Page ${a.external_id}` : `@${a.username || a.name}`),
      a.sync_error ? h('div', { class: 'handle', style: 'color:var(--bad)' }, `Sync: ${a.sync_error}`) : null),
    h('button', {
      class: 'btn ghost icon danger', title: 'Remove from SoundWave Social Post',
      onclick: async () => {
        if (!confirm(`Remove ${a.name || a.username} from SoundWave Social Post? Its posts' targets for this account are deleted too. Nothing changes on ${a.platform}.`)) return;
        try { await api(`/api/accounts/${a.id}`, { method: 'DELETE' }); await loadAll(); route(); toast('Account removed.'); }
        catch (err) { toast(err.message, true); }
      },
    }, icon(I.trash)))));

  return h('div', {},
    h('div', { class: 'page-head' }, h('h1', {}, 'Accounts'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => openKeysEditor() }, icon(I.key), 'App keys')),
    setup,
    st.publicMediaBaseUrl ? null : h('div', { class: 'note', style: 'margin-bottom:20px' },
      'Instagram fetches media from a public URL. Use https:// media links, or set a Public media address under App keys so files you upload here can reach Instagram (see the setup guide). Facebook and TikTok accept uploaded files directly.'),
    fb.length ? [h('div', { class: 'section-title' }, `Facebook Pages (${fb.length})`), grid(fb)] : null,
    ig.length ? [h('div', { class: 'section-title' }, `Instagram (${ig.length})`), grid(ig)] : null,
    h('div', { style: 'height:20px' }),
    tiktokSetup,
    tt.length ? [h('div', { class: 'section-title' }, `TikTok (${tt.length})`), grid(tt)] : null,
    !state.accounts.length ? h('div', { class: 'card empty-state' }, h('h3', {}, 'No accounts yet'), 'Connect Facebook/Instagram or TikTok to get started.') : null);
}

/* ---------------- best times ---------------- */

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const fmtSlot = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric' });
const fmtHour = (hr) => new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(new Date(2000, 0, 1, hr));

/** Next time (after now + 15 min) that falls on weekday (Mon=0) at hour, in this browser's time zone. */
function nextOccurrence(weekday, hour) {
  const now = new Date();
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, hour, 0, 0, 0);
    if ((d.getDay() + 6) % 7 === weekday && d.getTime() > now.getTime() + 15 * 60_000) return d;
  }
  return null;
}

async function loadInsights() {
  state.insights = await api(`/api/insights?tz=${encodeURIComponent(tzName)}`);
  return state.insights;
}

/** Upcoming best slots for the chosen accounts, from their own post history. */
function bestTimePicks(accountIds) {
  const ins = state.insights;
  if (!ins) return [];
  const out = [];
  for (const id of accountIds) {
    const acct = state.accounts.find((a) => a.id === id);
    if (!acct || acct.platform === 'facebook') continue;
    const st = ins.stats.find((x) => x.account.id === id);
    const slots = st?.top_slots?.length
      ? st.top_slots.slice(0, 3).map((t) => ({ ...t, reason: `${t.posts} post(s), ${t.adjusted}× typical` }))
      : (st?.audience?.peaks || []).slice(0, 3).map((t) => ({ ...t, reason: `Followers online: ${t.level}× average` }));
    for (const t of slots) {
      const when = nextOccurrence(WD.indexOf(t.weekday), t.hour);
      if (when) out.push({ when, label: handle(acct), reason: t.reason });
    }
  }
  out.sort((a, b) => a.when - b.when);
  const byTime = new Map();
  for (const p of out) {
    const k = p.when.getTime();
    if (!byTime.has(k)) byTime.set(k, { ...p, labels: [p.label] });
    else if (!byTime.get(k).labels.includes(p.label)) byTime.get(k).labels.push(p.label);
  }
  return [...byTime.values()].map((p) => ({ ...p, label: p.labels.join(', ') })).slice(0, 6);
}

/* ---------------- insights ---------------- */

function renderInsights() {
  const root = h('div', {});
  const analytic = state.accounts.filter((a) => a.platform === 'instagram' || a.platform === 'tiktok');

  const head = (busy) => h('div', { class: 'page-head' },
    h('h1', {}, 'Insights'), h('span', { class: 'sub' }, `Times in ${tzName}`), h('span', { class: 'spacer' }),
    h('button', { class: 'btn primary', disabled: busy || !analytic.length, onclick: sync }, icon(I.refresh), 'Sync data'));

  async function sync() {
    paint(true, 'Pulling your latest posts from Instagram and TikTok…');
    try {
      const { results } = await api('/api/insights/sync', { method: 'POST' });
      const errs = results.filter((r) => r.error);
      toast(errs.length ? `Synced with ${errs.length} error(s). See the account cards.` : `Synced ${results.reduce((n, r) => n + (r.posts || 0), 0)} posts.`, errs.length > 0);
      state.accounts = await api('/api/accounts');
    } catch (err) { toast(err.message, true); }
    await loadInsights().catch(() => {});
    paint(false);
  }

  function paint(busy, msg) {
    const ins = state.insights;
    if (!analytic.length) {
      root.replaceChildren(head(false),
        h('p', { class: 'intro' }, 'Connect an account whenever you\'re ready. Insights then shows when your posts do best and when your followers are online.'),
        h('div', { class: 'insight-grid' }, connectPrompts()));
      return;
    }
    if (!ins) { root.replaceChildren(head(true), h('div', { class: 'card empty-state' }, 'Loading…')); return; }
    root.replaceChildren(...[
      head(busy),
      busy ? h('div', { class: 'note', style: 'margin-bottom:16px' }, msg) : null,
      h('p', { class: 'intro' }, 'Each post is compared with that account\'s typical post (1× = typical). Click + on a slot to plan a post for its next occurrence.'),
      h('div', { class: 'insight-grid' }, ins.stats.map(renderAccountInsight), connectPrompts()),
    ].filter(Boolean));
  }

  paint(false);
  if (!state.insights) loadInsights().then(() => paint(false), (err) => toast(err.message, true));
  return root;
}

/** Cards inviting the user to connect the platforms they haven't linked yet. */
function connectPrompts() {
  const have = new Set(state.accounts.map((a) => a.platform));
  const st = state.status;
  const card = (platform, title, body, ready) => h('div', { class: 'card connect-card' },
    h('div', { class: 'insight-head' },
      h('span', { class: 'avatar' }, h('span', { class: 'ph' }, platform === 'tiktok' ? 'T' : 'I'), h('span', { class: 'pf ' + platform })),
      h('div', { class: 'info' }, h('div', { class: 'name' }, title), h('div', { class: 'handle' }, 'Not connected yet'))),
    h('p', {}, body),
    h('div', { class: 'connect-row' },
      ready
        ? h('a', { class: 'btn primary', href: platform === 'tiktok' ? '/auth/tiktok/start' : '/auth/meta/start', target: platform === 'tiktok' && st.tiktokPasteBack ? '_blank' : null }, `Connect ${PLATFORM_NAME[platform]}`)
        : h('a', { class: 'btn', href: '#/accounts' }, 'Set up on Accounts page'),
      h('span', { class: 'sub' }, ready ? 'Takes about a minute' : 'Needs a one-time developer app setup first')));
  return [
    have.has('instagram') ? null : card('instagram', 'Instagram', 'See which of your posts perform best by day and hour, and when your followers are online.', st.metaConfigured),
    have.has('tiktok') ? null : card('tiktok', 'TikTok', 'Pull your video stats to find your best posting times, then add your follower activity from TikTok Studio.', st.tiktokConfigured),
  ].filter(Boolean);
}

function activityColor(level) {
  if (level == null) return '';
  const t = Math.max(0, Math.min(1, (level - 0.3) / 1.7));
  return `background: color-mix(in srgb, var(--online) ${Math.round(8 + t * 92)}%, var(--panel))`;
}

function heatColor(avg) {
  if (avg == null) return '';
  const t = Math.max(-1, Math.min(1, Math.log2(avg) / 1.5)); // 1.0 typical = neutral
  if (Math.abs(t) < 0.1) return 'background: var(--line)';
  return t >= 0
    ? `background: color-mix(in srgb, var(--hot) ${Math.round(15 + t * 85)}%, var(--panel))`
    : `background: color-mix(in srgb, var(--cold) ${Math.round(15 + -t * 70)}%, var(--panel))`;
}

const FORMAT_NAME = { REEL: 'Reels', VIDEO: 'Videos', IMAGE: 'Photos', CAROUSEL_ALBUM: 'Carousels', OTHER: 'Other' };

function renderAccountInsight(st) {
  const a = state.accounts.find((x) => x.id === st.account.id) || st.account;
  const basisLabel = st.basis === 'engagement_rate' ? 'engagement rate (interactions ÷ reach/views)' : 'total interactions';

  const heat = h('div', { class: 'heatmap' },
    h('div', {}), ...Array.from({ length: 24 }, (_, hr) => h('div', { class: 'hm-hour' }, hr % 3 === 0 ? fmtHour(hr).replace(/\s?([AP])M/i, (m, x) => x.toLowerCase()) : '')),
    ...st.heatmap.flatMap((row, d) => [h('div', { class: 'hm-day' }, WD[d]),
      ...row.map((c, hr) => h('div', { class: 'hm-cell' + (c.n ? '' : ' empty'), style: heatColor(c.avg), title: c.n ? `${WD[d]} ${fmtHour(hr)}: ${c.n} post(s), ${c.avg}× typical` : `${WD[d]} ${fmtHour(hr)}: no posts` }))]));

  const audienceTag = (lvl) => (lvl == null ? null
    : lvl >= 1.2 ? h('span', { class: 'badge published', title: `Followers online: ${lvl}× average` }, 'followers online')
      : lvl <= 0.7 ? h('span', { class: 'badge draft', title: `Followers online: ${lvl}× average` }, 'few followers online') : null);

  const slotRow = (sl, canPlan) => {
    const when = nextOccurrence(WD.indexOf(sl.weekday), sl.hour);
    return h('div', { class: 'slot' },
      h('div', { class: 'slot-when' }, `${sl.weekday} ${fmtHour(sl.hour)}`),
      h('div', { class: 'slot-why' }, sl.posts != null ? `${sl.posts} post(s) · ${sl.adjusted}× typical` : `Followers online: ${sl.level}× average`),
      audienceTag(sl.audience),
      canPlan && when ? h('button', { class: 'btn ghost', title: `Plan a post for ${fmtDateTime.format(when)}`, onclick: () => openComposer(null, null, { when, accountIds: [a.id] }) }, icon(I.plus, 14)) : null);
  };

  const formats = Object.entries(st.by_media_type || {}).filter(([, v]) => v.posts >= 2).sort((x, y) => y[1].median_score - x[1].median_score);

  return h('div', { class: 'card insight' },
    h('div', { class: 'insight-head' }, avatar(a),
      h('div', { class: 'info' }, h('div', { class: 'name' }, handle(a)), h('div', { class: 'handle' }, PLATFORM_NAME[a.platform],
        a.followers_count != null ? ` · ${Number(a.followers_count).toLocaleString()} followers` : '')),
      h('div', { class: 'kpi' }, h('b', {}, st.posts_analyzed), 'posts analyzed')),
    st.sync_error ? h('div', { class: 'note bad' }, `Last sync failed: ${st.sync_error}`) : null,
    !st.posts_analyzed ? [
      h('div', { class: 'caveat' }, st.last_synced_at ? 'No posts found on this account yet.' : 'Post results not synced yet. Click Sync data.'),
      st.audience ? [h('div', { class: 'pv-label' }, 'Best times to post (from follower activity)'), st.audience.peaks.slice(0, 4).map((x) => slotRow(x, true))] : null,
    ] : [
      h('div', { class: 'pv-label' }, 'Best times to post'),
      st.top_slots.length ? st.top_slots.slice(0, 4).map((x) => slotRow(x, true)) : h('div', { class: 'caveat' }, 'No slot stands out yet. Post at a few different times, then sync again.'),
      st.weakest_slots?.length ? [h('div', { class: 'pv-label' }, 'Weaker times'), st.weakest_slots.slice(0, 3).map((x) => slotRow(x, false))] : null,
      formats.length > 1 ? [h('div', { class: 'pv-label' }, 'By format'),
        h('div', { class: 'formats' }, formats.map(([t, v]) => h('span', { class: 'fmt' }, h('b', {}, FORMAT_NAME[t] || t), ` ${v.median_score}× · ${v.posts} posts`)))] : null,
      h('div', { class: 'pv-label' }, 'Performance by day and hour'),
      heat,
      h('div', { class: 'hm-legend' }, h('span', { class: 'sw cold' }), 'below typical', h('span', { class: 'sw hot' }), 'above typical',
        h('span', { class: 'sub' }, ` · scored on ${basisLabel}`)),
      st.posts_analyzed < 15 ? h('div', { class: 'caveat' }, `Only ${st.posts_analyzed} posts so far, so treat these times as early signals.`) : null,
      h('div', { class: 'sub synced' }, st.last_synced_at ? `Synced ${fmtDateTime.format(new Date(st.last_synced_at))} · ${st.first_post ? new Date(st.first_post).toLocaleDateString() : ''}–${st.last_post ? new Date(st.last_post).toLocaleDateString() : ''}` : ''),
    ],
    renderAudience(a, st.audience));
}

function renderAudience(a, au) {
  const where = a.platform === 'tiktok' ? 'TikTok Studio' : 'the Instagram app';
  const sourceText = !au ? null
    : au.source === 'api' ? `From Instagram, averaged over ${au.inputs?.days || 'recent'} days. Instagram reports these hours in Pacific time; they are converted to ${tzName}. If they look shifted compared with the app, enter them by hand instead.`
      : `Entered from ${where} · ${au.entered_timezone} · updated ${new Date(au.updated_at).toLocaleDateString()}`;
  return h('div', { class: 'audience' },
    h('div', { class: 'audience-head' },
      h('div', { class: 'pv-label' }, 'When your followers are online'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn ghost', onclick: () => openActivityEditor(a, au) }, au?.source === 'manual' ? 'Edit' : au ? 'Enter by hand' : 'Add follower activity')),
    au ? [
      h('div', { class: 'heatmap' },
        h('div', {}), ...Array.from({ length: 24 }, (_, hr) => h('div', { class: 'hm-hour' }, hr % 3 === 0 ? fmtHour(hr).replace(/\s?([AP])M/i, (m, x) => x.toLowerCase()) : '')),
        ...au.grid.flatMap((row, d) => [h('div', { class: 'hm-day' }, WD[d]),
          ...row.map((v, hr) => h('div', { class: 'hm-cell', style: activityColor(v), title: `${WD[d]} ${fmtHour(hr)}: ${v}× average` }))])),
      h('div', { class: 'hm-legend' }, h('span', { class: 'sw online' }), 'more followers online',
        h('span', { class: 'sub' }, ` · busiest: ${au.peaks.slice(0, 3).map((p) => `${p.weekday} ${fmtHour(p.hour)}`).join(', ')}`)),
      h('div', { class: 'caveat' }, sourceText),
    ] : h('div', { class: 'caveat' },
      a.platform === 'tiktok'
        ? 'TikTok doesn\'t share this through its API. Copy it from TikTok Studio → Analytics → Followers → Follower activity whenever you\'re ready.'
        : 'Syncing tries to fetch this from Instagram (needs 100+ followers). You can also copy it from the Instagram app: Insights → Total followers → Most active times.'));
}

/* ---------------- calendar connect ---------------- */

function openCalendarConnect() {
  const feed = `${location.origin}/calendar.ics`;
  const webcal = feed.replace(/^https?:/, 'webcal:');
  const close = () => { state.composerOpen = false; state.closeComposer = null; document.getElementById('modalRoot').replaceChildren(); document.removeEventListener('keydown', onKey); route(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  state.composerOpen = true;
  state.closeComposer = close;
  const copy = async () => { try { await navigator.clipboard.writeText(feed); toast('Calendar link copied.'); } catch { toast(feed); } };

  const option = (title, body, ...actions) => h('div', { class: 'cal-option' },
    h('div', {}, h('div', { class: 'cal-option-title' }, title), h('div', { class: 'caveat', style: 'border:none;padding:0' }, body)),
    h('div', { class: 'cal-option-actions' }, actions));

  const modal = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === e.currentTarget) close(); } },
    h('div', { class: 'modal small', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add to calendar' },
      h('div', { class: 'modal-head' }, h('h2', {}, 'Add your posts to a calendar'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost icon', title: 'Close', onclick: close }, icon(I.x, 18))),
      h('div', { class: 'compose' },
        h('p', { class: 'caveat' }, 'Every scheduled and published post appears as a 15-minute event, labelled with its platforms and status.'),
        option('Apple Calendar', 'Subscribes on this Mac and keeps updating while SoundWave is running. When Calendar asks for a location, choose On My Mac: iCloud can\'t reach a calendar on your own computer.',
          h('a', { class: 'btn primary', href: webcal }, 'Subscribe')),
        option('Outlook (desktop app)', 'Choose File → Open & Export → Open Calendar (Windows), or Subscribe to Calendar (Mac), and paste this link.',
          h('button', { class: 'btn', onclick: copy }, 'Copy link')),
        option('Google Calendar', 'Google can\'t reach a calendar on your own computer, so this adds a one-time copy. In Google Calendar, go to Settings → Import & export and import the file. Repeat when your plans change.',
          h('a', { class: 'btn', href: '/calendar.ics?download=1', download: 'soundwave-posts.ics' }, 'Download file')),
        h('div', { class: 'code', style: 'word-break:break-all' }, feed))));
  document.getElementById('modalRoot').replaceChildren(modal);
}

/* ---------------- app keys editor ---------------- */

async function openKeysEditor() {
  let data;
  try { data = await api('/api/settings'); } catch (err) { toast(err.message, true); return; }
  const cur = data.settings;
  let busy = false;
  const close = () => { state.composerOpen = false; state.closeComposer = null; document.getElementById('modalRoot').replaceChildren(); document.removeEventListener('keydown', onKey); route(); };
  const onKey = (e) => { if (e.key === 'Escape' && !busy) close(); };
  document.addEventListener('keydown', onKey);
  state.composerOpen = true;
  state.closeComposer = close;

  const inputs = {};
  const field = (key, label, hint, opts = {}) => {
    const secret = 'set' in cur[key];
    const el = h('input', {
      type: secret ? 'password' : 'text', autocomplete: 'off', spellcheck: 'false',
      value: secret ? '' : cur[key].value, placeholder: secret ? (cur[key].set ? '•••••••• saved (leave blank to keep)' : 'Not set') : (opts.placeholder || ''),
    });
    inputs[key] = { el, secret };
    return h('label', { class: 'field' }, label, el, hint ? h('span', { class: 'caveat', style: 'font-weight:400' }, hint) : null);
  };

  async function save() {
    busy = true;
    const settings = {};
    for (const [k, { el, secret }] of Object.entries(inputs)) {
      if (secret && el.value.trim() === '') continue; // keep the saved secret
      settings[k] = el.value;
    }
    try {
      await api('/api/settings', { method: 'PUT', body: { settings } });
      await loadAll();
      toast('App keys saved.');
      close();
    } catch (err) { toast(err.message, true); busy = false; }
  }

  const modal = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === e.currentTarget && !busy) close(); } },
    h('div', { class: 'modal small', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'App keys' },
      h('div', { class: 'modal-head' }, h('h2', {}, 'App keys'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost icon', title: 'Close', onclick: () => !busy && close() }, icon(I.x, 18))),
      h('div', { class: 'compose' },
        h('p', { class: 'caveat' }, 'These come from your own developer apps at Meta and TikTok. They are saved only on this computer, in the .env file inside the SoundWave folder, and take effect right away.'),
        h('div', { class: 'pv-label' }, 'Meta: Facebook and Instagram'),
        field('META_APP_ID', 'App ID', null, { placeholder: 'e.g. 1234567890123456' }),
        field('META_APP_SECRET', 'App secret'),
        field('META_LOGIN_CONFIG_ID', 'Login configuration ID (optional)', 'Only for Facebook Login for Business apps.'),
        h('div', { class: 'caveat' }, 'Redirect URI to add in your Meta app: ', h('span', { class: 'code' }, data.metaRedirect)),
        h('div', { class: 'pv-label' }, 'TikTok'),
        field('TIKTOK_CLIENT_KEY', 'Client key'),
        field('TIKTOK_CLIENT_SECRET', 'Client secret'),
        field('TIKTOK_REDIRECT_URI', 'Redirect URI', `The exact https address registered in your TikTok app. Leave blank to use ${data.tiktokLocalCallback}.`, { placeholder: 'https://…' }),
        h('div', { class: 'pv-label' }, 'Instagram uploads'),
        field('PUBLIC_MEDIA_BASE_URL', 'Public media address (optional)', 'A public https address that serves this app\'s uploads folder, such as a tunnel. Needed only to post files you upload to Instagram.', { placeholder: 'https://…' })),
      h('div', { class: 'modal-foot' }, h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: close }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: save }, 'Save'))));
  document.getElementById('modalRoot').replaceChildren(modal);
  modal.querySelector('input')?.focus();
}

/* ---------------- follower activity editor ---------------- */

const ZONES = [...new Set([tzName, 'UTC', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'Australia/Sydney'])];

function openActivityEditor(account, au) {
  const prev = au?.source === 'manual' ? au.inputs : null;
  const isIg = account.platform === 'instagram';
  let blocks = prev?.hours ? prev.hours.length === 8 : isIg;
  let hours = prev?.hours ? [...prev.hours] : [];
  const days = prev?.days ? [...prev.days] : new Array(7).fill('');
  let busy = false;

  const close = () => { state.composerOpen = false; state.closeComposer = null; document.getElementById('modalRoot').replaceChildren(); document.removeEventListener('keydown', onKey); route(); };
  const onKey = (e) => { if (e.key === 'Escape' && !busy) close(); };
  document.addEventListener('keydown', onKey);
  state.composerOpen = true;
  state.closeComposer = close;

  const tzSel = h('select', {}, ZONES.map((z) => h('option', { value: z }, z === tzName ? `${z} (this computer)` : z)));
  tzSel.value = au?.source === 'manual' ? au.entered_timezone : tzName;
  const hourBox = h('div', { class: 'act-hours' });
  const modeBox = h('div', { class: 'tabs' });
  const paste = h('input', { type: 'text', placeholder: 'Or paste the numbers in order, e.g. 120 80 40 …' });
  paste.addEventListener('input', () => {
    const nums = paste.value.split(/[^\d.]+/).filter(Boolean).map(Number);
    if (nums.length === 24 || nums.length === 8) { blocks = nums.length === 8; hours = nums; draw(); }
  });

  function labels() {
    return blocks ? Array.from({ length: 8 }, (_, i) => `${fmtHour(i * 3)}–${fmtHour((i * 3 + 3) % 24)}`) : Array.from({ length: 24 }, (_, i) => fmtHour(i));
  }
  function draw() {
    const n = blocks ? 8 : 24;
    if (hours.length !== n) hours = new Array(n).fill('');
    modeBox.replaceChildren(
      h('button', { type: 'button', class: blocks ? 'on' : '', onclick: () => { if (!blocks) { blocks = true; hours = []; draw(); } } }, '3-hour bars (Instagram)'),
      h('button', { type: 'button', class: blocks ? '' : 'on', onclick: () => { if (blocks) { blocks = false; hours = []; draw(); } } }, 'Hourly (TikTok)'));
    hourBox.className = 'act-hours' + (blocks ? ' blocks' : '');
    hourBox.replaceChildren(...labels().map((lbl, i) => h('label', {}, h('span', {}, lbl),
      h('input', { type: 'number', min: '0', step: 'any', value: hours[i] ?? '', oninput: (e) => { hours[i] = e.target.value; } }))));
  }
  draw();

  const dayBox = h('div', { class: 'act-hours days' }, WD.map((d, i) => h('label', {}, h('span', {}, d),
    h('input', { type: 'number', min: '0', step: 'any', value: days[i] ?? '', oninput: (e) => { days[i] = e.target.value; } }))));

  async function save() {
    busy = true;
    try {
      const hasDays = days.some((x) => String(x).trim() !== '');
      await api(`/api/accounts/${account.id}/activity`, { method: 'PUT', body: { timezone: tzSel.value, hours: hours.map((x) => Number(x) || 0), days: hasDays ? days.map((x) => Number(x) || 0) : null } });
      await loadInsights();
      toast('Follower activity saved.');
      close();
    } catch (err) { toast(err.message, true); busy = false; }
  }
  async function remove() {
    if (!confirm('Remove the follower activity for this account?')) return;
    busy = true;
    try { await api(`/api/accounts/${account.id}/activity`, { method: 'DELETE' }); await loadInsights(); toast('Removed.'); close(); }
    catch (err) { toast(err.message, true); busy = false; }
  }

  const steps = isIg
    ? ['Open the Instagram app and go to your profile.', 'Tap Professional dashboard (or Insights) → Total followers.', 'Scroll to Most active times and choose Hours. Tap each bar to read its number.', 'Optional: switch to Days and copy those numbers into the weekday boxes.']
    : ['Open TikTok Studio (in the app, or tiktokstudio on the web).', 'Go to Analytics → Followers → Follower activity.', 'Tap or hover over each hour to read its number.', 'Optional: copy the "Most active days" numbers into the weekday boxes.'];

  const modal = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === e.currentTarget && !busy) close(); } },
    h('div', { class: 'modal small', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Follower activity' },
      h('div', { class: 'modal-head' }, avatar(account), h('h2', {}, `Follower activity · ${handle(account)}`), h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost icon', title: 'Close', onclick: () => !busy && close() }, icon(I.x, 18))),
      h('div', { class: 'compose' },
        h('ol', { class: 'steps' }, steps.map((t) => h('li', {}, t))),
        h('p', { class: 'caveat' }, 'Exact numbers aren\'t required: only the shape matters, so rough values or percentages work too.'),
        modeBox,
        hourBox,
        paste,
        h('label', { class: 'field' }, 'Time zone the app shows these hours in', tzSel,
          h('span', { class: 'caveat', style: 'font-weight:400' }, 'Usually your phone\'s time zone. If TikTok Studio labels times as UTC, pick UTC.')),
        h('div', { class: 'field', style: 'display:flex;flex-direction:column;gap:6px;font-weight:600;font-size:13px' }, 'Most active days (optional)', dayBox)),
      h('div', { class: 'modal-foot' },
        prev ? h('button', { class: 'btn danger', onclick: remove }, icon(I.trash), 'Remove') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: close }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: save }, 'Save'))));
  document.getElementById('modalRoot').replaceChildren(modal);
}

/* ---------------- composer ---------------- */

function openComposer(post, day, preset = {}) {
  if (!state.accounts.length && !post) {
    toast('Connect an account first.', true);
    location.hash = '#/accounts';
    return;
  }
  const editable = !post || EDITABLE.includes(post.status);
  const defaultWhen = (() => {
    if (post?.scheduled_at) return new Date(post.scheduled_at);
    if (preset.when) return new Date(preset.when);
    const d = day ? new Date(day) : new Date();
    if (day && !sameDay(day, new Date())) d.setHours(10, 0, 0, 0);
    else { d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); }
    return d;
  })();

  const s = {
    text: post?.text || '',
    media: (post?.media || []).map((m) => ({ ...m })),
    accountIds: new Set(post ? post.targets.map((t) => t.account_id) : preset.accountIds || (state.accounts.length === 1 ? [state.accounts[0].id] : [])),
    tiktok: { privacy_level: state.status.tiktokDefaultPrivacy, ...(post?.options?.tiktok || {}) },
    date: ymd(defaultWhen),
    time: hm(defaultWhen),
    busy: false,
  };

  const close = () => { state.composerOpen = false; state.closeComposer = null; document.getElementById('modalRoot').replaceChildren(); document.removeEventListener('keydown', onKey); route(); };
  const onKey = (e) => { if (e.key === 'Escape' && !s.busy) close(); };
  document.addEventListener('keydown', onKey);
  state.composerOpen = true;
  state.closeComposer = close;

  const selected = () => state.accounts.filter((a) => s.accountIds.has(a.id));

  // --- pieces that re-render on change
  const acctPick = h('div', { class: 'acct-pick' });
  const textarea = h('textarea', { rows: 8, placeholder: 'What do you want to share?', disabled: !editable, oninput: () => { s.text = textarea.value; update(); } }, s.text);
  const counter = h('div', { class: 'counter' });
  const mediaList = h('div', { class: 'media-list' });
  const notes = h('div', { class: 'notes' });
  const bestTimes = h('div', { class: 'best-times' });
  const tiktokBox = h('div', { class: 'tt-options' });
  const preview = h('div', { class: 'preview-pane' });
  const footer = h('div', { class: 'modal-foot' });

  const urlInput = h('input', { type: 'url', placeholder: 'https://… public image or video URL' });
  const typeSelect = h('select', {}, h('option', { value: 'image' }, 'Image'), h('option', { value: 'video' }, 'Video'));
  urlInput.addEventListener('input', () => { if (/\.(mp4|mov|m4v)(\?|$)/i.test(urlInput.value)) typeSelect.value = 'video'; });
  const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime', multiple: true, style: 'display:none' });
  fileInput.addEventListener('change', async () => {
    for (const file of fileInput.files) {
      if (s.media.length >= 10) { toast('10 media items at most.', true); break; }
      try {
        toast(`Uploading ${file.name}…`);
        const r = await api(`/api/uploads?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
        s.media.push({ type: r.type, url: r.url });
        update();
      } catch (err) { toast(err.message, true); }
    }
    fileInput.value = '';
  });

  const dateInput = h('input', { type: 'date', value: s.date, disabled: !editable, onchange: () => { s.date = dateInput.value; update(); } });
  const timeInput = h('input', { type: 'time', value: s.time, disabled: !editable, onchange: () => { s.time = timeInput.value; update(); } });

  function payload(status) {
    const when = s.date && s.time ? new Date(`${s.date}T${s.time}`) : null;
    return { text: s.text, media: s.media, options: { tiktok: s.tiktok }, accountIds: [...s.accountIds], status, scheduledAt: when ? when.toISOString() : null };
  }

  async function run(label, fn) {
    if (s.busy) return;
    s.busy = true; update();
    try { await fn(); }
    catch (err) { toast(err.message, true); }
    finally { s.busy = false; if (state.composerOpen) update(); }
  }

  const save = (status) => run('save', async () => {
    const body = payload(status);
    if (post) await api(`/api/posts/${post.id}`, { method: 'PUT', body });
    else await api('/api/posts', { method: 'POST', body });
    await refreshPosts();
    toast(status === 'scheduled' ? `Scheduled for ${fmtDateTime.format(new Date(body.scheduledAt))}.` : 'Draft saved.');
    close();
  });

  const publishNow = () => run('publish', async () => {
    const names = selected().map((a) => a.name || a.username).join(', ');
    if (!confirm(`Publish this now to ${names}?`)) return;
    let id = post?.id;
    const body = { ...payload('draft'), scheduledAt: null };
    if (post && editable) await api(`/api/posts/${id}`, { method: 'PUT', body });
    else if (!post) id = (await api('/api/posts', { method: 'POST', body })).id;
    toast('Publishing…');
    const result = await api(`/api/posts/${id}/publish`, { method: 'POST' });
    await refreshPosts();
    if (result.status === 'published') { toast('Published.'); close(); }
    else { toast(result.status === 'partial' ? 'Some accounts failed. See details in the post.' : 'Publishing failed. See details in the post.', true); close(); openComposer(result); }
  });

  const retry = () => run('retry', async () => {
    if (!confirm('Retry publishing to the accounts that failed?')) return;
    const result = await api(`/api/posts/${post.id}/publish`, { method: 'POST' });
    await refreshPosts();
    toast(result.status === 'published' ? 'Published.' : 'Some accounts still failed.', result.status !== 'published');
    close(); if (result.status !== 'published') openComposer(result);
  });

  const remove = () => run('delete', async () => {
    const msg = post.status === 'published' || post.status === 'partial'
      ? 'Delete this post from SoundWave Social Post? It stays on Facebook/Instagram.'
      : 'Delete this post?';
    if (!confirm(msg)) return;
    await api(`/api/posts/${post.id}`, { method: 'DELETE' });
    await refreshPosts();
    toast('Post deleted.');
    close();
  });

  function warnings() {
    const out = [];
    const sel = selected();
    const hasIg = sel.some((a) => a.platform === 'instagram');
    const hasFb = sel.some((a) => a.platform === 'facebook');
    const hasTt = sel.some((a) => a.platform === 'tiktok');
    if (hasTt && (s.media.length !== 1 || s.media[0].type !== 'video')) out.push(['TikTok needs exactly one video (no images or carousels).', true]);
    if (!sel.length) out.push(['Choose at least one account.', false]);
    if (hasIg && !s.media.length) out.push(['Instagram needs at least one image or video.', true]);
    if (hasIg && s.media.some((m) => m.url.startsWith('/uploads/')) && !state.status.publicMediaBaseUrl) {
      out.push(['Instagram can\'t download files that only exist on this computer. Use a public https:// URL, or set PUBLIC_MEDIA_BASE_URL (README).', true]);
    }
    if (hasIg && s.media.some((m) => m.type === 'image' && !/\.(jpe?g)(\?|$)/i.test(m.url))) {
      out.push(['Instagram officially supports JPEG images. Other formats may be rejected.', false]);
    }
    if (hasFb && s.media.length > 1 && s.media.some((m) => m.type === 'video')) out.push(['Facebook multi-item posts must be images only.', true]);
    for (const a of sel) if (s.text.length > LIMITS[a.platform]) out.push([`Text is over the ${a.platform} limit.`, true]);
    if (s.date && s.time && new Date(`${s.date}T${s.time}`).getTime() < Date.now()) out.push(['That time has passed. Schedule needs a future time; Publish now sends immediately.', false]);
    return out;
  }

  function renderBestTimes() {
    const picks = editable ? bestTimePicks([...s.accountIds]) : [];
    bestTimes.replaceChildren(...(picks.length ? [
      h('span', { class: 'bt-label' }, 'Best times:'),
      ...picks.map((p) => h('button', {
        type: 'button',
        class: 'bt-chip' + (ymd(p.when) === s.date && hm(p.when) === s.time ? ' on' : ''),
        title: p.reason || '',
        onclick: () => { s.date = ymd(p.when); s.time = hm(p.when); dateInput.value = s.date; timeInput.value = s.time; update(); },
      }, `${fmtSlot.format(p.when)}`, h('span', { class: 'bt-who' }, p.label))),
    ] : []));
  }

  function renderTikTokOptions() {
    const show = selected().some((a) => a.platform === 'tiktok');
    tiktokBox.style.display = show ? '' : 'none';
    if (!show) return;
    const sel = h('select', { disabled: !editable, onchange: () => { s.tiktok.privacy_level = sel.value; } },
      TIKTOK_PRIVACY.map(([v, label]) => h('option', { value: v, selected: s.tiktok.privacy_level === v }, label)));
    sel.value = s.tiktok.privacy_level;
    const toggle = (key, label) => h('label', { class: 'tt-toggle' },
      h('input', { type: 'checkbox', checked: Boolean(s.tiktok[key]), disabled: !editable, onchange: (e) => { s.tiktok[key] = e.target.checked; } }), label);
    tiktokBox.replaceChildren(h('span', { class: 'tt-title' }, 'TikTok'), h('span', {}, 'Who can view'), sel,
      toggle('disable_comment', 'No comments'), toggle('disable_duet', 'No duets'), toggle('disable_stitch', 'No stitches'));
  }

  function renderPreview() {
    const sel = selected();
    const kids = [h('div', { class: 'pv-label' }, 'Preview')];
    if (!sel.length) kids.push(h('div', { class: 'pv' }, h('div', { class: 'pv-text', style: 'color:var(--ink-3)' }, 'Pick an account to see a preview.')));
    for (const a of sel) {
      const first = s.media[0];
      const media = first
        ? h('div', { class: 'pv-media' }, mediaThumb(first), s.media.length > 1 ? h('span', { class: 'count' }, `1/${s.media.length}`) : null)
        : a.platform !== 'facebook' ? h('div', { class: 'pv-media missing' }, `${PLATFORM_NAME[a.platform]} needs ${a.platform === 'tiktok' ? 'a video' : 'an image or video'}`) : null;
      if (media && a.platform === 'tiktok') media.classList.add('tall');
      const text = s.text.trim()
        ? h('div', { class: 'pv-text' }, a.platform !== 'facebook' ? h('b', {}, a.username || a.name) : null, s.text)
        : null;
      kids.push(h('div', { class: 'pv' },
        h('div', { class: 'pv-head' }, avatar(a), h('div', {}, a.name || a.username, h('small', {}, a.platform === 'facebook' ? 'Facebook Page' : PLATFORM_NAME[a.platform]))),
        a.platform === 'facebook' ? [text, media] : [media, text]));
    }
    preview.replaceChildren(...kids);
  }

  function update() {
    // accounts
    acctPick.replaceChildren(...state.accounts.map((a) => h('button', {
      type: 'button', class: s.accountIds.has(a.id) ? 'on' : '', disabled: !editable,
      onclick: () => { s.accountIds.has(a.id) ? s.accountIds.delete(a.id) : s.accountIds.add(a.id); update(); },
    }, avatar(a), handle(a))));

    // counter
    const plats = [...new Set(selected().map((a) => a.platform))];
    counter.replaceChildren(...(plats.length ? plats : ['instagram']).map((p) =>
      h('span', { class: s.text.length > LIMITS[p] ? 'over' : '' }, `${PLATFORM_NAME[p]} ${s.text.length.toLocaleString()}/${LIMITS[p].toLocaleString()}`)));

    // media
    mediaList.replaceChildren(...s.media.map((m, i) => h('div', { class: 'media-item' },
      mediaThumb(m),
      h('span', { class: 'tag' + (m.url.startsWith('/uploads/') ? ' local' : '') }, m.type === 'video' ? 'VIDEO' : m.url.startsWith('/uploads/') ? 'LOCAL' : 'URL'),
      editable ? h('button', { class: 'rm', title: 'Remove', onclick: () => { s.media.splice(i, 1); update(); } }, icon(I.x)) : null)));

    renderBestTimes();
    renderTikTokOptions();
    notes.replaceChildren(...(editable ? warnings() : []).map(([t, bad]) => h('div', { class: 'note' + (bad ? ' bad' : '') }, t)));
    renderPreview();

    // footer
    const blocking = warnings().some(([, bad]) => bad) || !s.accountIds.size;
    const past = s.date && s.time && new Date(`${s.date}T${s.time}`).getTime() < Date.now();
    footer.replaceChildren(...[
      post && post.status !== 'publishing' ? h('button', { class: 'btn danger', onclick: remove, disabled: s.busy }, icon(I.trash), 'Delete') : null,
      h('span', { class: 'spacer' }),
      editable ? h('button', { class: 'btn', onclick: () => save('draft'), disabled: s.busy }, 'Save draft') : null,
      editable ? h('button', { class: 'btn', onclick: publishNow, disabled: s.busy || blocking }, 'Publish now') : null,
      editable ? h('button', { class: 'btn primary', onclick: () => save('scheduled'), disabled: s.busy || blocking || past || !s.date || !s.time },
        post?.status === 'scheduled' ? 'Update schedule' : 'Schedule') : null,
      post && (post.status === 'partial') ? h('button', { class: 'btn primary', onclick: retry, disabled: s.busy }, icon(I.refresh), 'Retry failed') : null,
      !editable && post?.status !== 'partial' ? h('button', { class: 'btn', onclick: close }, 'Close') : null,
    ].filter(Boolean));
  }

  const targetsBlock = post && post.status !== 'draft' && post.status !== 'scheduled'
    ? h('div', { class: 'targets' }, h('div', { class: 'pv-label' }, 'Delivery'),
      post.targets.map((t) => h('div', { class: 'target' },
        avatar(t),
        h('div', { class: 'body' },
          h('div', {}, h('b', {}, handle(t)), ' ', h('span', { class: 'badge ' + t.status }, t.status)),
          t.published_at ? h('div', { style: 'color:var(--ink-3);font-size:12px;margin-top:2px' }, fmtDateTime.format(new Date(t.published_at))) : null,
          t.permalink ? h('a', { href: t.permalink, target: '_blank', rel: 'noopener' }, 'View post') : null,
          t.error ? h('div', { class: 'err' }, t.error) : null))))
    : null;

  const title = !post ? 'New post' : editable ? (post.status === 'failed' ? 'Failed post' : 'Edit post') : `${post.status[0].toUpperCase()}${post.status.slice(1)} post`;

  const modal = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === e.currentTarget && !s.busy) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' },
        h('h2', {}, title),
        post ? h('span', { class: 'badge ' + post.status }, post.status) : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost icon', title: 'Close', onclick: () => !s.busy && close() }, icon(I.x, 18))),
      h('div', { class: 'modal-body' },
        h('div', { class: 'compose' },
          targetsBlock,
          h('label', { class: 'field' }, 'Publish to', acctPick),
          h('label', { class: 'field' }, 'Text', textarea, counter),
          h('div', { class: 'field', style: 'display:flex;flex-direction:column;gap:8px;font-weight:600;font-size:13px' }, `Media (${s.media.length ? 'up to 10' : 'optional for Facebook'})`,
            mediaList,
            editable ? h('div', { class: 'media-add' },
              urlInput, typeSelect,
              h('button', {
                class: 'btn', type: 'button',
                onclick: () => {
                  const url = urlInput.value.trim();
                  if (!/^https:\/\/\S+$/i.test(url)) return toast('Enter a public https:// URL.', true);
                  if (s.media.length >= 10) return toast('10 media items at most.', true);
                  s.media.push({ type: typeSelect.value, url }); urlInput.value = ''; update();
                },
              }, icon(I.link), 'Add URL'),
              h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, icon(I.upload), 'Upload'),
              fileInput) : null),
          h('div', { class: 'field', style: 'display:flex;flex-direction:column;gap:8px;font-weight:600;font-size:13px' }, 'When',
            h('div', { class: 'when-row' }, dateInput, timeInput, h('span', { class: 'tz' }, tzName)), bestTimes),
          tiktokBox,
          notes),
        preview),
      footer));

  document.getElementById('modalRoot').replaceChildren(modal);
  update();
  if (editable) textarea.focus();
}

/* ---------------- boot ---------------- */

document.getElementById('newPost').addEventListener('click', () => openComposer(null));
window.addEventListener('hashchange', () => { if (state.closeComposer) state.closeComposer(); else route(); });

setInterval(async () => {
  try { await refreshPosts(); rerender(); } catch { /* server restarting */ }
}, 20_000);

try {
  await loadAll();
  route();
  loadInsights().catch(() => {});
} catch (err) {
  document.getElementById('main').replaceChildren(h('div', { class: 'card empty-state' }, h('h3', {}, 'SoundWave Social Post server is not reachable'), err.message));
}
