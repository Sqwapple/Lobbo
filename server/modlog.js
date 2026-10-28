// Posts reports and moderation actions to a Discord channel through a webhook
// (DISCORD_REPORTS_WEBHOOK). Moderators see reports straight away, and the channel
// keeps a record that outlives the free hosting plan's data resets.
import { config } from './config.js';
import { sleep } from './lib/util.js';

const RED = 0xd9381f;
const GREY = 0x776f62;
const LIME = 0xb9f34c;

const clip = (text, max) => {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

// Player-written text is shown as typed: no Discord formatting, headings or masked links.
const plain = (text) => String(text ?? '').replace(/([\\*_~`|>[\]()#])/g, '\\$1');
const link = (text, path) => `[${plain(text)}](${config.publicUrl}${path})`;

function playerLine(user) {
  if (!user) return 'Unknown player';
  const account = user.discord ? `Discord @${plain(user.discord.username)}` : 'guest';
  return `${link(user.gamertag || user.discord?.username || 'New player', `/u/${user.id}`)} · ${account}${user.banned ? ' · banned' : ''}`;
}

const groupLine = (group) => link(`${group.gameName}: ${group.activity}`, `/g/${group.id}`);

const MAX_WAITING = 30;

let queue = Promise.resolve();
let waiting = 0; // posts queued or on their way
let last = null; // how the latest post went, for the admin panel

async function deliver(payload) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(config.reportsWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429) {
      // Short rate limits (JSON with retry_after) are waited out; anything else means Discord is
      // turning this server away for now, and retrying won't help.
      const info = await res.json().catch(() => null);
      const wait = Number(info?.retry_after);
      if (attempt < 2 && wait >= 0 && wait <= 10) {
        await sleep(wait * 1000 + 100);
        continue;
      }
      throw new Error('Discord is turning this server away for now (too many requests from its IP address). It usually clears up within an hour.');
    }
    if (res.status === 404 || res.status === 401) throw new Error('Discord doesn’t know this webhook. It may have been deleted, so make a new one.');
    if (!res.ok) throw new Error(`Discord answered ${res.status}.`);
    return;
  }
}

// One post at a time, so a burst of reports doesn't trip Discord's rate limit.
// Resolves true when the post went through. Failures are logged, never thrown.
function send(embed) {
  if (!config.reportsWebhook) return Promise.resolve(false);
  // If Discord is slow or a flood of reports comes in, the queue stops growing here. Skipped
  // posts are only missing from the channel: reports and actions are still in the admin panel.
  if (waiting >= MAX_WAITING) {
    if (last?.skipped !== true) console.warn('[reports] Too many posts waiting for the reports channel, so new ones are being skipped. Everything is still in the admin panel.');
    last = { ok: false, at: Date.now(), skipped: true, error: 'Too many posts were waiting, so some were skipped. They’re all in the admin panel.' };
    return Promise.resolve(false);
  }
  waiting += 1;
  const payload = {
    username: `${config.appName} reports`,
    allowed_mentions: { parse: [] }, // never ping anyone, whatever players typed
    embeds: [embed],
  };
  if (config.publicUrl.startsWith('https://')) payload.avatar_url = `${config.publicUrl}/icon-192.png`;
  const run = queue.then(() => deliver(payload)).then(
    () => {
      last = { ok: true, at: Date.now() };
      return true;
    },
    (err) => {
      last = { ok: false, at: Date.now(), error: err.message };
      console.warn(`[reports] Couldn't post to the reports channel: ${err.message}`);
      return false;
    },
  ).finally(() => {
    waiting -= 1;
  });
  queue = run;
  return run;
}

export const status = () => ({ enabled: Boolean(config.reportsWebhook), last });

const chatLine = (message, nameOf) => {
  if (message.kind === 'system') return `*${plain(message.text)}*`;
  const text = message.kind === 'contact' ? '*shared their contact details*' : plain(clip(message.text, 200));
  return `**${plain(nameOf(message.userId))}:** ${text}`;
};

export function postReport({ report, reason, reporter, target, nameOf }) {
  const fields = [
    { name: 'Reported player', value: target ? playerLine(target) : 'Nobody in particular', inline: true },
    { name: 'Reported by', value: playerLine(reporter), inline: true },
  ];
  if (report.groupId && report.evidence) {
    fields.push({ name: 'Group', value: link(`${report.evidence.game}: ${report.evidence.activity}`, `/g/${report.groupId}`) });
  }
  const chat = report.evidence?.chat || [];
  if (chat.length) {
    fields.push({
      name: target ? 'Their latest messages in the group' : 'Latest group chat',
      value: clip(chat.slice(-8).map((message) => chatLine(message, nameOf)).join('\n'), 1024),
    });
  }
  return send({
    title: clip(`Report: ${reason}`, 256),
    url: `${config.publicUrl}/admin?tab=reports`,
    color: RED,
    description: report.details ? clip(`> ${plain(report.details).replace(/\n/g, '\n> ')}`, 2000) : '*No details given.*',
    fields,
    footer: { text: `Report ${report.id}. Deal with it in the admin panel.` },
    timestamp: new Date(report.at).toISOString(),
  });
}

// Moderation actions go to the same channel, so it doubles as the moderation log.
const action = (admin, description, color = GREY) =>
  send({ description: clip(description, 2000), color, footer: { text: `By ${admin.gamertag || admin.discord?.username || 'an admin'}` }, timestamp: new Date().toISOString() });

export const postBan = (admin, user, note) => action(admin, `**Banned** ${playerLine(user)}${note ? `\n> ${plain(note)}` : ''}`, RED);
export const postUnban = (admin, user) => action(admin, `**Unbanned** ${playerLine(user)}`);
export const postGroupClosed = (admin, group) => action(admin, `**Closed the group** ${groupLine(group)}`);
export const postResolved = (admin, report, reopened) =>
  action(admin, `**${reopened ? 'Reopened' : 'Resolved'} report** ${report.id}${report.note ? `\n> ${plain(report.note)}` : ''}`);

export const postAutoMute = (user, hours) =>
  send({
    description: `**Auto-muted** ${playerLine(user)} for ${hours} hours, after auto-mod blocked several of their messages.`,
    color: RED,
    footer: { text: 'By auto-mod' },
    timestamp: new Date().toISOString(),
  });

export const postTest = (admin) =>
  send({
    title: 'Reports channel connected',
    description: `Reports and moderation actions from ${plain(config.appName)} will show up here.`,
    color: LIME,
    footer: { text: `Test sent by ${admin.gamertag || 'an admin'}` },
    timestamp: new Date().toISOString(),
  });
