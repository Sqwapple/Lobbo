// Accounts and sessions: guest profiles, Sign in with Discord, and profile settings.
import { config } from './config.js';
import { HttpError, setCookie, redirect } from './lib/http.js';
import { randomId, randomToken, hashToken, createSealer } from './lib/util.js';
import { rateLimit, withinLimit } from './lib/ratelimit.js';
import * as v from './validate.js';
import * as discord from './discord.js';
import { blockedWord } from './automod.js';
import { PLATFORMS, REGIONS, LANGUAGES, INVITE_SETTINGS, keys } from './catalog.js';

const SESSION_COOKIE = 'sid';
const OAUTH_COOKIE = 'oauth';
const SESSION_TTL = 30 * 24 * 3600_000;
const HOUR = 3600_000;

const PLATFORM_KEYS = keys(PLATFORMS);
const REGION_KEYS = keys(REGIONS);
const LANGUAGE_KEYS = keys(LANGUAGES).filter((key) => key !== 'any');
const INVITE_KEYS = keys(INVITE_SETTINGS);

// Only allow redirects back into this site: a plain path like /g/abc?tab=chat. Browsers skip tabs
// and line breaks in addresses and read \ as /, so "/<tab>/evil.example" or "/\evil.example" would
// lead to another site. Paths with spaces, control characters or non-ASCII characters go home instead.
const safeNext = (value) => {
  const next = String(value || '/');
  return /^\/(?!\/)[!-~]{0,199}$/.test(next) && !next.includes('\\') ? next : '/';
};

// A first guess at where a new player plays, from the browser they signed up in.
// Phones and tablets get no guess, since most people browse there and play elsewhere.
function platformsFromAgent(ctx) {
  const agent = ctx.req.headers['user-agent'] || '';
  if (/Xbox/i.test(agent)) return ['series'];
  if (/PlayStation/i.test(agent)) return ['ps'];
  if (/Android|iPhone|iPad|Mobile/i.test(agent)) return [];
  return ['pc'];
}

