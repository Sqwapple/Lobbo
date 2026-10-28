import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { startMockTurso, TURSO_TOKEN } from './mock-turso.js';

let turso;
let env;
before(async () => {
  turso = await startMockTurso();
  env = { TURSO_DATABASE_URL: turso.url, TURSO_AUTH_TOKEN: TURSO_TOKEN };
});
after(async () => {
  await turso?.close();
});

test('with Turso set, players stay signed in even when the server’s disk is wiped', async () => {
  const first = await startApp(env);
  const host = await first.client().guest('SurvivesRestarts');
  const group = await host.ok('POST', '/api/groups', { gameId: 'valheim', activity: 'Co-op world', size: 4 });
  await first.stop(); // throws its data folder away, like Render's free plan
  assert.ok(turso.state.writes >= 1);

  const second = await startApp(env); // a brand-new, empty data folder
  try {
    host.base = second.url;
    assert.equal((await host.get('/api/bootstrap')).data.me?.gamertag, 'SurvivesRestarts');
    assert.equal((await host.ok('GET', `/api/groups/${group.id}`)).role, 'host');
  } finally {
    await second.stop();
  }
});

test('if Turso can’t be read at startup, the copy there is left alone', async () => {
  const saved = turso.state.snapshot;
  turso.state.failReads = true;
  const app = await startApp(env);
  try {
    await (await app.client().guest('WouldOverwrite')).ok('POST', '/api/groups', { gameId: 'rust', activity: 'Duo', size: 2 });
  } finally {
    await app.stop();
    turso.state.failReads = false;
  }
  assert.equal(turso.state.snapshot, saved, 'nothing was written over the good copy');
});
