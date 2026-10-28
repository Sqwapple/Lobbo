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
  client.ok('POST', '/api/groups', { gameId: 'valorant', activity: 'Unrated', size: 3, ...fields });

test('players in a launched party show up in each other’s recent list', async () => {
  const host = await app.client().guest('RecentHost');
  const a = await app.client().guest('RecentA');
  const b = await app.client().guest('RecentB');
  const group = await newGroup(host);
  await a.ok('POST', `/api/groups/${group.id}/join`);
  assert.deepEqual((await host.ok('GET', '/api/me/recent')).players, [], 'nobody counts until the party launches');
  await b.ok('POST', `/api/groups/${group.id}/join`); // fills the group, which launches it

  const { players } = await host.ok('GET', '/api/me/recent');
  assert.deepEqual(players.map((p) => p.player.gamertag).sort(), ['RecentA', 'RecentB']);
  assert.equal(players[0].game.name, 'Valorant');
  assert.equal(players[0].activity, 'Unrated');
  assert.equal(players[0].times, 1);
  assert.equal(players[0].groupId, group.id);
  assert.ok((await a.ok('GET', '/api/me/recent')).players.some((p) => p.player.id === host.me.id));

  const profile = await host.ok('GET', `/api/users/${a.me.id}`);
  assert.equal(profile.playedWith.game.name, 'Valorant');
  assert.equal(profile.inviteProblem, null);

  // Playing together again moves them to the top and bumps the count.
  const again = await newGroup(a, { size: 2, activity: 'Swiftplay' });
  await host.ok('POST', `/api/groups/${again.id}/join`);
  const latest = (await host.ok('GET', '/api/me/recent')).players[0];
  assert.equal(latest.player.id, a.me.id);
  assert.equal(latest.times, 2);
  assert.equal(latest.activity, 'Swiftplay');

  await host.ok('POST', `/api/users/${b.me.id}/block`);
  assert.ok(!(await host.ok('GET', '/api/me/recent')).players.some((p) => p.player.id === b.me.id), 'blocked players drop off');
  assert.equal((await host.ok('GET', `/api/users/${b.me.id}`)).inviteProblem, 'You can’t invite this player.');
  assert.equal((await app.client().get('/api/me/recent')).status, 401);
});

test('hosts can invite players, and an invite skips the approval queue', async () => {
  const host = await app.client().guest('InviteHost');
  const guest = await app.client().guest('InviteGuest');
  const group = await newGroup(host, { joinMode: 'approval', size: 4 });
  const stream = await guest.events();
  try {
    await stream.next((e) => e.event === 'snapshot');
    const hostView = await host.ok('POST', `/api/groups/${group.id}/invite`, { userId: guest.me.id });
    assert.deepEqual(hostView.invites.map((i) => i.user.id), [guest.me.id]);
    const note = await stream.next((e) => e.event === 'notify' && e.data.kind === 'invite');
    assert.equal(note.data.groupId, group.id);
    const detail = await stream.next((e) => e.event === 'detail' && e.data.id === group.id);
    assert.equal(detail.data.role, 'invited');
    assert.equal(detail.data.invite.by.gamertag, 'InviteHost');
  } finally {
    stream.close();
  }

  assert.equal((await host.post(`/api/groups/${group.id}/invite`, { userId: guest.me.id })).status, 409, 'already invited');
  const joined = await guest.ok('POST', `/api/groups/${group.id}/join`);
  assert.equal(joined.role, 'member', 'no approval needed');
  assert.equal((await host.ok('GET', `/api/groups/${group.id}`)).invites.length, 0);
  assert.equal((await guest.post(`/api/groups/${group.id}/invite`, { userId: host.me.id })).status, 403, 'only the host invites');

  // Inviting someone who already asked to join just lets them in.
  const asker = await app.client().guest('InviteAsker');
  assert.equal((await asker.ok('POST', `/api/groups/${group.id}/join`)).role, 'pending');
  const accepted = await host.ok('POST', `/api/groups/${group.id}/invite`, { userId: asker.me.id });
  assert.ok(accepted.members.some((m) => m.id === asker.me.id));
});

