// Keeps a copy of Lobbo's data in a Turso database (hosted SQLite), so accounts, sign-ins and
// groups survive hosts that wipe their disk on every restart, like Render's free plan.
// It uses Turso's HTTP API with plain fetch, so there's still nothing to install.

const text = (value) => ({ type: 'text', value: String(value) });
const integer = (value) => ({ type: 'integer', value: String(value) });

export function createTurso({ url, token }) {
  const endpoint = `${url.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '')}/v2/pipeline`;

  // Runs statements in one request. Returns each statement's result, in order.
  async function run(statements) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [...statements.map((stmt) => ({ type: 'execute', stmt })), { type: 'close' }] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) throw new Error('Turso turned the token down. Check TURSO_AUTH_TOKEN.');
    if (!res.ok) throw new Error(`Turso answered ${res.status}.`);
    const body = await res.json();
    const failed = body.results.find((result) => result.type === 'error');
    if (failed) throw new Error(`Turso: ${failed.error?.message || 'the query failed'}`);
    return body.results.filter((result) => result.response?.type === 'execute').map((result) => result.response.result);
  }

  return {
    // The saved data as a JSON string, or null if nothing has been saved yet.
    async read() {
      const [, found] = await run([
        { sql: 'CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, saved_at INTEGER NOT NULL)' },
        { sql: 'SELECT data FROM snapshot WHERE id = 1' },
      ]);
      return found.rows[0]?.[0]?.value ?? null;
    },
    async write(json) {
      await run([{
        sql: 'INSERT INTO snapshot (id, data, saved_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, saved_at = excluded.saved_at',
        args: [text(json), integer(Date.now())],
      }]);
    },
  };
}
