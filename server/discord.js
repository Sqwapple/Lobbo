// Discord REST client: OAuth login plus the bot calls that build party channels.
//
// Why not a group DM? Discord only lets apps create group DMs through a legacy
// GameBridge endpoint that is capped at 10 active group DMs for the whole app.
// Instead the bot adds players to a hub server (OAuth `guilds.join`) and opens a
// private channel that only the party can see, then deletes it when they're done.
import { config } from './config.js';
import { sleep } from './lib/util.js';

const settings = config.discord;

const bit = (n) => 1n << BigInt(n);
const P = {
  CREATE_INSTANT_INVITE: bit(0),
  MANAGE_CHANNELS: bit(4),
  ADD_REACTIONS: bit(6),
  STREAM: bit(9),
  VIEW_CHANNEL: bit(10),
  SEND_MESSAGES: bit(11),
  EMBED_LINKS: bit(14),
  ATTACH_FILES: bit(15),
  READ_MESSAGE_HISTORY: bit(16),
  USE_EXTERNAL_EMOJIS: bit(18),
  CONNECT: bit(20),
  SPEAK: bit(21),
  USE_VAD: bit(25),
  MANAGE_ROLES: bit(28),
};
const combine = (...bits) => bits.reduce((all, b) => all | b, 0n);

const TEXT = combine(P.VIEW_CHANNEL, P.SEND_MESSAGES, P.READ_MESSAGE_HISTORY, P.EMBED_LINKS, P.ATTACH_FILES, P.ADD_REACTIONS, P.USE_EXTERNAL_EMOJIS);
const VOICE = combine(P.CONNECT, P.SPEAK, P.USE_VAD, P.STREAM);
const isVoice = settings.channelType === 'voice';

export const MEMBER_PERMISSIONS = isVoice ? TEXT | VOICE : TEXT;
const BOT_CHANNEL_PERMISSIONS = MEMBER_PERMISSIONS | P.MANAGE_CHANNELS;
// Manage Roles is needed to edit a channel's member overwrites when players join or leave later.
export const BOT_INVITE_PERMISSIONS = combine(TEXT, VOICE, P.CREATE_INSTANT_INVITE, P.MANAGE_CHANNELS, P.MANAGE_ROLES);

const CATEGORY_LIMIT = 50; // Discord's maximum channels per category

export class DiscordError extends Error {
  constructor(status, body) {
    super(body?.message || body?.error_description || `Discord API error ${status}`);
    this.status = status;
    this.code = body?.code;
    this.error = body?.error; // OAuth errors, e.g. "invalid_client"
    // Discord is turning this server away for now, rather than saying no to the request itself.
    this.busy = status === 429;
  }
}

// What a 429 that won't clear up in a few seconds means. Free hosting shares its IP address with
// other apps, and Discord blocks the whole address for a while when one of them floods it.
const BUSY = 'Discord is turning this server away for now (too many requests from its IP address). It usually clears up within an hour.';

// "/channels/1234…/permissions/5678…" becomes "/channels/:id/permissions/:id", so logs say which
// kind of call it was without anyone's Discord ID.
const routeName = (route) => route.replace(/\d{15,}/g, ':id');