test('players choose who can invite them, and can turn an invite down', async () => {
  const host = await app.client().guest('PickyHost');
  const picky = await app.client().guest('PickyPlayer');
  const group = await newGroup(host);

  await picky.ok('PATCH', '/api/me', { invites: 'off' });
  assert.equal((await host.post(`/api/groups/${group.id}/invite`, { userId: picky.me.id })).status, 403);
  await picky.ok('PATCH', '/api/me', { invites: 'played' });
  const refused = await host.post(`/api/groups/${group.id}/invite`, { userId: picky.me.id });
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /played with/);
  assert.equal((await picky.request('PATCH', '/api/me', { body: { invites: 'sometimes' } })).status, 400);

  await picky.ok('PATCH', '/api/me', { invites: 'anyone' });
  await host.ok('POST', `/api/groups/${group.id}/invite`, { userId: picky.me.id });
  const declined = await picky.ok('POST', `/api/groups/${group.id}/invite/decline`);
  assert.equal(declined.role, 'none');

  const other = await app.client().guest('CancelMe');
  await host.ok('POST', `/api/groups/${group.id}/invite`, { userId: other.me.id });
  assert.equal((await other.ok('GET', `/api/groups/${group.id}`)).role, 'invited');
  const cancelled = await host.ok('POST', `/api/groups/${group.id}/invites/${other.me.id}/cancel`);
  assert.equal(cancelled.invites.length, 0);
  assert.equal((await other.ok('GET', `/api/groups/${group.id}`)).role, 'none');
});

test('player search matches names loosely, closest matches first', async () => {
  const viewer = await app.client().guest('Searcher');
  await app.client().guest('SuperNova');
  await app.client().guest('Nova Strike');
  const blocker = await app.client().guest('NovaBlocker');
  await blocker.ok('POST', `/api/users/${viewer.me.id}/block`);

  const names = (await viewer.ok('GET', '/api/players?q=nova')).players.map((p) => p.gamertag);
  assert.deepEqual(names, ['Nova Strike', 'SuperNova'], 'names that start with the search come first; blockers stay hidden');
  assert.equal((await viewer.ok('GET', '/api/players?q=NOVA strike')).players[0].gamertag, 'Nova Strike');
  assert.deepEqual((await viewer.ok('GET', '/api/players?q=n')).players, [], 'one letter is too short');

  const signedOut = await app.client().get('/api/players?q=supernova');
  assert.equal(signedOut.data.players[0].gamertag, 'SuperNova');
  assert.equal(signedOut.data.players[0].online, false);
});

test('new players get a platform guess from their browser', async () => {
  const signUp = (gamertag, agent) =>
    app.client().request('POST', '/api/auth/guest', { body: { gamertag }, headers: { 'User-Agent': agent } });
  const xbox = await signUp('ConsolePlayer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox Series X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0');
  assert.deepEqual(xbox.data.me.platforms, ['series']);
  const phone = await signUp('PhonePlayer', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148');
  assert.deepEqual(phone.data.me.platforms, []);
  const desktop = await app.client().guest('DesktopPlayer');
  assert.deepEqual(desktop.me.platforms, ['pc']);
});

test('“For you” picks open groups from who you’ve played with and what you play, and says why', async () => {
  const friend = await app.client().guest('ForYouFriend');
  const me = await app.client().guest('ForYouMe');
  const other = await app.client().guest('ForYouOther');
  const third = await app.client().guest('ForYouThird');
  // One Valheim session with two others still counts as playing Valheim once.
  const past = await newGroup(friend, { gameId: 'valheim', activity: 'Boss run', size: 3 });
  await me.ok('POST', `/api/groups/${past.id}/join`);
  await third.ok('POST', `/api/groups/${past.id}/join`); // fills the group, which launches it
  await friend.ok('POST', `/api/groups/${past.id}/end`);

  const fromFriend = await newGroup(friend, { gameId: 'rust', activity: 'Duo' });
  const sameGame = await newGroup(other, { gameId: 'valheim', activity: 'Exploring', size: 4 });
  const adultOnly = await newGroup(other, { gameId: 'valheim', activity: 'Late night', size: 4, adult: true });

  const { picks } = await me.ok('GET', '/api/me/recommended');
  assert.deepEqual(picks.slice(0, 2).map((p) => [p.group.id, p.reason]), [
    [fromFriend.id, 'You’ve played with the host, ForYouFriend'],
    [sameGame.id, 'You’ve played Valheim before'],
  ]);
  assert.ok(!picks.some((p) => p.group.id === adultOnly.id), 'groups they can’t join are left out');

  await me.ok('POST', `/api/groups/${fromFriend.id}/join`);
  assert.ok(!(await me.ok('GET', '/api/me/recommended')).picks.some((p) => p.group.id === fromFriend.id), 'and so are ones they’re in');
  assert.equal((await app.client().get('/api/me/recommended')).status, 401);
});