export function createAuth(store) {
  const db = store.data;
  const sealer = createSealer(config.sessionSecret);
  const cookie = { secure: config.secureCookies };

  function userFromRequest(ctx) {
    const sid = ctx.cookies[SESSION_COOKIE];
    if (!sid) return null;
    const session = db.sessions[hashToken(sid)];
    if (!session || session.expiresAt < Date.now()) return null;
    const user = db.users[session.userId];
    if (!user || user.banned) return null;
    // Sliding expiry, written at most hourly. The player's "last seen" rides along.
    if (Date.now() - session.seenAt > HOUR) {
      session.seenAt = Date.now();
      session.expiresAt = Date.now() + SESSION_TTL;
      user.seenAt = Date.now();
      store.save();
    }
    return user;
  }

  function startSession(ctx, user) {
    user.seenAt = Date.now();
    const sid = randomToken();
    // Only a hash is stored, so a leaked db.json can't be used to hijack sessions.
    db.sessions[hashToken(sid)] = { userId: user.id, createdAt: Date.now(), seenAt: Date.now(), expiresAt: Date.now() + SESSION_TTL };
    setCookie(ctx.res, SESSION_COOKIE, sid, { ...cookie, maxAge: SESSION_TTL / 1000 });
    store.save();
  }

  function endSession(ctx) {
    const sid = ctx.cookies[SESSION_COOKIE];
    if (sid) delete db.sessions[hashToken(sid)];
    setCookie(ctx.res, SESSION_COOKIE, '', { ...cookie, maxAge: 0 });
    store.save();
  }

  function createUser(ctx, fields) {
    const user = {
      id: randomId(12),
      createdAt: Date.now(),
      gamertag: null,
      discord: null,
      discordHandle: '',
      platforms: platformsFromAgent(ctx),
      region: 'any',
      languages: ['en'],
      mic: true,
      adult: false,
      bio: '',
      autoShare: false,
      invites: 'anyone',
      blocked: [],
      commends: {},
      recent: [],
      ...fields,
    };
    db.users[user.id] = user;
    return user;
  }

  const findByDiscordId = (id) => Object.values(db.users).find((user) => user.discord?.id === id) || null;

  function guestLogin(ctx, body) {
    if (!config.allowGuests) throw new HttpError(403, 'Guest play is turned off here. Sign in with Discord.');
    rateLimit(`guest:${ctx.ip}`, 20, 10 * 60_000);
    const gamertag = v.gamertag(body.gamertag);
    if (ctx.user) {
      ctx.user.gamertag = gamertag;
      store.save();
      return ctx.user;
    }
    const user = createUser(ctx, { gamertag });
    startSession(ctx, user);
    return user;
  }

  function beginDiscordLogin(ctx) {
    if (!config.discord.loginEnabled) throw new HttpError(404, 'Discord sign-in isn’t set up on this site.');
    const state = randomToken(18);
    setCookie(ctx.res, OAUTH_COOKIE, `${state}|${safeNext(ctx.query.get('next'))}`, { ...cookie, maxAge: 600 });
    redirect(ctx.res, discord.authorizeUrl(state));
  }

  // Returns the signed-in user, or null if the login failed (the redirect is sent either way).
  async function finishDiscordLogin(ctx) {
    const saved = ctx.cookies[OAUTH_COOKIE] || '';
    const split = saved.indexOf('|');
    const state = split > 0 ? saved.slice(0, split) : '';
    const next = safeNext(split > 0 ? saved.slice(split + 1) : '/');
    setCookie(ctx.res, OAUTH_COOKIE, '', { ...cookie, maxAge: 0 });
    const fail = (reason) => {
      redirect(ctx.res, `${next}${next.includes('?') ? '&' : '?'}auth=${reason}`);
      return null;
    };

    if (ctx.query.get('error')) return fail('cancelled');
    if (!state || ctx.query.get('state') !== state || !ctx.query.get('code')) return fail('expired');
    // Every sign-in asks Discord to swap the code for a token. A flood of failed swaps can get this
    // server's address blocked by Discord for everyone, so one connection only gets so many tries.
    if (!withinLimit(`discord-login:${ctx.ip}`, 20, 10 * 60_000)) return fail('limited');

    try {
      const token = await discord.exchangeCode(ctx.query.get('code'));
      const profile = await discord.fetchOAuthUser(token.access_token);
      let user = findByDiscordId(profile.id);
      if (!user && ctx.user && !ctx.user.discord) user = ctx.user; // a guest linking Discord keeps their profile
      if (!user) user = createUser(ctx, {});
      if (user.banned) return fail('banned');
      user.discord = {
        id: profile.id,
        username: profile.username,
        globalName: profile.global_name || null,
        avatar: discord.avatarUrl(profile),
        linkedAt: user.discord?.linkedAt || Date.now(),
        token: sealer.seal({
          access: token.access_token,
          refresh: token.refresh_token,
          expiresAt: Date.now() + Number(token.expires_in || 0) * 1000,
        }),
      };
      if (!ctx.user || ctx.user.id !== user.id) startSession(ctx, user);
      store.save();
      redirect(ctx.res, next);
      return user;
    } catch (err) {
      console.warn(`[auth] Discord sign-in failed: ${err.message}`);
      return fail(err.busy ? 'busy' : 'failed');
    }
  }

  async function disconnectDiscord(user) {
    if (!user.discord) return;
    const token = sealer.open(user.discord.token);
    if (token?.access) discord.revokeToken(token.access).catch(() => {});
    // Their Discord name becomes their player name, unless auto-mod would turn it away.
    if (!user.gamertag) {
      const name = (user.discord.globalName || user.discord.username).slice(0, 20);
      user.gamertag = blockedWord(name) ? 'Player' : name;
    }
    user.discord = null;
    user.supporter = false; // the perk comes from a Discord role
    store.save();
  }

  // A fresh OAuth access token for adding the player to the party server.
  async function discordAccessToken(user) {
    const saved = user.discord?.token ? sealer.open(user.discord.token) : null;
    const relink = Object.assign(new Error('Discord needs to be reconnected'), { code: 50025 });
    if (!saved) throw relink;
    if (saved.expiresAt - Date.now() > 60_000) return saved.access;
    let fresh;
    try {
      fresh = await discord.refreshAccessToken(saved.refresh);
    } catch {
      throw relink;
    }
    user.discord.token = sealer.seal({
      access: fresh.access_token,
      refresh: fresh.refresh_token,
      expiresAt: Date.now() + Number(fresh.expires_in || 0) * 1000,
    });
    store.save();
    return fresh.access_token;
  }

  function updateProfile(user, body) {
    if ('gamertag' in body) user.gamertag = v.gamertag(body.gamertag);
    if ('discordHandle' in body) user.discordHandle = v.discordHandle(body.discordHandle);
    if ('platforms' in body) user.platforms = v.someOf(body.platforms, PLATFORM_KEYS, 'platforms');
    if ('region' in body) user.region = v.oneOf(body.region, REGION_KEYS, 'region');
    if ('languages' in body) user.languages = v.someOf(body.languages, LANGUAGE_KEYS, 'languages', 3);
    if ('mic' in body) user.mic = v.flag(body.mic);
    if ('adult' in body) user.adult = v.flag(body.adult);
    if ('bio' in body) user.bio = v.text(body.bio, { field: 'Bio', max: 160 });
    if ('autoShare' in body) user.autoShare = v.flag(body.autoShare);
    if ('invites' in body) user.invites = v.oneOf(body.invites, INVITE_KEYS, 'invite setting');
    store.save();
    return user;
  }

  function block(user, targetId) {
    if (targetId === user.id) throw new HttpError(400, 'You can’t block yourself.');
    if (!db.users[targetId]) throw new HttpError(404, 'Player not found.');
    if (!user.blocked.includes(targetId)) user.blocked.push(targetId);
    store.save();
  }

  function unblock(user, targetId) {
    user.blocked = user.blocked.filter((id) => id !== targetId);
    store.save();
  }

  const repOf = (user) => Object.values(user.commends || {}).reduce((sum, n) => sum + n, 0);
  // Admins: the Discord app's owner, plus anyone listed in ADMIN_DISCORD_IDS.
  const isAdmin = (user) =>
    Boolean(user?.discord && (config.adminDiscordIds.includes(user.discord.id) || config.discord.ownerIds.includes(user.discord.id)));

  // What anyone can see about a player.
  function publicUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      gamertag: user.gamertag || user.discord?.globalName || user.discord?.username || 'New player',
      avatar: user.discord?.avatar || null,
      verified: Boolean(user.discord),
      supporter: Boolean(user.supporter),
      rep: repOf(user),
    };
  }

  function profileOf(user) {
    return {
      ...publicUser(user),
      bio: user.bio,
      platforms: user.platforms,
      region: user.region,
      languages: user.languages,
      mic: user.mic,
      commends: user.commends,
      createdAt: user.createdAt,
    };
  }

  // What the signed-in player sees about themselves.
  function me(user) {
    return {
      ...profileOf(user),
      discord: user.discord ? { username: user.discord.username, globalName: user.discord.globalName } : null,
      discordHandle: user.discordHandle || '',
      adult: user.adult,
      autoShare: user.autoShare,
      invites: user.invites || 'anyone',
      blocked: user.blocked,
      blockedUsers: user.blocked.map((id) => publicUser(db.users[id])).filter(Boolean),
      needsProfile: !user.gamertag,
      admin: isAdmin(user),
      boostReadyAt: user.lastBoostAt ? user.lastBoostAt + 24 * HOUR : 0,
    };
  }

  return {
    userFromRequest,
    endSession,
    guestLogin,
    beginDiscordLogin,
    finishDiscordLogin,
    disconnectDiscord,
    discordAccessToken,
    updateProfile,
    block,
    unblock,
    publicUser,
    profileOf,
    me,
    isAdmin,
  };
}
