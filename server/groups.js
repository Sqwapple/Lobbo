// LFG groups: the board, joining, approvals, invites, launching, ready checks, chat and commends,
// plus the player lists that grow out of them (recently played with, player search).
import { config } from './config.js';
import { HttpError } from './lib/http.js';
import { randomId } from './lib/util.js';
import { rateLimit } from './lib/ratelimit.js';
import * as v from './validate.js';
import { GAME_MAP, PLATFORMS, REGIONS, LANGUAGES, SKILLS, TAGS, COMMENDS, REPORT_REASONS, keys } from './catalog.js';
import { createParty } from './party.js';
import * as discord from './discord.js';
import * as modlog from './modlog.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_HOSTED = 3;
const SUPPORTER_MAX_HOSTED = 5;
const BOOST_LENGTH = HOUR;
const BOOST_COOLDOWN = DAY;
const SUPPORTER_RECHECK = 10 * MINUTE;
const MAX_ACTIVE = 8;
const MAX_PENDING = 30;
const MAX_INVITES = 20;
const INVITE_TTL = 2 * HOUR;
const GUEST_TTL = 30 * DAY; // guests nobody has seen for this long are deleted
const CHAT_HISTORY = 200;
const RECENT_LIMIT = 30;
const SEARCH_LIMIT = 20;
const MAX_STREAMS_PER_ADDRESS = 20;

const PLATFORM_KEYS = keys(PLATFORMS);
const REGION_KEYS = keys(REGIONS);
const LANGUAGE_KEYS = keys(LANGUAGES);
const SKILL_KEYS = keys(SKILLS);
const COMMEND_KEYS = keys(COMMENDS);
const REPORT_KEYS = keys(REPORT_REASONS);

export const statusOf = (g) =>
  g.closedAt ? 'closed' : g.launchedAt ? 'launched' : g.memberIds.length >= g.size ? 'full' : 'open';

// The shape every stored group has. Used by create() and the demo seeder.
export function newGroupRecord(fields) {
  return {
    id: randomId(8),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    memberIds: [fields.hostId],
    pending: [],
    invites: {},
    kicked: [],
    partyIds: [],
    chat: [],
    contacts: {},
    commends: {},
    readyCheck: null,
    discord: null,
    launchedAt: null,
    closedAt: null,
    closeReason: null,
    startAt: null,
    joinMode: 'open',
    platforms: [],
    region: 'any',
    language: 'any',
    mic: false,
    skill: 'any',
    tags: [],
    adult: false,
    discordOnly: false,
    autoLaunch: true,
    description: '',
    ...fields,
  };
}

