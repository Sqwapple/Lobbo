// The admin panel's server side: how the site is doing, plus reports, groups and players and
// the actions moderators take on them. Every action goes into an audit log and, when
// DISCORD_REPORTS_WEBHOOK is set, into the reports channel on Discord.
import { config } from './config.js';
import { HttpError } from './lib/http.js';
import { randomId } from './lib/util.js';
import { recentLogs } from './lib/logbook.js';
import * as v from './validate.js';
import * as discord from './discord.js';
import * as modlog from './modlog.js';
import { REPORT_REASONS } from './catalog.js';

const DAY = 24 * 3600_000;
const AUDIT_LIMIT = 1000;
const DISCORD_RECHECK = 10 * 60_000;

export function createAdmin({ store, hub, auth, groups }) {
  const db = store.data;
  db.audit ||= [];
  const startedAt = Date.now();
  let discordCheck = null; // the latest Discord setup check

  const nameOf = (id) => db.users[id]?.gamertag || db.users[id]?.discord?.username || 'Unknown player';
  const isOpen = (report) => (report.status || 'open') === 'open';

  function record(admin, action, fields = {}) {
    db.audit.push({ id: randomId(10), at: Date.now(), by: admin.id, action, ...fields });
    if (db.audit.length > AUDIT_LIMIT) db.audit.splice(0, db.audit.length - AUDIT_LIMIT);
    store.save();
  }

  // What moderators see about players: more than the public card. Counts are worked out once per list.
  function playerViewer() {
    const reports = new Map();
    for (const r of db.reports) if (r.userId && isOpen(r)) reports.set(r.userId, (reports.get(r.userId) || 0) + 1);
    const inGroups = new Map();
    for (const g of Object.values(db.groups)) {
      if (!g.closedAt) for (const id of g.memberIds) inGroups.set(id, (inGroups.get(id) || 0) + 1);
    }
    return (user) =>
      user
        ? {
            ...auth.publicUser(user),
            online: hub.isOnline(user.id),
            discord: user.discord ? { id: user.discord.id, username: user.discord.username } : null,
            createdAt: user.createdAt,
            seenAt: user.seenAt || null,
            banned: Boolean(user.banned),
            bannedAt: user.bannedAt || null,
            banNote: user.banNote || '',
            mutedUntil: user.mutedUntil > Date.now() ? user.mutedUntil : null,
            admin: auth.isAdmin(user),
            openReports: reports.get(user.id) || 0,
            groups: inGroups.get(user.id) || 0,
          }
        : null;
  }

  // ---- Overview ------------------------------------------------------------------

  async function checkDiscord() {
    try {
      const result = await discord.checkBotSetup();
      discordCheck = { at: Date.now(), ok: result.ok, guild: result.guild?.name || null, problems: result.problems };
    } catch (err) {
      discordCheck = { at: Date.now(), ok: false, guild: null, problems: [err.message] };
    }
  }

  async function overview({ recheck = false } = {}) {
    if (config.discord.botEnabled && (recheck || !discordCheck || Date.now() - discordCheck.at > DISCORD_RECHECK)) await checkDiscord();
    const now = Date.now();
    const users = Object.values(db.users);
    const all = Object.values(db.groups);
    return {
      stats: {
        online: hub.onlineCount(),
        players: users.length,
        newToday: users.filter((u) => now - u.createdAt < DAY).length,
        discordLinked: users.filter((u) => u.discord).length,
        supporters: users.filter((u) => u.supporter).length,
        banned: users.filter((u) => u.banned).length,
        openGroups: all.filter((g) => !g.closedAt && !g.launchedAt).length,
        liveParties: all.filter((g) => !g.closedAt && g.launchedAt).length,
        partiesToday: all.filter((g) => g.launchedAt && now - g.launchedAt < DAY).length,
        openReports: db.reports.filter(isOpen).length,
      },
      server: {
        startedAt,
        memoryMb: Math.round(process.memoryUsage().rss / 1_048_576),
        node: process.version,
        commit: process.env.RENDER_GIT_COMMIT ? process.env.RENDER_GIT_COMMIT.slice(0, 7) : null,
        dataKb: Math.round(Buffer.byteLength(JSON.stringify(db)) / 1024),
        publicUrl: config.publicUrl,
      },
      discord: {
        login: config.discord.loginEnabled,
        parties: config.discord.botEnabled,
        check: discordCheck,
        reportsChannel: modlog.status(),
      },
      logs: recentLogs().slice(0, 50),
    };
  }

  // ---- Reports ---------------------------------------------------------------------

  function reports(status = 'open') {
    const view = playerViewer();
    return [...db.reports]
      .reverse()
      .filter((r) => status === 'all' || (isOpen(r) ? 'open' : 'resolved') === status)
      .slice(0, 200)
      .map((r) => ({
        id: r.id,
        at: r.at,
        reason: REPORT_REASONS.find(([key]) => key === r.reason)?.[1] || r.reason,
        details: r.details,
        status: isOpen(r) ? 'open' : 'resolved',
        note: r.note || '',
        resolvedAt: r.resolvedAt || null,
        resolvedBy: r.resolvedBy ? nameOf(r.resolvedBy) : null,
        reporter: view(db.users[r.by]),
        target: view(db.users[r.userId]),
        targetGone: Boolean(r.userId && !db.users[r.userId]), // a guest deleted after a long time away
        group: r.groupId
          ? { id: r.groupId, game: r.evidence?.game, activity: r.evidence?.activity, active: Boolean(db.groups[r.groupId] && !db.groups[r.groupId].closedAt) }
          : null,
        chat: (r.evidence?.chat || []).map((m) => ({
          at: m.at,
          kind: m.kind,
          name: m.userId ? nameOf(m.userId) : null,
          text: m.kind === 'contact' ? 'Shared their contact details' : m.text,
        })),
      }));
  }

  function resolveReport(admin, id, body = {}) {
    const report = db.reports.find((r) => r.id === id);
    if (!report) throw new HttpError(404, 'That report doesn’t exist anymore.');
    const reopen = body.status === 'open';
    report.status = reopen ? 'open' : 'resolved';
    if ('note' in body) report.note = v.text(body.note, { field: 'Note', max: 300, moderated: false });
    report.resolvedBy = reopen ? null : admin.id;
    report.resolvedAt = reopen ? null : Date.now();
    record(admin, reopen ? 'reopen-report' : 'resolve-report', { reportId: id, userId: report.userId, note: report.note || '' });
    modlog.postResolved(admin, report, reopen);
  }

  // ---- Groups ------------------------------------------------------------------------

  function groupList() {
    const view = playerViewer();
    return Object.values(db.groups)
      .filter((g) => !g.closedAt)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((g) => ({
        ...groups.publicGroup(g),
        host: view(db.users[g.hostId]),
        discord: g.discord ? { status: g.discord.status, url: g.discord.url || null } : null,
        openReports: db.reports.filter((r) => r.groupId === g.id && isOpen(r)).length,
      }));
  }

  function closeGroup(admin, id) {
    const g = db.groups[id];
    if (!g) throw new HttpError(404, 'That group doesn’t exist anymore.');
    groups.forceClose(admin, g);
    record(admin, 'close-group', { groupId: g.id, note: `${g.gameName}: ${g.activity}` });
    modlog.postGroupClosed(admin, g);
  }

  // ---- Players -----------------------------------------------------------------------

  // Everyone, banned players included, matched on player name, Discord name or ID. Most recently seen first.
  function players(q = '') {
    const query = String(q).trim().toLowerCase().slice(0, 60);
    const view = playerViewer();
    let list = Object.values(db.users);
    if (query) {
      list = list.filter((u) =>
        u.id.toLowerCase() === query ||
        u.discord?.id === query ||
        [u.gamertag, u.discord?.username, u.discord?.globalName].some((name) => name && name.toLowerCase().includes(query)));
    }
    return list
      .sort((a, b) => (b.seenAt || b.createdAt) - (a.seenAt || a.createdAt))
      .slice(0, 100)
      .map(view);
  }

  function ban(admin, userId, body = {}) {
    const target = db.users[userId];
    if (!target) throw new HttpError(404, 'Player not found.');
    if (target.id === admin.id) throw new HttpError(400, 'You can’t ban yourself.');
    if (auth.isAdmin(target)) throw new HttpError(403, 'Admins can’t be banned.');
    if (target.banned) return;
    const note = v.text(body.note, { field: 'Reason', max: 200, moderated: false });
    groups.ban(admin, userId);
    target.bannedAt = Date.now();
    target.banNote = note;
    record(admin, 'ban', { userId, note });
    modlog.postBan(admin, target, note);
  }

  function unban(admin, userId) {
    const target = db.users[userId];
    if (!target) throw new HttpError(404, 'Player not found.');
    if (!target.banned) return;
    groups.unban(admin, userId);
    delete target.bannedAt;
    delete target.banNote;
    record(admin, 'unban', { userId });
    modlog.postUnban(admin, target);
  }

  // ---- Log and the reports channel -------------------------------------------------------

  const log = () =>
    [...db.audit]
      .reverse()
      .slice(0, 200)
      .map((entry) => ({ ...entry, byName: nameOf(entry.by), userName: entry.userId ? nameOf(entry.userId) : null }));

  async function testWebhook(admin) {
    if (!config.reportsWebhook) throw new HttpError(400, 'Set DISCORD_REPORTS_WEBHOOK on the server first.');
    if (!(await modlog.postTest(admin))) throw new HttpError(502, modlog.status().last?.error || 'Discord didn’t accept the message.');
    record(admin, 'test-webhook');
  }

  return { overview, reports, resolveReport, groupList, closeGroup, players, ban, unban, log, testWebhook };
}
