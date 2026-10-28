import http from 'node:http';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

let app;
before(async () => {
  app = await startApp();
});
after(async () => {
  await app.stop();
});

const newGroup = (client, fields = {}) =>
  client.ok('POST', '/api/groups', { gameId: 'halo-infinite', activity: 'Ranked Arena', size: 4, ...fields });

test('the board loads signed out', async () => {
  const { status, data } = await app.client().get('/api/bootstrap');
  assert.equal(status, 200);
  assert.equal(data.me, null);
  assert.ok(data.catalog.games.length > 20);
  assert.equal(data.config.discordLogin, false);
  assert.equal(data.config.discordParties, false);
});

test('guest sign-in checks the gamertag', async () => {
  const client = app.client();
  assert.equal((await client.post('/api/auth/guest', { gamertag: '' })).status, 400);
  assert.equal((await client.post('/api/auth/guest', { gamertag: '<script>' })).status, 400);
  await client.guest('Master Chief');
  assert.equal(client.me.gamertag, 'Master Chief');
  assert.ok(client.cookies.has('sid'));
  const { data } = await client.get('/api/bootstrap');
  assert.equal(data.me.id, client.me.id);
});

test('writes must be same-site JSON', async () => {
  const client = await app.client().guest('CsrfTester');
  const form = await client.request('POST', '/api/groups', {
    raw: 'gameId=halo-infinite',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(form.status, 415);
  const crossSite = await client.request('POST', '/api/groups', { body: {}, headers: { Origin: 'https://evil.example' } });
  assert.equal(crossSite.status, 403);
  assert.equal((await app.client().post('/api/groups', {})).status, 401);
});

test('creating a group validates every field', async () => {
  const client = await app.client().guest('Validator');
  const bad = [
    { gameId: 'not-a-game' },
    { activity: '' },
    { size: 1 },
    { size: 40 },
    { description: 'x'.repeat(301) },
    { platforms: ['dreamcast'] },
    { tags: ['Chill', 'Casual', 'Ranked', 'Funny', 'Strategy', 'Roleplay'] },
    { startAt: Date.now() + 30 * 86_400_000 },
    { gameId: 'other', gameName: '' },
  ];
  for (const fields of bad) {
    const res = await client.post('/api/groups', { gameId: 'halo-infinite', activity: 'Ranked', size: 4, ...fields });
    assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(fields)}`);
  }
  const other = await newGroup(client, { gameId: 'other', gameName: 'Splitgate', activity: 'Customs' });
  assert.equal(other.game.name, 'Splitgate');
});

test('approval flow: request, accept, chat, launch, commend and end', async () => {
  const host = await app.client().guest('HostGT');
  const player = await app.client().guest('PlayerGT');
  const group = await newGroup(host, { gameId: 'destiny-2', activity: 'Raid', size: 3, joinMode: 'approval', autoLaunch: false, mic: true, tags: ['Teaching'] });
  assert.equal(group.role, 'host');
  assert.equal(group.status, 'open');

  const asked = await player.ok('POST', `/api/groups/${group.id}/join`, { note: 'Have a mic' });
  assert.equal(asked.role, 'pending');
  assert.equal(asked.chat, undefined, 'pending players cannot read the chat');
  assert.equal((await player.post(`/api/groups/${group.id}/chat`, { text: 'hi' })).status, 403);

  const hostView = await host.ok('GET', `/api/groups/${group.id}`);
  assert.equal(hostView.pending.length, 1);
  assert.equal(hostView.pending[0].note, 'Have a mic');

  const accepted = await host.ok('POST', `/api/groups/${group.id}/requests/${player.me.id}/accept`);
  assert.equal(accepted.members.length, 2);
  assert.equal(accepted.pending.length, 0);

  await player.ok('POST', `/api/groups/${group.id}/chat`, { text: 'Hello <b>squad</b>' });
  const withChat = await host.ok('GET', `/api/groups/${group.id}`);
  assert.equal(withChat.chat.at(-1).text, 'Hello <b>squad</b>'); // stored as typed, escaped when shown

  assert.equal((await player.post(`/api/groups/${group.id}/commend`, { userId: host.me.id, kind: 'leader' })).status, 400);
  const launched = await host.ok('POST', `/api/groups/${group.id}/launch`);
  assert.equal(launched.status, 'launched');
  assert.deepEqual(launched.discord, { enabled: false });

  await player.ok('POST', `/api/groups/${group.id}/commend`, { userId: host.me.id, kind: 'leader' });
  assert.equal((await player.post(`/api/groups/${group.id}/commend`, { userId: host.me.id, kind: 'comms' })).status, 409);
  assert.equal((await player.post(`/api/groups/${group.id}/commend`, { userId: player.me.id, kind: 'comms' })).status, 400);
  const profile = await player.ok('GET', `/api/users/${host.me.id}`);
  assert.equal(profile.user.commends.leader, 1);
  assert.equal(profile.user.rep, 1);

  await host.ok('POST', `/api/groups/${group.id}/end`);
  const ended = await player.ok('GET', `/api/groups/${group.id}`);
  assert.equal(ended.status, 'closed');
  assert.equal((await player.post(`/api/groups/${group.id}/chat`, { text: 'gg' })).status, 410);
});

test('players can host 3 groups at once, and boosting is for supporters', async () => {
  const host = await app.client().guest('BusyHost');
  const first = await newGroup(host, { activity: 'Ranked 1' });
  await newGroup(host, { activity: 'Ranked 2' });
  await newGroup(host, { activity: 'Ranked 3' });
  const fourth = await host.post('/api/groups', { gameId: 'halo-infinite', activity: 'Ranked 4', size: 4 });
  assert.equal(fourth.status, 409);
  assert.match(fourth.data.error, /become a supporter to host 5/);
  assert.equal((await host.post(`/api/groups/${first.id}/boost`)).status, 403);
});

test('quick match joins the best open group, or starts one', async () => {
  const first = await app.client().guest('QuickA');
  const second = await app.client().guest('QuickB');
  const created = await first.ok('POST', '/api/quickmatch', { gameId: 'rocket-league', activity: 'Ranked 2v2' });
  assert.equal(created.matched, false);
  assert.equal(created.group.size, 2, 'uses the activity’s usual party size');
  assert.equal(created.group.role, 'host');

  const matched = await second.ok('POST', '/api/quickmatch', { gameId: 'rocket-league', activity: 'Ranked 2v2' });
  assert.equal(matched.matched, true);
  assert.equal(matched.group.id, created.group.id);
  assert.equal(matched.group.status, 'launched', 'a full group launches by itself');
});

test('a leaving host hands over the group, and removed players can’t rejoin', async () => {
  const host = await app.client().guest('LeavingHost');
  const next = await app.client().guest('NextHost');
  const troll = await app.client().guest('Troll');
  const group = await newGroup(host, { gameId: 'sea-of-thieves', activity: 'Galleon crew' });
  await next.ok('POST', `/api/groups/${group.id}/join`);
  await troll.ok('POST', `/api/groups/${group.id}/join`);

  await host.ok('POST', `/api/groups/${group.id}/leave`);
  const handedOver = await next.ok('GET', `/api/groups/${group.id}`);
  assert.equal(handedOver.hostId, next.me.id);
  assert.equal(handedOver.role, 'host');

  assert.equal((await troll.post(`/api/groups/${group.id}/members/${next.me.id}/kick`)).status, 403);
  await next.ok('POST', `/api/groups/${group.id}/members/${troll.me.id}/kick`);
  assert.equal((await troll.post(`/api/groups/${group.id}/join`)).status, 403);
});

test('18+ groups and blocks are enforced', async () => {
  const host = await app.client().guest('AdultHost');
  const player = await app.client().guest('YoungPlayer');
  const group = await newGroup(host, { gameId: 'apex-legends', activity: 'Ranked', size: 3, adult: true });
  assert.equal((await player.post(`/api/groups/${group.id}/join`)).status, 403);

  await player.ok('PATCH', '/api/me', { adult: true });
  await host.ok('POST', `/api/users/${player.me.id}/block`);
  assert.equal((await player.post(`/api/groups/${group.id}/join`)).status, 403);

  await host.ok('POST', `/api/users/${player.me.id}/unblock`);
  const joined = await player.ok('POST', `/api/groups/${group.id}/join`);
  assert.equal(joined.role, 'member');
});

test('a ready check finishes when everyone is ready', async () => {
  const host = await app.client().guest('ReadyHost');
  const player = await app.client().guest('ReadyPlayer');
  const group = await newGroup(host, { gameId: 'overwatch-2', activity: 'Competitive', size: 5 });
  await player.ok('POST', `/api/groups/${group.id}/join`);
  const started = await host.ok('POST', `/api/groups/${group.id}/ready-check`);
  assert.equal(started.readyCheck.responses[host.me.id], true);
  const done = await player.ok('POST', `/api/groups/${group.id}/ready`, { ready: true });
  assert.ok(done.readyCheck.doneAt);
  assert.match(done.chat.at(-1).text, /Everyone is ready/);
});

test('contact cards are shared with the squad only', async () => {
  const host = await app.client().guest('ShareHost');
  const player = await app.client().guest('SharePlayer');
  const group = await newGroup(host, { gameId: 'minecraft', activity: 'Survival world', size: 6 });
  await player.ok('POST', `/api/groups/${group.id}/join`);

  assert.equal((await player.post(`/api/groups/${group.id}/contact`)).status, 400, 'needs a Discord username first');
  assert.equal((await player.request('PATCH', '/api/me', { body: { discordHandle: 'not valid!' } })).status, 400);
  await player.ok('PATCH', '/api/me', { discordHandle: '@share_player' });
  await player.ok('POST', `/api/groups/${group.id}/contact`);

  const hostView = await host.ok('GET', `/api/groups/${group.id}`);
  assert.deepEqual(hostView.contacts[player.me.id], { gamertag: 'SharePlayer', discord: 'share_player' });
  assert.equal(hostView.chat.at(-1).kind, 'contact');

  const outsider = await app.client().guest('Outsider');
  const outsiderView = await outsider.ok('GET', `/api/groups/${group.id}`);
  assert.equal(outsiderView.role, 'none');
  assert.equal(outsiderView.contacts, undefined);
  assert.equal(outsiderView.chat, undefined);
});

test('the board updates live over server-sent events', async () => {
  const stream = await app.client().events();
  try {
    const snapshot = await stream.next((e) => e.event === 'snapshot');
    assert.ok(Array.isArray(snapshot.data.groups));
    const host = await app.client().guest('StreamHost');
    const group = await newGroup(host, { gameId: 'fortnite', activity: 'Squads' });
    const created = await stream.next((e) => e.event === 'group' && e.data.id === group.id);
    assert.equal(created.data.members[0].gamertag, 'StreamHost');
    await host.ok('POST', `/api/groups/${group.id}/end`);
    await stream.next((e) => e.event === 'group:remove' && e.data.id === group.id);
  } finally {
    stream.close();
  }
});

test('squad members get chat and notifications live', async () => {
  const host = await app.client().guest('LiveHost');
  const player = await app.client().guest('LivePlayer');
  const group = await newGroup(host, { gameId: 'helldivers-2', activity: 'Major Order', joinMode: 'approval' });
  const stream = await host.events();
  try {
    await stream.next((e) => e.event === 'snapshot');
    await player.ok('POST', `/api/groups/${group.id}/join`);
    const note = await stream.next((e) => e.event === 'notify' && e.data.kind === 'request');
    assert.equal(note.data.groupId, group.id);
    await host.ok('POST', `/api/groups/${group.id}/requests/${player.me.id}/accept`);
    await player.ok('POST', `/api/groups/${group.id}/chat`, { text: 'ready when you are' });
    const message = await stream.next((e) => e.event === 'chat' && e.data.message.text === 'ready when you are');
    assert.equal(message.data.person.gamertag, 'LivePlayer');
  } finally {
    stream.close();
  }
});

// fetch won't let a test choose the Host header, so this asks with plain http.
const getWithHost = (host, path) =>
  new Promise((resolve, reject) => {
    http.get(`${app.url}${path}`, { headers: { Host: host } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location });
    }).on('error', reject);
  });

test('with a main address set, pages on other addresses redirect there (but the API stays put)', async () => {
  const { config } = await import('../server/config.js');
  config.canonicalHost = 'lobbo.example'; // what PUBLIC_URL=https://lobbo.example gives in production
  try {
    const moved = await getWithHost('old-name.onrender.com', '/players?q=nova');
    assert.equal(moved.status, 301);
    assert.equal(moved.location, `${config.publicUrl}/players?q=nova`);
    assert.equal((await getWithHost('lobbo.example', '/')).status, 200);
    assert.equal((await getWithHost('www.lobbo.example', '/')).status, 200, 'the www version is the same site, so no bouncing between the two');
    assert.equal((await getWithHost('old-name.onrender.com', '/api/health')).status, 200);
  } finally {
    config.canonicalHost = '';
  }
});

test('pages get link previews, and static files are served safely', async () => {
  const host = await app.client().guest('PreviewHost');
  const group = await newGroup(host, { gameId: 'helldivers-2', activity: 'Major Order', description: 'Bring $& anti-tank <3' });
  const page = await app.client().get(`/g/${group.id}`);
  assert.equal(page.status, 200);
  assert.match(page.data, /<meta property="og:title" content="Helldivers 2: Major Order · Lobbo">/);
  assert.match(page.data, /Bring \$&amp; anti-tank &lt;3/);
  assert.match(page.data, /<meta property="og:image" content="http:\/\/127\.0\.0\.1\/og-image\.png">/);
  assert.doesNotMatch(page.data, /%TITLE%|%APP_NAME%|<!--META-->/);
  assert.equal((await app.client().get('/og-image.png')).headers.get('content-type'), 'image/png');
  const manifest = await app.client().get('/manifest.webmanifest');
  assert.deepEqual(manifest.data.icons.map((i) => i.src), ['/favicon.svg', '/icon-192.png', '/icon-512.png']);

  const home = await app.client().get('/');
  assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.equal(home.headers.get('strict-transport-security'), null, 'only sent when the site is on HTTPS');
  assert.equal((await app.client().get('/js/main.js')).status, 200);
  assert.equal((await app.client().get('/styles.css')).headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal((await app.client().get('/..%2fpackage.json')).status, 404);
  assert.equal((await app.client().get('/missing.png')).status, 404);
  assert.equal((await app.client().get('/api/nope')).status, 404);
});
