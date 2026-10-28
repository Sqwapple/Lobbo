import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, waitFor, signInWithDiscord } from './helpers.js';
import { startMockDiscord, GUILD_ID, BOT_TOKEN, CLIENT_ID, CLIENT_SECRET } from './mock-discord.js';

let discord;
let app;
let owner; // alice owns the (fake) Discord app, so she's an admin

before(async () => {
  discord = await startMockDiscord();
  app = await startApp({
    DISCORD_CLIENT_ID: CLIENT_ID,
    DISCORD_CLIENT_SECRET: CLIENT_SECRET,
    DISCORD_BOT_TOKEN: BOT_TOKEN,
    DISCORD_GUILD_ID: GUILD_ID,
    DISCORD_API_BASE: `${discord.url}/api/v10`,
    DISCORD_AUTHORIZE_URL: `${discord.url}/oauth2/authorize`,
    DISCORD_REPORTS_WEBHOOK: `${discord.url}/api/webhooks/77/reports-secret`,
  });
  owner = await signInWithDiscord(app, discord.url, 'alice', 'AdminAlice');
  await waitFor(async () => (await owner.get('/api/bootstrap')).data.me.admin);
});

after(async () => {
  await app?.stop();
  await discord?.close();
});

const posted = (match) => waitFor(() => discord.state.webhooks.find((payload) => JSON.stringify(payload).includes(match)));

test('only the Discord app’s owner (and listed admins) get into the admin panel', async () => {
  const bob = await signInWithDiscord(app, discord.url, 'bob', 'BobTheHost');
  assert.equal(bob.me.admin, false);
  assert.equal((await bob.get('/api/admin/overview')).status, 403);
  assert.equal((await (await app.client().guest('NosyGuest')).get('/api/admin/users')).status, 403);
  assert.equal((await app.client().get('/api/admin/reports')).status, 401);
  assert.equal((await owner.get('/api/admin/overview')).status, 200);
});

test('reports go to the Discord channel and the admin panel, and admins hear about them', async () => {
  const host = await signInWithDiscord(app, discord.url, 'cara', 'CaraHosts');
  const reporter = await app.client().guest('Reporter');
  const group = await host.ok('POST', '/api/groups', { gameId: 'valorant', activity: 'Unrated', size: 5 });
  await reporter.ok('POST', `/api/groups/${group.id}/join`);
  await host.ok('POST', `/api/groups/${group.id}/chat`, { text: 'you are all trash @everyone' });

  const stream = await owner.events();
  try {
    await stream.next((e) => e.event === 'snapshot');
    await reporter.ok('POST', '/api/reports', { userId: host.me.id, groupId: group.id, reason: 'harassment', details: 'Flamed the team [click](https://evil.example)' });
    const note = await stream.next((e) => e.event === 'notify' && e.data.kind === 'report');
    assert.equal(note.data.href, '/admin?tab=reports');
  } finally {
    stream.close();
  }

  const payload = await posted('Report: Harassment or hate');
  assert.deepEqual(payload.allowed_mentions, { parse: [] }, 'player text never pings anyone');
  const embed = payload.embeds[0];
  assert.match(embed.fields.find((f) => f.name === 'Reported player').value, /CaraHosts.*Discord @cara/);
  assert.match(embed.fields.find((f) => f.name === 'Group').value, /Valorant: Unrated/);
  assert.match(embed.description, /\\\[click\\\]\\\(https:\/\/evil\.example\\\)/, 'masked links are escaped');
  assert.match(embed.fields.find((f) => f.name.includes('messages')).value, /trash @everyone/);

  const { reports } = await owner.ok('GET', '/api/admin/reports');
  const report = reports.find((r) => r.target?.id === host.me.id);
  assert.equal(report.status, 'open');
  assert.equal(report.reporter.gamertag, 'Reporter');
  assert.equal(report.chat.at(-1).text, 'you are all trash @everyone');
  assert.equal(report.group.active, true);

  await owner.ok('POST', `/api/admin/reports/${report.id}/resolve`, { note: 'Warned them' });
  assert.ok(!(await owner.ok('GET', '/api/admin/reports')).reports.some((r) => r.id === report.id), 'resolved reports leave the open list');
  const resolved = (await owner.ok('GET', '/api/admin/reports?status=all')).reports.find((r) => r.id === report.id);
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.resolvedBy, 'AdminAlice');
  await posted('Resolved report');
});

