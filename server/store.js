// In-memory data with a JSON snapshot on disk. LFG data is short-lived, so this is
// plenty for one server; swap it for Postgres when you outgrow a single process.
import fs from 'node:fs';
import path from 'node:path';

const empty = () => ({ version: 1, users: {}, groups: {}, sessions: {}, reports: [], audit: [] });

export function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'db.json');
  let data = empty();

  try {
    data = { ...empty(), ...JSON.parse(fs.readFileSync(file, 'utf8')) };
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

  return {
    data,
    // Writes are batched: many changes in a burst become one disk write.
    save() {
      if (!timer) timer = setTimeout(flush, 400);
    },
    flush,
  };
}
