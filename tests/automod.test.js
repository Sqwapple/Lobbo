import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

// The tests take their words from server/blocked-words.txt, so none are written out here.
let app;
let automod;
let anywhere; // an entry blocked even inside other words
let whole; // an entry blocked only on its own
before(async () => {
  app = await startApp();
  automod = await import('../server/automod.js');
  const { entries } = automod.blockList();
  anywhere = entries.find((e) => !e.whole).word;
  whole = entries.find((e) => e.whole).word;
});
after(async () => {
  await app?.stop();
});

test('every word on the list is caught, however it’s disguised', () => {
  const leet = (w) => w.replace(/i/g, '1').replace(/e/g, '3').replace(/a/g, '4').replace(/o/g, '0').replace(/s/g, '5');
  const cyrillic = (w) => w.replace(/a/g, 'а').replace(/e/g, 'е').replace(/o/g, 'о').replace(/c/g, 'с').replace(/p/g, 'р');
  const { entries } = automod.blockList();
  assert.ok(entries.length >= 20);
  for (const [i, { word, whole: onItsOwn }] of entries.entries()) {
    const disguises = [
      word,
      word.toUpperCase(),
      leet(word),
      cyrillic(word),
      [...word].join('.'),
      [...word].join(' '),
      word.replace(/(.)/g, '$1$1'),
      `you are a ${word} lol`,
      onItsOwn ? `${word}s` : `xX${word}Xx`,
    ];
    // Blocked by some entry (a disguise can turn into a longer word on the list). A failure names the
    // entry and disguise by number, so the word itself never gets printed.
    disguises.forEach((text, j) => assert.ok(automod.blockedWord(text), `entry ${i}, disguise ${j}`));
  }
});

test('innocent words that contain or look like a blocked one get through', () => {
  const innocent = [
    'raccoon', 'tycoon', 'coonhound', 'spicy', 'conspicuous', 'Pakistan', 'pakora', 'Japan', 'Japanese', 'jape',
    'Niger', 'Nigeria', 'Nigerian', 'sniggering', 'niggardly', 'night', 'fire retardant', 'Scunthorpe', 'Wogan',
    'Mike Kelly', 'wet back from the rain', 'Kingdom Hearts', 'need 2 more for a Destiny 2 raid', 'GG wp, 1v1 me',
    '4v4 ranked on PS5', 'Apex Legends trios', 'Fortnite zero build',
  ];
  for (const text of innocent) assert.equal(automod.blockedWord(text), null, text);
});

test('names, bios, group posts, notes and chat are checked; reports and searches aren’t', async () => {
  const signUp = await app.client().post('/api/auth/guest', { gamertag: `xX${anywhere}Xx` });
  assert.equal(signUp.status, 400);
  assert.equal(signUp.data.error, 'Player name has a word that isn’t allowed here. Please change it.');

  const host = await app.client().guest('CleanHost');
  const player = await app.client().guest('CleanPlayer');
  const blocked = async (res, field) => {
    const { status, data } = await res;
    assert.equal(status, 400, field);
    assert.equal(data.error, `${field} has a word that isn’t allowed here. Please change it.`);
  };
  await blocked(player.request('PATCH', '/api/me', { body: { bio: `Proud ${whole}` } }), 'Bio');
  await blocked(player.request('PATCH', '/api/me', { body: { discordHandle: `${whole}_gg` } }), 'Discord username');
  await blocked(host.post('/api/groups', { gameId: 'valheim', activity: `${anywhere} run`, size: 4 }), 'Activity');
  await blocked(host.post('/api/groups', { gameId: 'valheim', activity: 'Boss run', size: 4, description: `No ${whole}s` }), 'Description');
  await blocked(host.post('/api/groups', { gameId: 'other', gameName: `${anywhere} Simulator`, activity: 'Co-op', size: 2 }), 'Game name');

  const group = await host.ok('POST', '/api/groups', { gameId: 'valheim', activity: 'Boss run', size: 4, joinMode: 'approval' });
  await blocked(player.post(`/api/groups/${group.id}/join`, { note: `I'm no ${whole}` }), 'Note');
  await host.ok('POST', `/api/groups/${group.id}/chat`, { text: 'Welcome, everyone' });
  await blocked(host.post(`/api/groups/${group.id}/chat`, { text: `w e l c o m e ${[...anywhere].join(' ')}` }), 'Message');

  // Reports can quote what was said, and searching for a word isn't posting it.
  await player.ok('POST', '/api/reports', { userId: host.me.id, reason: 'harassment', details: `They called me a ${anywhere}` });
  assert.equal((await player.get(`/api/players?q=${whole}`)).status, 200);
});

test('five blocked tries in an hour mute a player for a day, but they can still play', async () => {
  const { config } = await import('../server/config.js');
  const { recentLogs } = await import('../server/lib/logbook.js');
  const player = await app.client().guest('TestsTheLimits');
  const group = await player.ok('POST', '/api/groups', { gameId: 'valheim', activity: 'Boss run', size: 4 });
  config.rateLimits = true;
  try {
    for (let i = 1; i <= 5; i++) assert.equal((await player.post(`/api/groups/${group.id}/chat`, { text: `${anywhere} ${i}` })).status, 400);
    const muted = await player.post(`/api/groups/${group.id}/chat`, { text: 'Sorry, everyone' });
    assert.equal(muted.status, 403);
    assert.equal(muted.data.error, 'You’re muted for another 24 hours, because auto-mod blocked several of your messages.');
    assert.equal((await player.request('PATCH', '/api/me', { body: { bio: 'Friendly and chill' } })).status, 403);
    assert.equal((await player.request('PATCH', '/api/me', { body: { region: 'na-east' } })).status, 200, 'settings with no text still save');
    assert.equal((await player.post(`/api/groups/${group.id}/leave`)).status, 200, 'they can still leave groups');
  } finally {
    config.rateLimits = false;
  }
  assert.ok(app.store.data.users[player.me.id].mutedUntil > Date.now());
  const logs = recentLogs().map((e) => e.text);
  assert.ok(logs.some((text) => text.startsWith('[automod] Blocked message from TestsTheLimits (matched "')));
  assert.ok(logs.includes('[automod] Muted TestsTheLimits for 24 hours after 5 blocked tries in an hour.'));
  assert.ok(!logs.some((text) => text.includes(anywhere)), 'the admin panel never repeats the word itself');
});
