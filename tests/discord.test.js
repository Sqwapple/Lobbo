import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, waitFor, signInWithDiscord as discordSignIn } from './helpers.js';
import {
  startMockDiscord, snowflake, USERS, GUILD_ID, BOT_ID, BOT_TOKEN, CLIENT_ID, CLIENT_SECRET, BOT_PERMISSIONS, SUPPORTER_ROLE_ID,
} from './mock-discord.js';

const VIEW_CHANNEL = 1n << 10n;
const CONNECT = 1n << 20n;

let discord;
let app;

before(async () => {
  discord = await startMockDiscord();
  app = await startApp({
    DISCORD_CLIENT_ID: CLIENT_ID,
    DISCORD_CLIENT_SECRET: CLIENT_SECRET,
    DISCORD_BOT_TOKEN: BOT_TOKEN,
    DISCORD_GUILD_ID: GUILD_ID,
    DISCORD_API_BASE: `${discord.url}/api/v10`,
    DISCORD_AUTHORIZE_URL: `${discord.url}/oauth2/authorize`,
    DISCORD_SUPPORTER_ROLE_ID: SUPPORTER_ROLE_ID,
  });
});

after(async () => {
  await app?.stop();
  await discord?.close();
});

const signInWithDiscord = (name, gamertag) => discordSignIn(app, discord.url, name, gamertag);

const fetchGroup = (client, id) => client.ok('GET', `/api/groups/${id}`);

