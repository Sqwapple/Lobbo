// A stand-in for Turso's HTTP API: just enough SQL for Lobbo's one-row snapshot table.
import http from 'node:http';

export const TURSO_TOKEN = 'test-turso-token';

export async function startMockTurso() {
  const state = { snapshot: null, writes: 0, failReads: false };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST' || req.url !== '/v2/pipeline') return send(404, { error: 'not found' });
    if (req.headers.authorization !== `Bearer ${TURSO_TOKEN}`) return send(401, { error: 'unauthorized' });

    const results = [];
    for (const request of JSON.parse(Buffer.concat(chunks).toString()).requests) {
      if (request.type === 'close') {
        results.push({ type: 'ok', response: { type: 'close' } });
        continue;
      }
      const { sql, args = [] } = request.stmt;
      let rows = [];
      if (sql.startsWith('SELECT')) {
        if (state.failReads) return send(500, { error: 'unavailable' });
        rows = state.snapshot ? [[{ type: 'text', value: state.snapshot }]] : [];
      } else if (sql.startsWith('INSERT')) {
        state.snapshot = args[0].value;
        state.writes += 1;
      }
      results.push({ type: 'ok', response: { type: 'execute', result: { cols: [], rows, affected_row_count: 0 } } });
    }
    send(200, { baton: null, results });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