export function createGroups({ store, hub, auth }) {
  const { users, groups } = store.data;
  const party = createParty({ store, auth, publish, system });
  const hooks = { onRequest: null };

  // ---- Views ---------------------------------------------------------------

  function publicGroup(g) {
    return {
      id: g.id,
      game: { id: g.gameId, name: g.gameName },
      activity: g.activity,
      description: g.description,
      size: g.size,
      hostId: g.hostId,
      members: g.memberIds.map((id) => auth.publicUser(users[id])).filter(Boolean),
      status: statusOf(g),
      joinMode: g.joinMode,
      startAt: g.startAt,
      createdAt: g.createdAt,
      launchedAt: g.launchedAt,
      closedAt: g.closedAt,
      platforms: g.platforms,
      region: g.region,
      language: g.language,
      mic: g.mic,
      skill: g.skill,
      tags: g.tags,
      adult: g.adult,
      discordOnly: g.discordOnly,
      pendingCount: g.pending.length,
      discordParty: Boolean(g.discord?.channelId),
      boostedUntil: g.boostedUntil > Date.now() ? g.boostedUntil : null,
    };
  }

  // Invites last a couple of hours, or until the group ends.
  const inviteFor = (g, userId) => {
    const invite = g.invites?.[userId];
    return invite && !g.closedAt && Date.now() - invite.at < INVITE_TTL ? invite : null;
  };
  const invitedIds = (g) => Object.keys(g.invites || {}).filter((id) => inviteFor(g, id));

  function roleOf(g, userId) {
    if (!userId) return 'none';
    if (g.hostId === userId) return 'host';
    if (g.memberIds.includes(userId)) return 'member';
    if (g.pending.some((p) => p.userId === userId)) return 'pending';
    if (inviteFor(g, userId)) return 'invited';
    if (g.closedAt && g.partyIds.includes(userId)) return 'alumni';
    return 'none';
  }

  // Chat is sent once (on page load) and then streamed, so live updates leave it out.
  function detailFor(g, viewerId, { withChat = false } = {}) {
    const role = roleOf(g, viewerId);
    const detail = { ...publicGroup(g), role, autoLaunch: g.autoLaunch };
    if (role === 'pending') {
      const request = g.pending.find((p) => p.userId === viewerId);
      detail.myRequest = { note: request.note, at: request.at };
    }
    if (role === 'invited') {
      const invite = inviteFor(g, viewerId);
      detail.invite = { by: auth.publicUser(users[invite.by]), at: invite.at };
    }
    if (role === 'host') {
      detail.pending = g.pending
        .map((p) => ({ user: auth.publicUser(users[p.userId]), note: p.note, at: p.at }))
        .filter((p) => p.user);
      detail.invites = invitedIds(g)
        .map((id) => ({ user: auth.publicUser(users[id]), at: g.invites[id].at }))
        .filter((invite) => invite.user);
    }
    if (role === 'host' || role === 'member' || role === 'alumni') {
      detail.contacts = g.contacts;
      detail.readyCheck = g.readyCheck;
      detail.discord = discordView(g);
      detail.partyIds = g.partyIds;
      detail.commended = g.commends[viewerId] || {};
      detail.people = peopleOf(g);
      if (withChat) detail.chat = g.chat;
    }
    return detail;
  }

  function discordView(g) {
    if (!party.enabled) return { enabled: false };
    const d = g.discord;
    return { enabled: true, status: d?.status || 'idle', url: d?.url || null, error: d?.error || null, members: d?.members || {} };
  }

  // Everyone a viewer might need a name for: members, past party members, chat authors.
  function peopleOf(g) {
    const ids = new Set([...g.memberIds, ...g.partyIds]);
    for (const message of g.chat) if (message.userId) ids.add(message.userId);
    const people = {};
    for (const id of ids) {
      const person = auth.publicUser(users[id]);
      if (person) people[id] = person;
    }
    return people;
  }

  const audienceOf = (g) =>
    new Set([...g.memberIds, ...g.pending.map((p) => p.userId), ...invitedIds(g), ...(g.closedAt ? g.partyIds : [])]);
  const chatAudienceOf = (g) => new Set([...g.memberIds, ...(g.closedAt ? g.partyIds : [])]);

  // ---- Live updates ----------------------------------------------------------

  function publish(g, { dropped = [] } = {}) {
    g.updatedAt = Date.now();
    store.save();
    if (g.closedAt) hub.broadcast('group:remove', { id: g.id });
    else hub.broadcast('group', publicGroup(g));
    const audience = audienceOf(g);
    for (const id of audience) hub.toUser(id, 'detail', detailFor(g, id));
    for (const id of dropped) if (!audience.has(id)) hub.toUser(id, 'detail:remove', { id: g.id });
    scheduleStats();
  }

  function addMessage(g, fields) {
    const message = { id: randomId(10), at: Date.now(), ...fields };
    g.chat.push(message);
    if (g.chat.length > CHAT_HISTORY) g.chat.splice(0, g.chat.length - CHAT_HISTORY);
    const person = message.userId ? auth.publicUser(users[message.userId]) : null;
    for (const id of chatAudienceOf(g)) hub.toUser(id, 'chat', { groupId: g.id, message, person });
    store.save();
    return message;
  }

  function system(g, text) {
    return addMessage(g, { kind: 'system', text });
  }

  const notify = (userId, payload) => hub.toUser(userId, 'notify', payload);

  function stats() {
    let openGroups = 0;
    let openSlots = 0;
    let partiesToday = 0;
    const since = Date.now() - DAY;
    for (const g of Object.values(groups)) {
      if (g.launchedAt && g.launchedAt > since) partiesToday += 1;
      if (g.closedAt) continue;
      const free = g.size - g.memberIds.length;
      if (free > 0) {
        openGroups += 1;
        openSlots += free;
      }
    }
    return { online: hub.onlineCount(), openGroups, openSlots, partiesToday };
  }

  let statsTimer = null;
  function scheduleStats() {
    if (statsTimer) return;
    statsTimer = setTimeout(() => {
      statsTimer = null;
      hub.broadcast('stats', stats());
    }, 1000);
    statsTimer.unref();
  }
  hub.onPresenceChange(scheduleStats);

  // Groups the player should see in "Your groups" (plus ones that ended in the last day).
  function groupsFor(userId) {
    const cutoff = Date.now() - DAY;
    return Object.values(groups).filter((g) => (!g.closedAt || g.closedAt > cutoff) && audienceOf(g).has(userId));
  }

  function connect(ctx) {
    // Plenty for a few people sharing a connection, each with several tabs open, but it stops one
    // address holding thousands of connections open to run the server out of memory.
    if (config.rateLimits && hub.connectionsFrom(ctx.ip) >= MAX_STREAMS_PER_ADDRESS) {
      throw new HttpError(429, 'Too many Lobbo tabs are open on this connection. Close a few, then reload.');
    }
    const client = hub.connect(ctx.req, ctx.res, ctx.user?.id || null, ctx.ip);
    hub.send(client, 'snapshot', {
      groups: Object.values(groups).filter((g) => !g.closedAt).map(publicGroup),
      details: ctx.user ? groupsFor(ctx.user.id).map((g) => detailFor(g, ctx.user.id)) : [],
      stats: stats(),
      me: ctx.user ? auth.me(ctx.user) : null,
    });
    if (ctx.user) checkSupporter(ctx.user).catch(() => {});
  }

  // ---- Helpers -------------------------------------------------------------

  function requireProfile(user) {
    if (!user.gamertag) throw new HttpError(400, 'Pick a player name in your profile first.');
  }

  function assertHost(g, user) {
    if (g.hostId !== user.id) throw new HttpError(403, 'Only the host can do that.');
  }

  function assertActive(g) {
    if (g.closedAt) throw new HttpError(410, 'This group has ended.');
  }

  const activeGroupsOf = (userId) => Object.values(groups).filter((g) => !g.closedAt && g.memberIds.includes(userId));

  function parseStart(value) {
    if (value === undefined || value === null || value === '' || value === 'now') return null;
    const at = Number(value);
    if (!Number.isFinite(at)) throw new HttpError(400, 'Choose a valid start time.');
    if (at - Date.now() < 5 * MINUTE) return null; // close enough to "now"
    if (at - Date.now() > 14 * DAY) throw new HttpError(400, 'You can schedule up to 14 days ahead.');
    return Math.round(at);
  }

  function parseGroup(body) {
    const gameId = v.oneOf(body.gameId, Object.keys(GAME_MAP), 'game');
    return {
      gameId,
      gameName: gameId === 'other' ? v.text(body.gameName, { field: 'Game name', max: 40, required: true }) : GAME_MAP[gameId].name,
      activity: v.text(body.activity, { field: 'Activity', max: 40, required: true }),
      description: v.text(body.description, { field: 'Description', max: 300, multiline: true }),
      size: v.integer(body.size, { field: 'Group size', min: 2, max: 16 }),
      startAt: parseStart(body.startAt),
      joinMode: v.oneOf(body.joinMode ?? 'open', ['open', 'approval'], 'join mode'),
      platforms: v.someOf(body.platforms, PLATFORM_KEYS, 'platforms'),
      region: v.oneOf(body.region ?? 'any', REGION_KEYS, 'region'),
      language: v.oneOf(body.language ?? 'any', LANGUAGE_KEYS, 'language'),
      mic: v.flag(body.mic),
      skill: v.oneOf(body.skill ?? 'any', SKILL_KEYS, 'skill level'),
      tags: v.someOf(body.tags, TAGS, 'tags', 5),
      adult: v.flag(body.adult),
      discordOnly: config.discord.loginEnabled && v.flag(body.discordOnly),
      autoLaunch: body.autoLaunch === undefined ? true : v.flag(body.autoLaunch),
    };
  }

  // Why a player can't join, or null if they can.
  function joinProblem(g, user) {
    if (g.closedAt) return [410, 'This group has ended.'];
    if (g.kicked.includes(user.id)) return [403, 'The host removed you from this group.'];
    const others = g.memberIds.map((id) => users[id]).filter(Boolean);
    if (others.some((other) => other.blocked?.includes(user.id) || user.blocked?.includes(other.id))) {
      return [403, 'You can’t join this group.'];
    }
    if (g.adult && !user.adult) return [403, 'This group is 18+. Confirm your age in your profile to join.'];
    if (g.discordOnly && !user.discord) return [403, 'The host only accepts players with Discord linked. Link it in your profile.'];
    if (g.memberIds.length >= g.size) return [409, 'This group is full.'];
    return null;
  }

  // ---- Creating and editing ------------------------------------------------

  function create(host, body) {
    requireProfile(host);
    rateLimit(`create:${host.id}`, 6, 10 * MINUTE, 'You’ve made a lot of groups recently. Try again in a few minutes.');
    const active = activeGroupsOf(host.id);
    if (active.filter((g) => g.hostId === host.id).length >= (host.supporter ? SUPPORTER_MAX_HOSTED : MAX_HOSTED)) {
      throw new HttpError(409, host.supporter
        ? `You can host up to ${SUPPORTER_MAX_HOSTED} groups at once. End one first.`
        : `You can host up to ${MAX_HOSTED} groups at once. End one first, or become a supporter to host ${SUPPORTER_MAX_HOSTED}.`);
    }
    if (active.length >= MAX_ACTIVE) throw new HttpError(409, `You’re already in ${MAX_ACTIVE} groups. Leave one first.`);
    const g = newGroupRecord({ ...parseGroup(body), hostId: host.id });
    groups[g.id] = g;
    system(g, `${host.gamertag} created the group.`);
    if (host.autoShare) shareContact(g, host, { quiet: true });
    publish(g);
    return g;
  }

  function update(g, host, body) {
    assertHost(g, host);
    assertActive(g);
    if ('description' in body) g.description = v.text(body.description, { field: 'Description', max: 300, multiline: true });
    if ('size' in body) g.size = v.integer(body.size, { field: 'Group size', min: Math.max(2, g.memberIds.length), max: 16 });
    if ('joinMode' in body) g.joinMode = v.oneOf(body.joinMode, ['open', 'approval'], 'join mode');
    if ('startAt' in body) g.startAt = parseStart(body.startAt);
    if ('mic' in body) g.mic = v.flag(body.mic);
    if ('autoLaunch' in body) g.autoLaunch = v.flag(body.autoLaunch);
    system(g, `${host.gamertag} updated the group details.`);
    publish(g);
    if (!g.launchedAt && g.autoLaunch && g.memberIds.length >= g.size) launch(g, { auto: true });
  }

  // ---- Joining and leaving -------------------------------------------------

  function join(g, user, body = {}) {
    requireProfile(user);
    rateLimit(`join:${user.id}`, 30, MINUTE);
    if (g.memberIds.includes(user.id)) return 'member';
    if (g.pending.some((p) => p.userId === user.id)) return 'pending';
    const problem = joinProblem(g, user);
    if (problem) throw new HttpError(...problem);
    if (activeGroupsOf(user.id).length >= MAX_ACTIVE) throw new HttpError(409, `You’re already in ${MAX_ACTIVE} groups. Leave one first.`);
    const note = v.text(body.note, { field: 'Note', max: 140 });

    // An invite from the host skips the approval queue.
    if (g.joinMode === 'approval' && g.hostId !== user.id && !inviteFor(g, user.id)) {
      if (g.pending.length >= MAX_PENDING) throw new HttpError(409, 'This group has lots of requests already. Try another one.');
      g.pending.push({ userId: user.id, note, at: Date.now() });
      notify(g.hostId, { kind: 'request', groupId: g.id, title: 'New join request', body: `${user.gamertag} wants to join your ${g.gameName} group.` });
      publish(g);
      hooks.onRequest?.(g, user);
      return 'pending';
    }
    addMember(g, user);
    return 'member';
  }

  function addMember(g, user) {
    g.memberIds.push(user.id);
    g.pending = g.pending.filter((p) => p.userId !== user.id);
    if (g.invites) delete g.invites[user.id];
    if (g.launchedAt) {
      if (!g.partyIds.includes(user.id)) g.partyIds.push(user.id);
      notePlayedTogether(g, [user.id]);
    }
    system(g, `${user.gamertag} joined the group.`);
    if (user.autoShare) shareContact(g, user, { quiet: true });
    if (user.id !== g.hostId) {
      notify(g.hostId, { kind: 'join', groupId: g.id, title: `${user.gamertag} joined`, body: `${g.gameName}: ${g.memberIds.length}/${g.size} players` });
    }
    const full = g.memberIds.length >= g.size;
    if (full && !g.launchedAt && !g.autoLaunch) {
      notify(g.hostId, { kind: 'full', groupId: g.id, title: 'Your group is full!', body: 'Launch the party when everyone’s ready.', important: true });
    }
    publish(g);
    if (g.launchedAt) party.syncMember(g, user).catch((err) => console.error('[party] sync failed', err));
    else if (full && g.autoLaunch) launch(g, { auto: true });
  }

  function accept(g, host, userId) {
    assertHost(g, host);
    assertActive(g);
    const request = g.pending.find((p) => p.userId === userId);
    if (!request) throw new HttpError(404, 'That request isn’t pending anymore.');
    if (g.memberIds.length >= g.size) throw new HttpError(409, 'Your group is full. Make it bigger or remove someone first.');
    const user = users[userId];
    if (!user || user.banned) {
      g.pending = g.pending.filter((p) => p !== request);
      publish(g);
      throw new HttpError(404, 'That player is no longer around.');
    }
    notify(userId, { kind: 'accepted', groupId: g.id, title: 'You’re in!', body: `${host.gamertag} accepted you into their ${g.gameName} group.`, important: true });
    addMember(g, user);
  }

  function decline(g, host, userId) {
    assertHost(g, host);
    const before = g.pending.length;
    g.pending = g.pending.filter((p) => p.userId !== userId);
    if (g.pending.length === before) return;
    notify(userId, { kind: 'declined', groupId: g.id, title: 'Request not accepted', body: `The ${g.gameName} group went another way this time.` });
    publish(g, { dropped: [userId] });
  }

  // ---- Invites -----------------------------------------------------------------

  // Why `host` can't invite `target`, or null if they can.
  function inviteProblem(target, host) {
    if (blockedEitherWay(target, host)) return 'You can’t invite this player.';
    if (target.invites === 'off') return `${target.gamertag} isn’t taking invites right now.`;
    if (target.invites === 'played' && !target.recent?.some((entry) => entry.id === host.id)) {
      return `${target.gamertag} only takes invites from people they’ve played with.`;
    }
    return null;
  }

  // Drops invites that ran out. Returns who they were for, so their copy of the group can be removed.
  function pruneInvites(g) {
    const expired = Object.keys(g.invites || {}).filter((id) => !inviteFor(g, id));
    for (const id of expired) delete g.invites[id];
    return expired;
  }

  function invite(g, host, body) {
    assertHost(g, host);
    assertActive(g);
    const target = users[String(body.userId || '')];
    if (!target || target.banned) throw new HttpError(404, 'Player not found.');
    if (g.memberIds.includes(target.id)) throw new HttpError(409, `${target.gamertag} is already in your group.`);
    // They already asked to join, so an invite is a yes.
    if (g.pending.some((p) => p.userId === target.id)) return accept(g, host, target.id);
    if (g.memberIds.length >= g.size) throw new HttpError(409, 'Your group is full.');
    const problem = inviteProblem(target, host);
    if (problem) throw new HttpError(403, problem);
    if (inviteFor(g, target.id)) throw new HttpError(409, `You already invited ${target.gamertag}.`);
    if (invitedIds(g).length >= MAX_INVITES) throw new HttpError(409, 'You have lots of invites out already. Wait for a few replies first.');
    rateLimit(`invite:${host.id}`, 15, 10 * MINUTE, 'You’ve sent a lot of invites. Try again in a few minutes.');
    g.invites ||= {};
    const expired = pruneInvites(g);
    g.kicked = g.kicked.filter((id) => id !== target.id); // inviting someone back undoes a kick
    g.invites[target.id] = { by: host.id, at: Date.now() };
    notify(target.id, {
      kind: 'invite',
      groupId: g.id,
      title: `${host.gamertag} invited you`,
      body: `${g.gameName}: ${g.activity} (${g.memberIds.length}/${g.size})`,
      important: true,
    });
    publish(g, { dropped: expired });
  }

  function cancelInvite(g, host, userId) {
    assertHost(g, host);
    if (!Object.hasOwn(g.invites || {}, userId)) return;
    delete g.invites[userId];
    publish(g, { dropped: [userId] });
  }

  function declineInvite(g, user) {
    if (!inviteFor(g, user.id)) return;
    delete g.invites[user.id];
    notify(g.hostId, { kind: 'invite-declined', groupId: g.id, title: `${user.gamertag} can’t make it`, body: `They passed on your ${g.gameName} invite.` });
    publish(g, { dropped: [user.id] });
  }

  function leave(g, user) {
    if (g.pending.some((p) => p.userId === user.id)) {
      g.pending = g.pending.filter((p) => p.userId !== user.id);
      publish(g, { dropped: [user.id] });
      return;
    }
    if (!g.memberIds.includes(user.id)) return;
    removeMember(g, user.id, `${user.gamertag} left the group.`);
  }

  function kick(g, host, userId) {
    assertHost(g, host);
    assertActive(g);
    if (userId === host.id) throw new HttpError(400, 'Use Leave to leave your own group.');
    if (!g.memberIds.includes(userId)) throw new HttpError(404, 'That player isn’t in your group.');
    g.kicked.push(userId);
    g.partyIds = g.partyIds.filter((id) => id !== userId);
    notify(userId, { kind: 'kicked', groupId: g.id, title: 'Removed from group', body: `The host removed you from the ${g.gameName} group.` });
    removeMember(g, userId, `${users[userId]?.gamertag || 'A player'} was removed by the host.`);
  }

  function removeMember(g, userId, message) {
    g.memberIds = g.memberIds.filter((id) => id !== userId);
    delete g.contacts[userId];
    if (g.readyCheck) delete g.readyCheck.responses[userId];
    if (users[userId]) party.removeMember(g, users[userId]);
    if (!g.memberIds.length) {
      close(g, 'empty', { dropped: [userId] });
      return;
    }
    if (g.hostId === userId) {
      g.hostId = g.memberIds[0];
      const newHost = users[g.hostId];
      system(g, `${message} ${newHost?.gamertag || 'Someone'} is the host now.`);
      notify(g.hostId, { kind: 'host', groupId: g.id, title: 'You’re the host now', body: `You’re in charge of the ${g.gameName} group.` });
    } else {
      system(g, message);
    }
    publish(g, { dropped: [userId] });
  }

  // ---- Launching and ending ------------------------------------------------

  function launch(g, { auto = false } = {}) {
    assertActive(g);
    if (g.launchedAt) return;
    if (!auto && g.memberIds.length < 2) throw new HttpError(400, 'You need at least 2 players to launch.');
    g.launchedAt = Date.now();
    g.partyIds = [...g.memberIds];
    notePlayedTogether(g, g.memberIds);
    system(g, auto ? 'The group is full, so the party launched.' : 'The host launched the party.');
    const next = party.enabled ? 'Setting up your private Discord channel…' : 'Share your Discord in the group chat to link up.';
    for (const id of g.memberIds) {
      notify(id, { kind: 'launch', groupId: g.id, title: 'Party launched!', body: `${g.gameName}: ${next}`, important: true });
    }
    publish(g);
    party.launch(g).catch((err) => console.error('[party] launch failed', err));
  }

  function launchByHost(g, host) {
    assertHost(g, host);
    launch(g);
  }

  function end(g, host) {
    assertHost(g, host);
    close(g, 'ended');
  }

  function close(g, reason, { dropped = [] } = {}) {
    if (g.closedAt) return;
    const waitingIds = [...g.pending.map((p) => p.userId), ...invitedIds(g)];
    g.closedAt = Date.now();
    g.closeReason = reason;
    g.pending = [];
    g.invites = {};
    g.readyCheck = null;
    const messages = {
      ended: 'The host ended the session. GG!',
      expired: 'This group expired.',
      empty: 'Everyone left, so the group closed.',
      banned: 'A moderator closed this group.',
      moderator: 'A moderator closed this group.',
    };
    system(g, messages[reason] || 'This group closed.');
    party.close(g).catch((err) => console.error('[party] close failed', err));
    publish(g, { dropped: [...dropped, ...waitingIds] });
  }

  // ---- Ready checks ------------------------------------------------------------

  function startReadyCheck(g, host) {
    assertHost(g, host);
    assertActive(g);
    if (g.memberIds.length < 2) throw new HttpError(400, 'You need at least 2 players for a ready check.');
    rateLimit(`ready:${g.id}`, 4, MINUTE);
    g.readyCheck = { id: randomId(6), startedAt: Date.now(), expiresAt: Date.now() + MINUTE, doneAt: null, responses: { [host.id]: true } };
    system(g, `${host.gamertag} started a ready check.`);
    for (const id of g.memberIds) {
      if (id !== host.id) notify(id, { kind: 'ready', groupId: g.id, title: 'Ready check!', body: `${g.gameName}: are you ready?`, important: true });
    }
    publish(g);
  }

  function respondReady(g, user, ready) {
    if (!g.memberIds.includes(user.id)) throw new HttpError(403, 'Join the group first.');
    const check = g.readyCheck;
    if (!check || check.doneAt || check.expiresAt < Date.now()) throw new HttpError(410, 'There’s no ready check running.');
    check.responses[user.id] = v.flag(ready);
    if (g.memberIds.every((id) => check.responses[id] === true)) {
      check.doneAt = Date.now();
      system(g, 'Everyone is ready.');
    } else if (!check.responses[user.id]) {
      system(g, `${user.gamertag} isn’t ready yet.`);
    }
    publish(g);
  }

  // ---- Chat and contact sharing ----------------------------------------------

  function postChat(g, user, text) {
    assertActive(g);
    if (!g.memberIds.includes(user.id)) throw new HttpError(403, 'Join the group to chat.');
    rateLimit(`chat:${user.id}`, 8, 10_000, 'Slow down, you’re sending messages too fast.');
    addMessage(g, { kind: 'user', userId: user.id, text: v.text(text, { field: 'Message', max: 500, required: true, multiline: true }) });
  }

  function shareContact(g, user, { quiet = false } = {}) {
    if (!quiet) assertActive(g);
    if (!g.memberIds.includes(user.id)) throw new HttpError(403, 'Join the group first.');
    const card = { gamertag: user.gamertag, discord: user.discord?.username || user.discordHandle || null };
    if (!card.discord && !quiet) throw new HttpError(400, 'Add your Discord username to your profile first.');
    const previous = g.contacts[user.id];
    g.contacts[user.id] = card;
    if (!previous || previous.discord !== card.discord) addMessage(g, { kind: 'contact', userId: user.id, contact: card });
    if (!quiet) publish(g);
  }

  function askContacts(g, host) {
    assertHost(g, host);
    assertActive(g);
    rateLimit(`ask:${g.id}`, 2, MINUTE);
    system(g, `${host.gamertag} asked everyone to share their Discord so the squad can party up.`);
    for (const id of g.memberIds) {
      if (id !== host.id && !g.contacts[id]) {
        notify(id, { kind: 'contacts', groupId: g.id, title: 'Share your Discord', body: `${host.gamertag} asked the squad to share their Discord.`, important: true });
      }
    }
  }

  // ---- Reputation, reports, moderation ---------------------------------------

  function commend(g, user, body) {
    const targetId = String(body.userId || '');
    const kind = v.oneOf(body.kind, COMMEND_KEYS, 'commend');
    if (!g.launchedAt) throw new HttpError(400, 'You can commend teammates once the party has launched.');
    if (targetId === user.id) throw new HttpError(400, 'Nice try, but you can’t commend yourself.');
    if (!g.partyIds.includes(user.id) || !g.partyIds.includes(targetId)) {
      throw new HttpError(403, 'You can only commend players you partied with.');
    }
    const target = users[targetId];
    if (!target) throw new HttpError(404, 'Player not found.');
    const given = (g.commends[user.id] ||= {});
    if (given[targetId]) throw new HttpError(409, 'You already commended this player for this session.');
    given[targetId] = kind;
    target.commends[kind] = (target.commends[kind] || 0) + 1;
    const label = COMMENDS.find(([key]) => key === kind)[1];
    notify(targetId, { kind: 'commend', groupId: g.id, title: 'You got a commend', body: `${user.gamertag}: ${label}` });
    hub.toUser(targetId, 'me', auth.me(target));
    publish(g);
    refreshUser(target);
  }

  function report(user, body) {
    rateLimit(`report:${user.id}`, 10, HOUR);
    const reason = v.oneOf(body.reason, REPORT_KEYS, 'reason');
    const details = v.text(body.details, { field: 'Details', max: 500, multiline: true, moderated: false });
    const target = body.userId ? users[body.userId] : null;
    const g = body.groupId ? groups[body.groupId] : null;
    if (!target && !g) throw new HttpError(400, 'Choose a player or group to report.');
    const entry = {
      id: randomId(10),
      at: Date.now(),
      by: user.id,
      userId: target?.id || null,
      groupId: g?.id || null,
      reason,
      details,
      status: 'open',
      // Keep the evidence, since groups and chats are deleted after a few days.
      evidence: g
        ? { game: g.gameName, activity: g.activity, description: g.description, chat: g.chat.filter((m) => !target || m.userId === target.id).slice(-20) }
        : null,
    };
    store.data.reports.push(entry);
    if (store.data.reports.length > 5000) store.data.reports.splice(0, store.data.reports.length - 5000);
    store.save();

    const label = REPORT_REASONS.find(([key]) => key === reason)[1];
    modlog.postReport({ report: entry, reason: label, reporter: user, target, nameOf: (id) => users[id]?.gamertag || 'Unknown player' });
    // Admins with the site open get a heads-up too.
    for (const admin of Object.values(users)) {
      if (auth.isAdmin(admin)) {
        notify(admin.id, { kind: 'report', title: 'New report', body: `${label}${target ? `: ${target.gamertag}` : ''}`, href: '/admin?tab=reports' });
      }
    }
    return entry;
  }

  function ban(admin, userId) {
    if (!auth.isAdmin(admin)) throw new HttpError(403, 'Admins only.');
    const target = users[userId];
    if (!target) throw new HttpError(404, 'Player not found.');
    target.banned = true;
    for (const g of Object.values(groups)) {
      if (g.closedAt) continue;
      if (g.hostId === userId) close(g, 'banned');
      else if (g.memberIds.includes(userId)) removeMember(g, userId, `${target.gamertag} left the group.`);
      else if (g.pending.some((p) => p.userId === userId)) leave(g, target);
    }
    for (const [key, session] of Object.entries(store.data.sessions)) if (session.userId === userId) delete store.data.sessions[key];
    hub.closeUser(userId);
    store.save();
  }

  function unban(admin, userId) {
    if (!auth.isAdmin(admin)) throw new HttpError(403, 'Admins only.');
    const target = users[userId];
    if (!target) throw new HttpError(404, 'Player not found.');
    target.banned = false;
    store.save();
  }

  // An admin ending a group early. Everyone in it is told, and its Discord channel goes.
  function forceClose(admin, g) {
    if (!auth.isAdmin(admin)) throw new HttpError(403, 'Admins only.');
    assertActive(g);
    for (const id of g.memberIds) {
      notify(id, { kind: 'closed', groupId: g.id, title: 'Group closed', body: `A moderator closed your ${g.gameName} group.` });
    }
    close(g, 'moderator');
  }

  // Re-broadcast a player's groups after their name, avatar or reputation changes.
  function refreshUser(user) {
    for (const g of Object.values(groups)) {
      if (!g.closedAt && (g.memberIds.includes(user.id) || g.pending.some((p) => p.userId === user.id) || inviteFor(g, user.id))) publish(g);
    }
  }

  // ---- Players -------------------------------------------------------------------

  const playerCard = (user) => ({ ...auth.publicUser(user), online: hub.isOnline(user.id) });
  const blockedEitherWay = (a, b) => Boolean(a.blocked?.includes(b.id) || b.blocked?.includes(a.id));

  // Everyone in a launched party goes into each other's "recently played with" list, newest first.
  function rememberTogether(g, userId, otherId) {
    const user = users[userId];
    if (!user) return;
    const list = user.recent || [];
    const previous = list.find((entry) => entry.id === otherId);
    const entry = {
      id: otherId,
      at: Date.now(),
      gameId: g.gameId,
      gameName: g.gameName,
      activity: g.activity,
      groupId: g.id,
      times: (previous?.times || 0) + (previous?.groupId === g.id ? 0 : 1),
    };
    user.recent = [entry, ...list.filter((e) => e.id !== otherId)].slice(0, RECENT_LIMIT);
  }

  function notePlayedTogether(g, newcomerIds) {
    for (const id of newcomerIds) {
      for (const other of g.memberIds) {
        if (other === id) continue;
        rememberTogether(g, id, other);
        rememberTogether(g, other, id);
      }
    }
  }

  const togetherView = (entry) => ({
    at: entry.at,
    times: entry.times,
    game: { id: entry.gameId, name: entry.gameName },
    activity: entry.activity,
    groupId: entry.groupId,
  });

  function recentFor(user) {
    return (user.recent || [])
      .filter((entry) => users[entry.id] && !users[entry.id].banned && !blockedEitherWay(user, users[entry.id]))
      .map((entry) => ({ player: playerCard(users[entry.id]), ...togetherView(entry) }));
  }

  // Lower-case, without accents, spaces or symbols, so "nova strike" finds NovaStrike.
  const searchKey = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  function searchPlayers(viewer, query) {
    const q = searchKey(v.text(query, { field: 'Search', max: 40, moderated: false }));
    if ([...q].length < 2) return [];
    const found = [];
    for (const user of Object.values(users)) {
      // People who blocked you don't show up, but people you blocked do, so you can unblock them.
      if (!user.gamertag || user.banned || (viewer && user.blocked?.includes(viewer.id))) continue;
      const name = searchKey(user.gamertag);
      const at = name.indexOf(q);
      if (at >= 0) found.push({ card: playerCard(user), rank: name === q ? 0 : at === 0 ? 1 : 2 });
    }
    // Exact names first, then names that start with the search, then online players and reputation.
    found.sort((a, b) =>
      a.rank - b.rank ||
      Number(b.card.online) - Number(a.card.online) ||
      b.card.rep - a.card.rep ||
      a.card.gamertag.localeCompare(b.card.gamertag));
    return found.slice(0, SEARCH_LIMIT).map(({ card }) => card);
  }

  function profile(userId, viewer) {
    const user = users[userId];
    if (!user || user.banned) throw new HttpError(404, 'Player not found.');
    const other = viewer && viewer.id !== user.id;
    const together = other ? viewer.recent?.find((entry) => entry.id === user.id) : null;
    return {
      user: { ...auth.profileOf(user), online: hub.isOnline(user.id) },
      hosting: Object.values(groups).filter((g) => !g.closedAt && g.hostId === user.id).map(publicGroup),
      blockedByYou: Boolean(viewer?.blocked?.includes(user.id)),
      playedWith: together ? togetherView(together) : null,
      inviteProblem: other ? inviteProblem(user, viewer) : null,
    };
  }

  // ---- Supporters ----------------------------------------------------------------

  // Supporter status is a role in the party server that Ko-fi (or Patreon) hands out,
  // so Lobbo never touches payments. Checked at sign-in, then at most every 10 minutes.
  async function checkSupporter(user, { force = false } = {}) {
    const roleId = config.discord.supporterRoleId;
    let supporter = false;
    if (party.enabled && roleId && user.discord) {
      if (!force && Date.now() - (user.supporterCheckedAt || 0) < SUPPORTER_RECHECK) return Boolean(user.supporter);
      user.supporterCheckedAt = Date.now();
      try {
        const member = await discord.getGuildMember(user.discord.id);
        supporter = Boolean(member?.roles?.includes(roleId));
      } catch (err) {
        console.warn(`[supporters] Couldn't check ${user.discord.username}: ${err.message}`);
        return Boolean(user.supporter);
      }
    }
    if (Boolean(user.supporter) !== supporter) {
      user.supporter = supporter;
      store.save();
      hub.toUser(user.id, 'me', auth.me(user));
      refreshUser(user);
    }
    return supporter;
  }

  // Supporter perk: pin a group you host to the top of the board for an hour, once a day.
  function boost(g, host) {
    assertHost(g, host);
    assertActive(g);
    if (!host.supporter) throw new HttpError(403, `Boosting is a ${config.appName} Supporter perk.`);
    if (g.memberIds.length >= g.size) throw new HttpError(409, 'Your group is already full.');
    const readyAt = (host.lastBoostAt || 0) + BOOST_COOLDOWN;
    if (Date.now() < readyAt) {
      const hours = Math.ceil((readyAt - Date.now()) / HOUR);
      throw new HttpError(429, `You can boost again in ${hours} hour${hours === 1 ? '' : 's'}.`);
    }
    host.lastBoostAt = Date.now();
    g.boostedUntil = Date.now() + BOOST_LENGTH;
    system(g, `${host.gamertag} boosted the group to the top of the board for an hour.`);
    hub.toUser(host.id, 'me', auth.me(host));
    publish(g);
  }

  // ---- For you -------------------------------------------------------------------

  // Open groups worth a look, picked from who the player has played with, the games they've played,
  // how well-commended the host is, and their profile. Groups they're in or can't join are left out.
  function recommendFor(user, limit = 4) {
    const recent = user.recent || [];
    // Sessions per game: one party with three people is still one session.
    const sessions = new Map();
    for (const entry of recent) sessions.set(entry.gameId, (sessions.get(entry.gameId) || new Set()).add(entry.groupId));
    const playedWith = new Set(recent.map((entry) => entry.id));
    const picks = [];
    for (const g of Object.values(groups)) {
      if (roleOf(g, user.id) !== 'none' || joinProblem(g, user)) continue;
      const host = users[g.hostId];
      const friends = g.memberIds.filter((id) => playedWith.has(id)).map((id) => users[id]).filter(Boolean);
      const played = sessions.get(g.gameId)?.size || 0;
      const rep = host ? auth.publicUser(host).rep : 0;
      const platformFits = !g.platforms.length || g.platforms.some((p) => user.platforms?.includes(p));
      const languageFits = g.language === 'any' || user.languages?.includes(g.language);
      const regionFits = g.region === 'any' || g.region === user.region;
      const soon = !g.startAt || g.startAt - Date.now() < 30 * MINUTE;
      const score =
        friends.length * 3 + (host && friends.includes(host) ? 2 : 0) + Math.min(played, 3) + Math.min(rep, 10) / 5 +
        (platformFits ? 1 : -3) + (languageFits ? 1 : -4) + (regionFits ? 0.5 : 0) + g.memberIds.length / g.size + (soon ? 0.5 : 0);
      if (score <= 0) continue;
      let reason;
      if (host && friends.includes(host)) reason = `You’ve played with the host, ${host.gamertag}`;
      else if (friends.length) reason = `You’ve played with ${friends[0].gamertag}${friends.length > 1 ? ` and ${friends.length - 1} more` : ''}`;
      else if (played) reason = played > 1 ? `You’ve played ${g.gameName} ${played} times` : `You’ve played ${g.gameName} before`;
      else if (rep >= 5) reason = `Host has ${rep} commends`;
      else if (g.platforms.length && platformFits) reason = regionFits && g.region !== 'any' ? 'Fits your platform and region' : 'Fits your platform';
      else reason = soon ? 'Playing now' : 'Has open seats';
      picks.push({ g, score, reason });
    }
    return picks
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ g, reason }) => ({ group: publicGroup(g), reason }));
  }

  // ---- Quick Match -------------------------------------------------------------

  // Drops the player into the best open group for a game, or starts one others can join.
  function quickMatch(user, body) {
    requireProfile(user);
    rateLimit(`quick:${user.id}`, 12, MINUTE);
    const gameId = v.oneOf(body.gameId, Object.keys(GAME_MAP).filter((id) => id !== 'other'), 'game');
    const activity = v.text(body.activity, { field: 'Activity', max: 40 });
    const platform = body.platform ? v.oneOf(body.platform, PLATFORM_KEYS, 'platform') : null;
    const now = Date.now();

    const score = (g) => {
      let points = (g.memberIds.length / g.size) * 4; // nearly-full groups first
      if (g.memberIds.some((id) => hub.isOnline(id))) points += 3; // someone is actually around
      if (platform && g.platforms.includes(platform)) points += 2;
      points += g.language === 'any' || user.languages?.includes(g.language) ? 2 : -6;
      if (g.region === 'any' || g.region === user.region) points += 2;
      if (g.mic === Boolean(user.mic)) points += 1;
      return points;
    };
    const candidates = Object.values(groups).filter((g) =>
      g.gameId === gameId &&
      g.joinMode === 'open' &&
      !g.memberIds.includes(user.id) &&
      (!activity || g.activity.toLowerCase() === activity.toLowerCase()) &&
      (!g.startAt || g.startAt - now < 30 * MINUTE) &&
      (!platform || !g.platforms.length || g.platforms.includes(platform)) &&
      !joinProblem(g, user));
    candidates.sort((a, b) => score(b) - score(a));

    if (candidates.length) {
      join(candidates[0], user);
      return { group: candidates[0], matched: true };
    }
    const game = GAME_MAP[gameId];
    const preset = game.activities.find((a) => a.name.toLowerCase() === activity.toLowerCase()) || game.activities[0];
    const group = create(user, {
      gameId,
      activity: activity || preset.name,
      size: preset.size,
      joinMode: 'open',
      autoLaunch: true,
      platforms: platform ? [platform] : user.platforms,
      region: user.region || 'any',
      language: user.languages?.[0] || 'any',
      mic: user.mic,
      description: 'Made with Quick Match. Jump in!',
    });
    return { group, matched: false };
  }

  // ---- Housekeeping --------------------------------------------------------------

  // The whole database is saved every few seconds, so guests who are long gone are deleted. A guest
  // can only get back in with their session, which runs out within 30 days of their last visit.
  // Discord-linked players can always sign in again, banned players stay so the ban sticks, and
  // anyone in an open group (member, join request or invite) is kept. Group chats, reports and the
  // admin log keep what they left behind and show "Unknown player" for them.
  function forgetIdleGuests(now) {
    const busy = new Set();
    for (const g of Object.values(groups)) if (!g.closedAt) for (const id of audienceOf(g)) busy.add(id);
    const gone = new Set();
    for (const user of Object.values(users)) {
      // Sample players from a demo run are left to demo.js, which clears them on a normal start.
      if (user.discord || user.banned || user.demo || busy.has(user.id)) continue;
      if (now - (user.seenAt || user.createdAt) > GUEST_TTL) gone.add(user.id);
    }
    if (!gone.size) return;
    for (const id of gone) delete users[id];
    for (const user of Object.values(users)) {
      if (user.recent?.some((entry) => gone.has(entry.id))) user.recent = user.recent.filter((entry) => !gone.has(entry.id));
      if (user.blocked?.some((id) => gone.has(id))) user.blocked = user.blocked.filter((id) => !gone.has(id));
    }
    for (const [key, session] of Object.entries(store.data.sessions)) if (gone.has(session.userId)) delete store.data.sessions[key];
    store.save();
    console.log(`[guests] Deleted ${gone.size} guest${gone.size === 1 ? '' : 's'} nobody had seen for ${GUEST_TTL / DAY} days.`);
  }

  function sweep() {
    const now = Date.now();
    for (const g of Object.values(groups)) {
      if (g.closedAt) {
        if (now - g.closedAt > 3 * DAY) delete groups[g.id];
        continue;
      }
      const expiresAt = g.launchedAt
        ? g.launchedAt + config.sessionHours * HOUR
        : g.startAt
          ? g.startAt + 2 * HOUR
          : g.createdAt + 3 * HOUR;
      if (now >= expiresAt) {
        close(g, 'expired');
        continue;
      }
      const check = g.readyCheck;
      if (check && !check.doneAt && now >= check.expiresAt) {
        check.doneAt = now;
        const waiting = g.memberIds.filter((id) => check.responses[id] !== true).map((id) => users[id]?.gamertag).filter(Boolean);
        system(g, waiting.length ? `Ready check ended. Not ready: ${waiting.join(', ')}.` : 'Everyone is ready.');
        publish(g);
      }
      if (g.boostedUntil && now >= g.boostedUntil) {
        g.boostedUntil = null;
        publish(g);
      }
      const expired = pruneInvites(g);
      if (expired.length) publish(g, { dropped: expired });
    }
    forgetIdleGuests(now);
    for (const [key, session] of Object.entries(store.data.sessions)) if (session.expiresAt < now) delete store.data.sessions[key];
    party.sweep(Object.values(groups));
  }
  const sweeper = setInterval(sweep, 15_000);
  sweeper.unref();

  // Leftover Discord channels: checked shortly after startup, then hourly.
  const cleanupDiscord = () => party.cleanup(Object.values(groups));
  const firstCleanup = setTimeout(cleanupDiscord, 20_000);
  firstCleanup.unref();
  const cleaner = setInterval(cleanupDiscord, HOUR);
  cleaner.unref();

  return {
    hooks,
    connect,
    publicGroup,
    detailFor,
    create,
    update,
    join,
    accept,
    decline,
    invite,
    cancelInvite,
    declineInvite,
    leave,
    kick,
    launchByHost,
    end,
    startReadyCheck,
    respondReady,
    postChat,
    shareContact,
    askContacts,
    commend,
    report,
    ban,
    unban,
    forceClose,
    refreshUser,
    profile,
    recentFor,
    searchPlayers,
    quickMatch,
    recommendFor,
    retryDiscord: (g, user) => {
      if (!g.memberIds.includes(user.id)) throw new HttpError(403, 'Join the group first.');
      // Each retry calls Discord, and too many calls slow the bot down for every party.
      rateLimit(`discord-retry:${user.id}`, 5, MINUTE, 'Give Discord a minute before trying again.');
      return party.retry(g, user);
    },
    boost,
    checkSupporter,
    cleanupDiscord,
    sweep,
    stop: () => {
      clearInterval(sweeper);
      clearTimeout(firstCleanup);
      clearInterval(cleaner);
    },
  };
}