async function request(method, route, { body, form, auth = 'bot', token, reason } = {}) {
  const headers = { 'User-Agent': `DiscordBot (${config.publicUrl}, 0.1.0)` };
  if (auth === 'bot') headers.Authorization = `Bot ${settings.botToken}`;
  if (auth === 'bearer') headers.Authorization = `Bearer ${token}`;
  if (reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(reason);

  let payload;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form).toString();
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${settings.apiBase}${route}`, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 429) {
      // A normal, short rate limit comes as JSON with retry_after: wait it out and try again.
      // Anything else (Cloudflare blocking the address, or a long global limit) gives up straight
      // away, so players hear "Discord is busy" instead of waiting on retries that can't work.
      const info = await res.json().catch(() => null);
      const wait = Number(info?.retry_after);
      if (attempt < 3 && wait >= 0 && wait <= 10) {
        // A warning, so it shows in the admin panel. Discord counts these towards the limit that
        // gets a server blocked, so lots of them are an early sign of trouble.
        const limit = res.headers.get('x-ratelimit-limit');
        console.warn(`[discord] Rate limited on ${method} ${routeName(route)}${limit ? ` (limit ${limit})` : ''}: waiting ${Math.round(wait * 1000)}ms, then trying again.`);
        await sleep(wait * 1000 + 100);
        continue;
      }
      throw new DiscordError(429, { message: BUSY });
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { message: text.slice(0, 200) };
      }
    }
    if (!res.ok) throw new DiscordError(res.status, data);
    return data;
  }
}

const ignoreMissing = (err) => {
  if (err.status === 404) return null;
  throw err;
};

// ---- OAuth (Sign in with Discord) ----------------------------------------

export const oauthScopes = () => (settings.botEnabled ? ['identify', 'guilds.join'] : ['identify']);

export function authorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: settings.clientId,
    response_type: 'code',
    redirect_uri: settings.redirectUri,
    scope: oauthScopes().join(' '),
    state,
    prompt: 'none', // skip the consent screen for people who already approved
  });
  return `${settings.authorizeUrl}?${params}`;
}

const tokenRequest = (fields) =>
  request('POST', '/oauth2/token', {
    auth: 'none',
    form: { ...fields, client_id: settings.clientId, client_secret: settings.clientSecret },
  });

export const exchangeCode = (code) =>
  tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: settings.redirectUri });

export const refreshAccessToken = (refreshToken) =>
  tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });

export const revokeToken = (token) =>
  request('POST', '/oauth2/token/revoke', {
    auth: 'none',
    form: { token, token_type_hint: 'access_token', client_id: settings.clientId, client_secret: settings.clientSecret },
  });

export const fetchOAuthUser = (accessToken) => request('GET', '/users/@me', { auth: 'bearer', token: accessToken });

export function avatarUrl(user) {
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=128`;
  }
  let index = 0;
  try {
    index = user.discriminator && user.discriminator !== '0'
      ? Number(user.discriminator) % 5
      : Number((BigInt(user.id) >> 22n) % 6n);
  } catch {
    // keep the first default avatar
  }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

// ---- Bot ----------------------------------------------------------------

export function botInviteUrl() {
  const params = new URLSearchParams({
    client_id: settings.clientId,
    scope: 'bot',
    permissions: BOT_INVITE_PERMISSIONS.toString(),
  });
  if (settings.guildId) {
    params.set('guild_id', settings.guildId);
    params.set('disable_guild_select', 'true');
  }
  return `https://discord.com/oauth2/authorize?${params}`;
}

let botUser = null;
export async function getBotUser() {
  botUser ??= request('GET', '/users/@me').catch((err) => {
    botUser = null;
    throw err;
  });
  return botUser;
}

// Whoever owns the Discord app (or, for a team, its owner and admins) runs this site.
export async function getAppOwnerIds() {
  const app = await request('GET', '/oauth2/applications/@me');
  if (app.team) {
    const admins = (app.team.members || []).filter((member) => member.role === 'admin').map((member) => member.user?.id);
    return [app.team.owner_user_id, ...admins].filter(Boolean);
  }
  return app.owner?.id ? [app.owner.id] : [];
}

// Discord's own names for the permissions the bot needs, as shown in server settings.
const REQUIRED = [
  ['Create Invite', P.CREATE_INSTANT_INVITE],
  ['Manage Channels', P.MANAGE_CHANNELS],
  ['Manage Roles', P.MANAGE_ROLES],
  ['View Channels', P.VIEW_CHANNEL],
  ['Send Messages', P.SEND_MESSAGES],
  ['Embed Links', P.EMBED_LINKS],
  ['Attach Files', P.ATTACH_FILES],
  ['Add Reactions', P.ADD_REACTIONS],
  ['Use External Emoji', P.USE_EXTERNAL_EMOJIS],
  ['Read Message History', P.READ_MESSAGE_HISTORY],
  ['Connect', P.CONNECT],
  ['Speak', P.SPEAK],
  ['Use Voice Activity', P.USE_VAD],
  ['Video', P.STREAM],
].filter(([, flag]) => isVoice || !(VOICE & flag));
const ADMINISTRATOR = bit(3);