test('the startup check passes a correct setup and explains the usual mistakes', async () => {
  const { checkBotSetup } = await import('../server/discord.js');
  const good = await checkBotSetup();
  assert.deepEqual(good.problems, []);
  assert.equal(good.guild.name, 'Lobbo Hub');

  const MANAGE_CHANNELS = 1n << 4n;
  const MANAGE_ROLES = 1n << 28n;
  discord.state.botPermissions = String(BigInt(BOT_PERMISSIONS) & ~MANAGE_CHANNELS & ~MANAGE_ROLES);
  discord.state.appId = '555'; // the bot token is from another app
  try {
    const text = (await checkBotSetup()).problems.join('\n');
    assert.match(text, /belongs to a different app/);
    assert.match(text, /missing: Manage Channels, Manage Roles\./);
  } finally {
    discord.state.botPermissions = BOT_PERMISSIONS;
    discord.state.appId = CLIENT_ID;
  }

  discord.state.clientSecret = 'reset-since'; // the secret was reset after it was copied
  try {
    assert.match((await checkBotSetup()).problems.join('\n'), /rejected DISCORD_CLIENT_SECRET/);
  } finally {
    discord.state.clientSecret = CLIENT_SECRET;
  }

  const { config } = await import('../server/config.js');
  config.discord.supporterRoleId = '42'; // copied the wrong ID
  try {
    assert.match((await checkBotSetup()).problems.join('\n'), /DISCORD_SUPPORTER_ROLE_ID doesn't match any role/);
  } finally {
    config.discord.supporterRoleId = SUPPORTER_ROLE_ID;
  }
});

test('sign-in rejects a forged OAuth state', async () => {
  const client = app.client();
  await client.get('/auth/discord');
  const res = await client.get('/auth/discord/callback?code=alice&state=forged');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/?auth=expired');
  assert.equal(client.cookies.has('sid'), false);
});

test('after sign-in, players only ever land back on this site', async () => {
  const landing = async (next) => {
    const client = app.client();
    await client.get(`/auth/discord?next=${encodeURIComponent(next)}`);
    return (await client.get('/auth/discord/callback?code=alice&state=forged')).headers.get('location');
  };
  // Browsers drop tabs and line breaks from addresses and read \ as /, so each of these would leave the site.
  for (const next of ['/\t/evil.example', '/\n/evil.example', '/\\evil.example', '/\\/evil.example', '//evil.example', 'https://evil.example', '/ /evil.example']) {
    assert.equal(await landing(next), '/?auth=expired', JSON.stringify(next));
  }
  assert.equal(await landing('/g/abc123?tab=chat'), '/g/abc123?tab=chat&auth=expired');
});

test('one connection only gets so many sign-in tries, so it can’t get the server blocked by Discord', async () => {
  const { config } = await import('../server/config.js');
  const tokenCalls = () => discord.calls.filter((call) => call.route === '/oauth2/token').length;
  const attempt = async () => {
    const client = app.client();
    const start = new URL((await client.get('/auth/discord')).headers.get('location'));
    return (await client.get(`/auth/discord/callback?code=nobody&state=${start.searchParams.get('state')}`)).headers.get('location');
  };
  const before = tokenCalls();
  config.rateLimits = true;
  try {
    for (let i = 0; i < 20; i++) assert.equal(await attempt(), '/?auth=failed');
    assert.equal(await attempt(), '/?auth=limited');
  } finally {
    config.rateLimits = false;
  }
  assert.equal(tokenCalls() - before, 20, 'the 21st try never reached Discord');
});

test('a full group gets a private Discord channel with the whole squad in it', async () => {
  const alice = await signInWithDiscord('alice', 'AliceGT');
  const bob = await signInWithDiscord('bob', 'BobGT');
  assert.equal(alice.firstSignIn, true, 'new Discord players are asked for a gamertag');
  const group = await alice.ok('POST', '/api/groups', { gameId: 'halo-infinite', activity: 'Ranked Arena', size: 2 });
  await bob.ok('POST', `/api/groups/${group.id}/join`);

  const ready = await waitFor(async () => {
    const g = await fetchGroup(alice, group.id);
    return g.discord.status === 'ready' && g;
  });
  assert.match(ready.discord.url, new RegExp(`^https://discord\\.com/channels/${GUILD_ID}/\\d+$`));
  assert.equal(ready.discord.members[alice.me.id].state, 'ok');
  assert.equal(ready.discord.members[bob.me.id].state, 'ok');

  // Each player was added to the hub server with their own OAuth token.
  const joins = discord.calls.filter((c) => c.method === 'PUT' && c.route.startsWith(`/guilds/${GUILD_ID}/members/`));
  assert.deepEqual(joins.map((c) => c.body.access_token).sort(), ['access-alice', 'access-bob.gg']);

  // The channel is hidden from @everyone and open to the squad (voice included).
  const created = discord.calls.find((c) => c.method === 'POST' && c.route === `/guilds/${GUILD_ID}/channels` && c.body.type === 2);
  const category = discord.calls.find((c) => c.method === 'POST' && c.route === `/guilds/${GUILD_ID}/channels` && c.body.type === 4);
  assert.ok(category, 'a party category is created on first use');
  const overwrites = Object.fromEntries(created.body.permission_overwrites.map((o) => [o.id, o]));
  assert.equal(BigInt(overwrites[GUILD_ID].deny) & VIEW_CHANNEL, VIEW_CHANNEL);
  assert.equal(BigInt(overwrites[BOT_ID].allow) & VIEW_CHANNEL, VIEW_CHANNEL);
  for (const user of [USERS.alice, USERS.bob]) {
    assert.equal(BigInt(overwrites[user.id].allow) & (VIEW_CHANNEL | CONNECT), VIEW_CHANNEL | CONNECT);
  }

  // The bot pings exactly the squad.
  const welcome = discord.calls.find((c) => c.method === 'POST' && c.route.endsWith('/messages'));
  assert.deepEqual([...welcome.body.allowed_mentions.users].sort(), [USERS.alice.id, USERS.bob.id].sort());
  assert.match(welcome.body.content, new RegExp(`<@${USERS.alice.id}>`));
  assert.match(welcome.body.embeds[0].fields[1].value, /AliceGT/);

  // Ending the session deletes the channel.
  const channelId = ready.discord.url.split('/').pop();
  await alice.ok('POST', `/api/groups/${group.id}/end`);
  await waitFor(() => !discord.state.channels.has(channelId));
  assert.equal((await fetchGroup(alice, group.id)).discord.status, 'deleted');
});

test('late joiners get access, leavers lose it, and failed adds can be retried', async () => {
  const cara = await signInWithDiscord('cara', 'CaraGT');
  const dave = await signInWithDiscord('dave', 'DaveGT');
  const guest = await app.client().guest('GuestGT');
  const group = await cara.ok('POST', '/api/groups', { gameId: 'destiny-2', activity: 'Raid', size: 6 });
  await guest.ok('POST', `/api/groups/${group.id}/join`);
  await cara.ok('POST', `/api/groups/${group.id}/launch`);

  const launched = await waitFor(async () => {
    const g = await fetchGroup(cara, group.id);
    return g.discord.status === 'ready' && g;
  });
  assert.equal(launched.discord.members[guest.me.id].state, 'unlinked', 'guests fall back to sharing contacts');
  const channelId = launched.discord.url.split('/').pop();
  const hasAccess = (user) => discord.state.channels.get(channelId).permission_overwrites.some((o) => o.id === user.id);

  // Dave is at Discord's server limit, so adding him fails with a useful message.
  discord.state.failJoin.set(USERS.dave.id, { status: 400, body: { message: 'Maximum number of guilds reached (100)', code: 30001 } });
  await dave.ok('POST', `/api/groups/${group.id}/join`);
  const failed = await waitFor(async () => {
    const g = await fetchGroup(dave, group.id);
    return g.discord.members[dave.me.id]?.state === 'failed' && g;
  });
  assert.match(failed.discord.members[dave.me.id].error, /maximum number of Discord servers/);
  assert.equal(hasAccess(USERS.dave), false);

  // He leaves a server and presses Retry.
  discord.state.failJoin.delete(USERS.dave.id);
  const retried = await dave.ok('POST', `/api/groups/${group.id}/discord/retry`);
  assert.equal(retried.discord.members[dave.me.id].state, 'ok');
  assert.equal(hasAccess(USERS.dave), true);

  await dave.ok('POST', `/api/groups/${group.id}/leave`);
  await waitFor(() => !hasAccess(USERS.dave));
  assert.equal(hasAccess(USERS.cara), true);
});

test('supporters get their perks from a Discord role', async () => {
  discord.state.memberRoles.set(USERS.erin.id, [SUPPORTER_ROLE_ID]);
  const erin = await signInWithDiscord('erin', 'ErinGT');
  await waitFor(async () => (await erin.get('/api/bootstrap')).data.me.supporter);
  assert.equal((await erin.ok('GET', `/api/users/${erin.me.id}`)).user.supporter, true, 'the badge is public');

  // Boost: once a day, and it shows on the public board.
  const group = await erin.ok('POST', '/api/groups', { gameId: 'fortnite', activity: 'Squads', size: 4 });
  const boosted = await erin.ok('POST', `/api/groups/${group.id}/boost`);
  assert.ok(boosted.boostedUntil > Date.now());
  assert.ok((await app.client().get(`/api/groups/${group.id}`)).data.boostedUntil);
  assert.equal((await erin.post(`/api/groups/${group.id}/boost`)).status, 429);

  // Supporters can host 5 groups instead of 3.
  for (let i = 2; i <= 5; i++) await erin.ok('POST', '/api/groups', { gameId: 'fortnite', activity: `Squads ${i}`, size: 4 });
  const sixth = await erin.post('/api/groups', { gameId: 'fortnite', activity: 'Squads 6', size: 4 });
  assert.equal(sixth.status, 409);
  assert.match(sixth.data.error, /up to 5/);

  // Everyone else can't boost.
  const bob = await signInWithDiscord('bob', 'BobGT');
  const bobGroup = await bob.ok('POST', '/api/groups', { gameId: 'fortnite', activity: 'Duos', size: 2 });
  assert.equal((await bob.post(`/api/groups/${bobGroup.id}/boost`)).status, 403);

  // Cancelling removes the role, and the perks go with it.
  discord.state.memberRoles.delete(USERS.erin.id);
  const { me } = await erin.ok('POST', '/api/me/supporter');
  assert.equal(me.supporter, false);
});

test('leftover party channels get cleaned up, live ones are kept', async () => {
  const category = [...discord.state.channels.values()].find((c) => c.type === 4 && c.name.startsWith('Lobbo Parties'));
  assert.ok(category, 'earlier tests made the party category');
  const twoDaysAgo = Date.now() - 2 * 86_400_000;
  const leftover = snowflake(twoDaysAgo, 1);
  const notOurs = snowflake(twoDaysAgo, 2);
  discord.state.channels.set(leftover, { id: leftover, type: 2, name: 'old party', parent_id: category.id, permission_overwrites: [] });
  discord.state.channels.set(notOurs, { id: notOurs, type: 0, name: 'general', parent_id: null, permission_overwrites: [] });
  const live = [...discord.state.channels.values()].filter((c) => c.type === 2 && c.parent_id === category.id && c.id !== leftover);

  assert.equal(await app.groups.cleanupDiscord(), 1);
  assert.equal(discord.state.channels.has(leftover), false);
  assert.equal(discord.state.channels.has(notOurs), true, 'channels outside Lobbo’s categories are never touched');
  for (const channel of live) assert.equal(discord.state.channels.has(channel.id), true, 'running parties keep their channels');
});

test('if Discord refuses to make the channel, the squad can retry', async () => {
  const alice = await signInWithDiscord('alice', 'AliceAgain');
  const bob = await signInWithDiscord('bob', 'BobAgain');
  const group = await alice.ok('POST', '/api/groups', { gameId: 'apex-legends', activity: 'Trios', size: 3 });
  await bob.ok('POST', `/api/groups/${group.id}/join`);

  discord.state.failChannels = { status: 403, body: { message: 'Missing Permissions', code: 50013 } };
  await alice.ok('POST', `/api/groups/${group.id}/launch`);
  const broken = await waitFor(async () => {
    const g = await fetchGroup(alice, group.id);
    return g.discord.status === 'error' && g;
  });
  assert.match(broken.discord.error, /isn’t set up correctly/);
  assert.match(broken.chat.at(-1).text, /Share your Discord in this chat/);

  discord.state.failChannels = null;
  await bob.ok('POST', `/api/groups/${group.id}/discord/retry`);
  const fixed = await fetchGroup(alice, group.id);
  assert.equal(fixed.discord.status, 'ready');
});

test('when Discord turns the server away, sign-in and party channels say Discord is busy straight away', async () => {
  const alice = await signInWithDiscord('alice', 'BusyAlice');
  const bob = await signInWithDiscord('bob', 'BusyBob');
  const group = await alice.ok('POST', '/api/groups', { gameId: 'deadlock', activity: 'Duo queue', size: 2, autoLaunch: false });
  await bob.ok('POST', `/api/groups/${group.id}/join`);
  const tokenCalls = () => discord.calls.filter((call) => call.route === '/oauth2/token').length;

  discord.state.blocked = true;
  try {
    const client = app.client();
    const start = new URL((await client.get('/auth/discord?next=/create')).headers.get('location'));
    const before = tokenCalls();
    const startedAt = Date.now();
    const finish = await client.get(`/auth/discord/callback?code=cara&state=${start.searchParams.get('state')}`);
    assert.equal(finish.headers.get('location'), '/create?auth=busy');
    assert.equal(tokenCalls() - before, 1, 'no retries that can’t work');
    assert.ok(Date.now() - startedAt < 2000, 'answers quickly');

    await alice.ok('POST', `/api/groups/${group.id}/launch`);
    const busy = await waitFor(async () => {
      const g = await fetchGroup(alice, group.id);
      return g.discord.status === 'error' && g;
    });
    assert.equal(busy.discord.error, 'Discord is busy right now. Press Retry in a few minutes.');
    assert.match(busy.chat.at(-1).text, /Discord is busy right now/);
  } finally {
    discord.state.blocked = false;
  }

  await bob.ok('POST', `/api/groups/${group.id}/discord/retry`);
  assert.equal((await fetchGroup(alice, group.id)).discord.status, 'ready', 'Retry works once Discord lets the server back in');
});

test('a short, normal rate limit is waited out, and shows in the admin panel’s warnings', async () => {
  const { recentLogs } = await import('../server/lib/logbook.js');
  const warning = (start) => recentLogs().find((entry) => entry.level === 'warn' && entry.text.startsWith(start))?.text;

  discord.state.tokenRateLimits = 1;
  const erin = await signInWithDiscord('erin', 'PatientErin');
  assert.equal(erin.me.verified, true);
  assert.equal(discord.state.tokenRateLimits, 0);
  assert.equal(warning('[discord] Rate limited on POST'), '[discord] Rate limited on POST /oauth2/token: waiting 50ms, then trying again.');

  // Calls with Discord IDs in them are logged without the IDs.
  const cara = await signInWithDiscord('cara', 'PatientCara');
  discord.state.joinRateLimits = 1;
  const group = await cara.ok('POST', '/api/groups', { gameId: 'deadlock', activity: 'Patience', size: 2 });
  await erin.ok('POST', `/api/groups/${group.id}/join`);
  await waitFor(async () => (await fetchGroup(cara, group.id)).discord.status === 'ready');
  assert.equal(discord.state.joinRateLimits, 0);
  assert.equal(warning('[discord] Rate limited on PUT'), '[discord] Rate limited on PUT /guilds/:id/members/:id (limit 5): waiting 50ms, then trying again.');
});
