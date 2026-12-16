// An iCalendar (.ics) feed of planned and published posts, for Apple Calendar, Outlook or Google Calendar.
import * as db from './db.js';

const PLATFORM = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
const STATUS = { scheduled: 'Scheduled', publishing: 'Publishing', published: 'Published', partial: 'Partly published', failed: 'Failed', draft: 'Draft' };
const ICON = { scheduled: '🗓', publishing: '⏳', published: '✅', partial: '⚠️', failed: '❌', draft: '📝' };

const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Fold lines longer than 75 bytes, as RFC 5545 requires, without splitting a UTF-8 character. */
function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function buildCalendar(baseUrl) {
  const posts = db.listPosts().filter((p) => p.scheduled_at && p.status !== 'draft');
  const now = stamp(new Date().toISOString());
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SoundWave Social Post//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:SoundWave posts', 'X-WR-CALDESC:Posts planned and published with SoundWave Social Post',
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M',
  ];
  for (const p of posts) {
    const where = [...new Set(p.targets.map((t) => PLATFORM[t.platform] || t.platform))].join(', ');
    const accounts = p.targets.map((t) => `${PLATFORM[t.platform]}: ${t.platform === 'facebook' ? t.name : '@' + (t.username || t.name)}${(t.status === 'failed' || t.status === 'published') && t.status !== p.status ? ` (${t.status})` : ''}`);
    const text = (p.text || '').replace(/\s+/g, ' ').trim();
    const title = `${ICON[p.status] || ''} ${where}: ${text.length > 60 ? text.slice(0, 60) + '…' : text || '(no text)'}`.trim();
    const description = [`${STATUS[p.status] || p.status}`, accounts.join('\n'), '', p.text || '', '', `Open in SoundWave: ${baseUrl}/#/planner`].join('\n');
    const start = stamp(p.scheduled_at);
    lines.push(
      'BEGIN:VEVENT',
      `UID:soundwave-post-${p.id}@localhost`,
      `DTSTAMP:${now}`,
      `LAST-MODIFIED:${stamp(p.updated_at || p.created_at)}`,
      `DTSTART:${start}`,
      'DURATION:PT15M',
      `SUMMARY:${esc(title)}`,
      `DESCRIPTION:${esc(description)}`,
      `CATEGORIES:${esc(where)}`,
      `STATUS:${p.status === 'failed' ? 'CANCELLED' : 'CONFIRMED'}`,
      'TRANSP:TRANSPARENT',
      `URL:${baseUrl}/#/planner`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