test('admins can close any group and ban or unban players, and it’s all logged', async () => {
  const host = await signInWithDiscord(app, discord.url, 'dave', 'DaveHosts');
  const troll = await app.client().guest('TrollFace');
  const group = await host.ok('POST', '/api/groups', { gameId: 'rust', activity: 'Trio', size: 3 });
  await troll.ok('POST', `/api/groups/${group.id}/join`);
  assert.ok((await owner.ok('GET', '/api/admin/groups')).groups.some((g) => g.id === group.id));

  await owner.ok('POST', `/api/admin/groups/${group.id}/close`);
  assert.equal((await host.ok('GET', `/api/groups/${group.id}`)).status, 'closed');
  assert.ok(!(await owner.ok('GET', '/api/admin/groups')).groups.some((g) => g.id === group.id));
  assert.equal((await owner.post(`/api/admin/groups/${group.id}/close`)).status, 410, 'already ended');
  await posted('Closed the group');

  assert.equal((await owner.post(`/api/admin/users/${owner.me.id}/ban`)).status, 400, 'no banning yourself');
  const trollTab = await troll.events();
  await trollTab.next((e) => e.event === 'snapshot');
  await owner.ok('POST', `/api/admin/users/${troll.me.id}/ban`, { note: 'Spam' });
  assert.equal((await troll.get('/api/bootstrap')).data.me, null, 'banned players are signed out');
  const tab = await Promise.race([trollTab.closed.then(() => 'cut off'), new Promise((resolve) => setTimeout(resolve, 3000, 'still open'))]);
  assert.equal(tab, 'cut off', 'tabs they already had open stop getting live updates');
  const [found] = (await owner.ok('GET', '/api/admin/users?q=trollface')).users;
  assert.equal(found.banned, true);
  assert.equal(found.banNote, 'Spam');
  await posted('Banned');

  await owner.ok('POST', `/api/admin/users/${troll.me.id}/unban`);
  assert.equal((await owner.ok('GET', '/api/admin/users?q=trollface')).users[0].banned, false);
  await posted('Unbanned');

  const { log } = await owner.ok('GET', '/api/admin/log');
  assert.deepEqual(log.slice(0, 3).map((e) => e.action), ['unban', 'ban', 'close-group']);
  assert.equal(log[1].userName, 'TrollFace');
  assert.equal(log[1].byName, 'AdminAlice');
});

test('the overview shows live numbers, Discord health and recent warnings', async () => {
  const overview = await owner.ok('GET', '/api/admin/overview');
  assert.ok(overview.stats.players >= 3);
  assert.equal(overview.discord.check.ok, true);
  assert.equal(overview.discord.check.guild, 'Lobbo Hub');
  assert.equal(overview.discord.reportsChannel.enabled, true);

  discord.state.failWebhook = { status: 404, body: { message: 'Unknown Webhook', code: 10015 } };
  try {
    const failed = await owner.post('/api/admin/webhook/test');
    assert.equal(failed.status, 502);
    assert.match(failed.data.error, /deleted/);
    const after = await owner.ok('GET', '/api/admin/overview');
    assert.equal(after.discord.reportsChannel.last.ok, false);
    assert.ok(after.logs.some((entry) => entry.level === 'warn' && entry.text.includes('[reports]')));
  } finally {
    discord.state.failWebhook = null;
  }
  await owner.ok('POST', '/api/admin/webhook/test');
  await posted('Reports channel connected');
  assert.equal((await owner.ok('GET', '/api/admin/overview')).discord.reportsChannel.last.ok, true);
});

test('banning a made-up ID like __proto__ does nothing, instead of banning everyone', async () => {
  for (const id of ['__proto__', 'constructor']) {
    assert.equal((await owner.post(`/api/admin/users/${id}/ban`, { note: 'Oops' })).status, 404, id);
    assert.equal((await owner.post(`/api/admin/groups/${id}/close`)).status, 404, id);
  }
  assert.equal({}.banned, undefined, 'nothing leaked onto every object');
  assert.equal((await owner.get('/api/bootstrap')).data.me?.admin, true, 'everyone can still sign in');
});

test('a flood of posts can’t pile up endlessly waiting for the reports channel', async () => {
  const modlog = await import('../server/modlog.js');
  const admin = { gamertag: 'AdminAlice' };
  let release;
  discord.state.holdWebhooks = new Promise((resolve) => {
    release = resolve;
  });
  const posts = [];
  try {
    for (let i = 0; i < 31; i++) posts.push(modlog.postTest(admin));
    const skipped = await Promise.race([posts[30], new Promise((resolve) => setTimeout(resolve, 2000, 'still waiting'))]);
    assert.equal(skipped, false, 'past 30 waiting, new posts are skipped straight away');
    assert.equal(modlog.status().last.skipped, true);
  } finally {
    discord.state.holdWebhooks = null;
    release();
  }
  assert.ok((await Promise.all(posts.slice(0, 30))).every(Boolean), 'everything already waiting still goes out');
});
