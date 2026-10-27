import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, waitFor } from './helpers.js';
import { startMockDiscord, USERS, GUILD_ID, BOT_ID, BOT_TOKEN, CLIENT_ID, CLIENT_SECRET, BOT_PERMISSIONS } from './mock-discord.js';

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
  });
});

after(async () => {
  await app?.stop();
  await discord?.close();
});

// Walks the OAuth redirect dance the way a browser would.
async function signInWithDiscord(name, gamertag) {
  const client = app.client();
  const start = await client.get('/auth/discord?next=/create');
  assert.equal(start.status, 302);
  const authorize = new URL(start.headers.get('location'));
  assert.equal(`${authorize.origin}${authorize.pathname}`, `${discord.url}/oauth2/authorize`);
  assert.equal(authorize.searchParams.get('scope'), 'identify guilds.join');
  const finish = await client.get(`/auth/discord/callback?code=${name}&state=${authorize.searchParams.get('state')}`);
  assert.equal(finish.status, 302);
  assert.equal(finish.headers.get('location'), '/create');
  const { me } = (await client.get('/api/bootstrap')).data;
  assert.equal(me.verified, true);
  client.firstSignIn = me.needsProfile;
  client.me = (await client.ok('PATCH', '/api/me', { gamertag })).me;
  return client;
}

const fetchGroup = (client, id) => client.ok('GET', `/api/groups/${id}`);

test('the startup check passes a correct setup and explains the usual mistakes', async () => {
  const { checkBotSetup } = await import('../server/discord.js');
  const good = await checkBotSetup();
  assert.deepEqual(good.problems, []);
  assert.equal(good.guild.name, 'Rally Hub');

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
});

test('sign-in rejects a forged OAuth state', async () => {
  const client = app.client();
  await client.get('/auth/discord');
  const res = await client.get('/auth/discord/callback?code=alice&state=forged');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/?auth=expired');
  assert.equal(client.cookies.has('sid'), false);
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