// Run at startup: checks every Discord setting the party flow needs and says how to fix each problem.
export async function checkBotSetup() {
  const problems = [];
  let bot;
  try {
    const app = await request('GET', '/oauth2/applications/@me');
    if (app.id !== settings.clientId) {
      problems.push(`DISCORD_BOT_TOKEN belongs to a different app ("${app.name}", ID ${app.id}) than DISCORD_CLIENT_ID. Copy both from the same app.`);
    }
    bot = await getBotUser();
  } catch (err) {
    return {
      ok: false,
      problems: [err.status === 401 ? 'Discord rejected DISCORD_BOT_TOKEN. Click Reset Token on the Bot page and paste the new one.' : `Couldn't reach Discord: ${err.message}`],
    };
  }

  try {
    await tokenRequest({ grant_type: 'client_credentials', scope: 'identify' });
  } catch (err) {
    if (err.error === 'invalid_client' || err.status === 401) {
      problems.push('Discord rejected DISCORD_CLIENT_SECRET. Click Reset Secret on the OAuth2 page and paste the new one.');
    }
  }

  let guild;
  try {
    guild = await request('GET', `/guilds/${settings.guildId}`);
  } catch (err) {
    problems.push(err.status === 403 || err.status === 404
      ? `The bot isn't in the server with ID ${settings.guildId} yet. Invite it with the link below, and double-check DISCORD_GUILD_ID.`
      : `Couldn't load the party server: ${err.message}`);
    return { ok: false, bot, problems };
  }

  if (settings.supporterRoleId && !(guild.roles || []).some((role) => role.id === settings.supporterRoleId)) {
    problems.push(`DISCORD_SUPPORTER_ROLE_ID doesn't match any role in "${guild.name}". In Server Settings → Roles, right-click the supporter role and choose Copy Role ID.`);
  }

  try {
    const member = await request('GET', `/guilds/${settings.guildId}/members/${bot.id}`);
    let granted = 0n;
    for (const role of guild.roles || []) {
      if (role.id === guild.id || member.roles.includes(role.id)) granted |= BigInt(role.permissions);
    }
    const missing = granted & ADMINISTRATOR ? [] : REQUIRED.filter(([, flag]) => !(granted & flag)).map(([name]) => name);
    if (missing.length) {
      problems.push(`The bot's role in "${guild.name}" is missing: ${missing.join(', ')}. Re-invite it with the link below, or turn those on for its role.`);
    }
  } catch (err) {
    problems.push(`Couldn't check the bot's permissions: ${err.message}`);
  }

  return { ok: problems.length === 0, bot, guild, problems };
}

export const channelUrl = (channelId) => `https://discord.com/channels/${settings.guildId}/${channelId}`;

