import fs from 'node:fs';
import path from 'node:path';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, waitFor, signInWithDiscord } from './helpers.js';
import { startMockDiscord, GUILD_ID, BOT_TOKEN, CLIENT_ID, CLIENT_SECRET } from './mock-discord.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

let discord;
let app;
let admin; // alice owns the (fake) Discord app, so she's an admin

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
  admin = await signInWithDiscord(app, discord.url, 'alice', 'AdminAlice');
  await waitFor(async () => (await admin.get('/api/bootstrap')).data.me.admin);
});

after(async () => {
  await app?.stop();
  await discord?.close();
});

// Guests are kept for 30 days after their last visit. Rather than wait, the tests move it back.
const stored = (client) => app.store.data.users[client.me.id];
const lastSeen = (client, days) => {
  stored(client).seenAt = Date.now() - days * DAY;
};
const sessionsOf = (client) => Object.values(app.store.data.sessions).filter((s) => s.userId === client.me.id);
const savedUsers = () => {
  const file = path.join(app.dataDir, 'db.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).users : {}; // writes are batched
};
const newGroup = (client, fields = {}) =>
  client.ok('POST', '/api/groups', { gameId: 'valorant', activity: 'Unrated', size: 4, ...fields });

test('guests nobody has seen for 30 days are deleted, with their sign-in', async () => {
  const gone = await app.client().guest('LongGone');
  const around = await app.client().guest('StillAround');
  lastSeen(gone, 31);
  lastSeen(around, 29);
  assert.equal(sessionsOf(gone).length, 1);
  await waitFor(() => savedUsers()[gone.me.id]); // saved already, so the file only changes if the cleanup saves

  app.groups.sweep();
  assert.equal(stored(gone), undefined);
  assert.deepEqual(sessionsOf(gone), [], 'their sign-in goes too');
  assert.equal((await gone.get('/api/bootstrap')).data.me, null);
  assert.equal((await admin.get(`/api/users/${gone.me.id}`)).status, 404);
  await waitFor(() => !savedUsers()[gone.me.id]); // the saved copy shrinks too
  assert.equal((await around.get('/api/bootstrap')).data.me.gamertag, 'StillAround');
});

test('players with Discord, banned players and anyone in an open group are kept', async () => {
  const linked = await signInWithDiscord(app, discord.url, 'bob', 'LinkedBob');
  const banned = await app.client().guest('BannedGuest');
  await admin.ok('POST', `/api/admin/users/${banned.me.id}/ban`, { note: 'Spam' });
  const sample = await app.client().guest('SamplePlayer');
  stored(sample).demo = true; // like the sample players a demo run makes
  const host = await app.client().guest('IdleHost');
  const member = await app.client().guest('IdleMember');
  const asker = await app.client().guest('IdleAsker');
  const invitee = await app.client().guest('IdleInvitee');
  const open = await newGroup(host);
  await member.ok('POST', `/api/groups/${open.id}/join`);
  await host.ok('POST', `/api/groups/${open.id}/invite`, { userId: invitee.me.id });
  const approval = await newGroup(host, { joinMode: 'approval' });
  await asker.ok('POST', `/api/groups/${approval.id}/join`);

  const idle = [linked, banned, sample, host, member, asker, invitee];
  for (const player of idle) lastSeen(player, 90);
  app.groups.sweep();
  for (const player of idle) assert.ok(stored(player), `${player.me.gamertag} is kept`);
  assert.equal(stored(banned).banNote, 'Spam', 'the ban is kept');

  // Once the groups have expired, the guests who were in them go too.
  for (const g of [open, approval]) app.store.data.groups[g.id].createdAt -= 4 * HOUR;
  app.groups.sweep();
  for (const player of [host, member, asker, invitee]) assert.equal(stored(player), undefined, `${player.me.gamertag} is deleted`);
  assert.ok(stored(linked) && stored(banned) && stored(sample));
});

test('where a deleted guest used to be, players and admins see Unknown player', async () => {
  const host = await app.client().guest('StayingHost');
  const drifter = await app.client().guest('DriftedAway');
  const group = await newGroup(host, { size: 2 });
  await drifter.ok('POST', `/api/groups/${group.id}/join`); // fills the group, so the party launches
  await drifter.ok('POST', `/api/groups/${group.id}/chat`, { text: 'gg, off to bed' });
  await host.ok('POST', `/api/users/${drifter.me.id}/block`);
  await host.ok('POST', '/api/reports', { userId: drifter.me.id, groupId: group.id, reason: 'spam' });
  const report = (await admin.ok('GET', '/api/admin/reports')).reports.find((r) => r.target?.id === drifter.me.id);
  await admin.ok('POST', `/api/admin/reports/${report.id}/resolve`, { note: 'Talked to them' });
  await drifter.ok('POST', `/api/groups/${group.id}/leave`);
  assert.equal(stored(host).recent[0].id, drifter.me.id);

  lastSeen(drifter, 31);
  app.groups.sweep();
  assert.equal(stored(drifter), undefined);

  // Other players' lists drop them.
  assert.deepEqual(stored(host).recent, []);
  assert.deepEqual((await host.get('/api/bootstrap')).data.me.blocked, []);

  // The group keeps their chat but has no name for them, so the page shows Unknown player.
  const detail = await host.ok('GET', `/api/groups/${group.id}`);
  assert.ok(detail.chat.some((m) => m.userId === drifter.me.id && m.text === 'gg, off to bed'));
  assert.equal(detail.people[drifter.me.id], undefined);
  assert.equal((await host.post(`/api/groups/${group.id}/commend`, { userId: drifter.me.id, kind: 'friendly' })).status, 404);

  // Reports and the admin log keep their entries.
  const kept = (await admin.ok('GET', '/api/admin/reports?status=all')).reports.find((r) => r.id === report.id);
  assert.equal(kept.target, null);
  assert.equal(kept.targetGone, true);
  assert.equal(kept.chat.find((m) => m.text === 'gg, off to bed').name, 'Unknown player');
  const { log } = await admin.ok('GET', '/api/admin/log');
  assert.equal(log.find((e) => e.reportId === report.id).userName, 'Unknown player');

  // A new report on the group still reaches the reports channel, old messages and all.
  await host.ok('POST', '/api/reports', { groupId: group.id, reason: 'other', details: 'Old chat' });
  await waitFor(() => discord.state.webhooks.find((payload) => JSON.stringify(payload).includes('Unknown player:** gg, off to bed')));
});
