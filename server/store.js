// In-memory data with a JSON snapshot on disk, plus (optionally) a copy in a Turso database for
// hosts that wipe their disk on restart. LFG data is small and short-lived, so this is plenty
// for one server; swap it for a real database schema when you outgrow a single process.
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './lib/util.js';

// Players, groups and sessions are looked up by IDs that arrive in requests. With no prototype,
// an ID like "__proto__" or "constructor" finds nothing instead of one of JavaScript's built-ins.
const table = (rows = {}) => Object.assign(Object.create(null), rows);
const empty = () => ({ version: 1, users: table(), groups: table(), sessions: table(), reports: [], audit: [] });
const revive = (saved) => {
  const data = { ...empty(), ...saved };
  for (const name of ['users', 'groups', 'sessions']) data[name] = table(data[name]);
  return data;
};
const REMOTE_EVERY = 5000; // at most one database write every 5 seconds

export async function createStore(dataDir, { remote = null } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'db.json');
  let data = empty();

  try {
    data = revive(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      const backup = `${file}.broken-${Date.now()}`;
      try {
        fs.renameSync(file, backup);
      } catch {
        // nothing else to do
      }
      console.error(`[store] Couldn't read ${file} (${err.message}). Saved it as ${backup} and started fresh.`);
    }
  }

  // The database copy wins over the disk, since the disk may have just been wiped. If it can't
  // be read, nothing is written to it either, so a hiccup at startup can't overwrite good data.
  let remoteReady = false;
  let lastRemote = null;
  if (remote) {
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const saved = await remote.read();
        if (saved) data = revive(JSON.parse(saved));
        remoteReady = true;
        break;
      } catch (err) {
        if (attempt === 4) {
          lastRemote = { ok: false, at: Date.now(), error: err.message };
          console.error(`[store] Couldn't load the saved data from Turso (${err.message}). Running on this server's disk only, and not saving to Turso until the next restart.`);
        } else {
          await sleep(attempt * 500);
        }
      }
    }
  }

  let timer = null;

  function flush() {
    clearTimeout(timer);
    timer = null;
    const temp = `${file}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(data));
      fs.renameSync(temp, file);
    } catch (err) {
      console.error('[store] Saving failed:', err.message);
    }
  }

  let remoteTimer = null;
  let dirty = false;
  let writing = null;

  function scheduleRemote(delay = REMOTE_EVERY) {
    dirty = true;
    if (remoteReady && !remoteTimer) remoteTimer = setTimeout(pushRemote, delay);
  }

  function pushRemote() {
    remoteTimer = null;
    if (!dirty) return writing;
    if (writing) {
      scheduleRemote(1000); // one write at a time
      return writing;
    }
    dirty = false;
    writing = remote
      .write(JSON.stringify(data))
      .then(
        () => {
          lastRemote = { ok: true, at: Date.now() };
        },
        (err) => {
          lastRemote = { ok: false, at: Date.now(), error: err.message };
          console.warn(`[store] Saving to Turso failed: ${err.message}`);
          scheduleRemote(); // try again with the latest data
        },
      )
      .finally(() => {
        writing = null;
      });
    return writing;
  }

  return {
    data,
    // Writes are batched: many changes in a burst become one disk write (and one database write).
    save() {
      if (!timer) timer = setTimeout(flush, 400);
      if (remote) scheduleRemote();
    },
    flush,
    // On shutdown: write everything out, and wait for the database copy too.
    async close() {
      flush();
      if (!remoteReady) return;
      clearTimeout(remoteTimer);
      remoteTimer = null;
      await writing;
      if (dirty) await pushRemote();
    },
    status: () => ({ remote: Boolean(remote), ready: remoteReady, last: lastRemote }),
  };
}