// Discord channel creation isn't atomic with our category bookkeeping, so do it one at a time.
let queue = Promise.resolve();
function serialize(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

async function pickCategory() {
  const channels = await request('GET', `/guilds/${settings.guildId}/channels`);
  const children = new Map();
  for (const channel of channels) {
    if (channel.parent_id) children.set(channel.parent_id, (children.get(channel.parent_id) || 0) + 1);
  }
  const prefix = `${config.appName} Parties`;
  const categories = channels
    .filter((c) => c.type === 4 && (c.id === settings.categoryId || c.name.startsWith(prefix)))
    .sort((a, b) => Number(b.id === settings.categoryId) - Number(a.id === settings.categoryId) || a.position - b.position);
  const free = categories.find((c) => (children.get(c.id) || 0) < CATEGORY_LIMIT);
  if (free) return free.id;

  const bot = await getBotUser();
  const created = await request('POST', `/guilds/${settings.guildId}/channels`, {
    body: {
      name: categories.length ? `${prefix} ${categories.length + 1}` : prefix,
      type: 4,
      permission_overwrites: [
        { id: settings.guildId, type: 0, deny: P.VIEW_CHANNEL.toString() },
        { id: bot.id, type: 1, allow: BOT_CHANNEL_PERMISSIONS.toString() },
      ],
    },
    reason: 'Category for LFG party channels',
  });
  return created.id;
}

// A private channel: hidden from @everyone, visible to the bot and the listed members.
export function createPartyChannel({ name, topic, memberIds, reason }) {
  return serialize(async () => {
    const bot = await getBotUser();
    const parentId = await pickCategory();
    const body = {
      name,
      type: isVoice ? 2 : 0,
      parent_id: parentId,
      permission_overwrites: [
        { id: settings.guildId, type: 0, deny: P.VIEW_CHANNEL.toString() },
        { id: bot.id, type: 1, allow: BOT_CHANNEL_PERMISSIONS.toString() },
        ...memberIds.map((id) => ({ id, type: 1, allow: MEMBER_PERMISSIONS.toString() })),
      ],
    };
    if (!isVoice) body.topic = topic;
    return request('POST', `/guilds/${settings.guildId}/channels`, { body, reason });
  });
}

// 201 when the player is added, 204 when they were already in the server.
export const addGuildMember = (discordUserId, accessToken) =>
  request('PUT', `/guilds/${settings.guildId}/members/${discordUserId}`, { body: { access_token: accessToken } });

export const grantAccess = (channelId, discordUserId) =>
  request('PUT', `/channels/${channelId}/permissions/${discordUserId}`, {
    body: { type: 1, allow: MEMBER_PERMISSIONS.toString(), deny: '0' },
    reason: 'Joined LFG party',
  });

export const revokeAccess = (channelId, discordUserId) =>
  request('DELETE', `/channels/${channelId}/permissions/${discordUserId}`, { reason: 'Left LFG party' }).catch(ignoreMissing);

export const deleteChannel = (channelId) =>
  request('DELETE', `/channels/${channelId}`, { reason: 'LFG party ended' }).catch(ignoreMissing);

export const sendMessage = (channelId, message) =>
  request('POST', `/channels/${channelId}/messages`, { body: message });

// The player's membership in the party server (with their role IDs), or null if they're not in it.
export const getGuildMember = (discordUserId) =>
  request('GET', `/guilds/${settings.guildId}/members/${discordUserId}`).catch(ignoreMissing);

// Discord IDs encode when they were created.
const DISCORD_EPOCH = 1420070400000n;
const createdAt = (id) => Number((BigInt(id) >> 22n) + DISCORD_EPOCH);

// Deletes party channels that nothing is tracking any more, e.g. after a restart lost
// Lobbo's data. Only channels older than maxAgeMs go, so parties that are still running
// (even on another copy of Lobbo) are left alone. Only Lobbo's own categories are touched.
export async function deleteStaleChannels(activeIds, maxAgeMs) {
  const channels = await request('GET', `/guilds/${settings.guildId}/channels`);
  const prefix = `${config.appName} Parties`;
  const categories = new Set(channels.filter((c) => c.type === 4 && c.name.startsWith(prefix)).map((c) => c.id));
  const stale = channels.filter((c) =>
    c.type !== 4 && categories.has(c.parent_id) && !activeIds.has(c.id) && Date.now() - createdAt(c.id) > maxAgeMs);
  for (const channel of stale) await deleteChannel(channel.id);
  return stale.length;
}

// Turns Discord error codes into something a player can act on.
export function describeError(err) {
  if (err?.busy) return 'Discord is busy right now. Press Retry in a few minutes.';
  switch (err?.code) {
    case 30001:
      return 'You’re in the maximum number of Discord servers. Leave one, then press Retry.';
    case 40007:
      return 'You’re banned from the party server.';
    case 50025:
      return 'Your Discord login expired. Reconnect Discord, then press Retry.';
    case 50013:
    case 50001:
    case 10004:
      return 'The party server isn’t set up correctly. Let the site admin know.';
    case 30013:
      return 'The party server is out of channels right now. Try again in a few minutes.';
    default:
      break;
  }
  if (err?.status === 401) return 'Discord rejected the login. Reconnect Discord, then press Retry.';
  if (err?.name === 'TimeoutError') return 'Discord didn’t respond in time. Press Retry.';
  return 'Discord had a problem. Press Retry.';
}
