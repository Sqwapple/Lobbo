import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

// Starts the real app on a random port with a throwaway data folder.
// Each test file runs in its own process, so env set here only affects that file.
export async function startApp(env = {}, { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lobbo-test-')) } = {}) {
  Object.assign(process.env, {
    PORT: '0',
    HOST: '127.0.0.1',
    PUBLIC_URL: 'http://127.0.0.1',
    DATA_DIR: dataDir,
    SESSION_SECRET: 'test-secret',
    RATE_LIMITS: 'false',
    SEED_DEMO: 'false',
    ALLOW_GUESTS: 'true',
    DISCORD_CLIENT_ID: '',
    DISCORD_CLIENT_SECRET: '',
    DISCORD_BOT_TOKEN: '',
    DISCORD_GUILD_ID: '',
    // Blank, so nothing from a local .env (like a real reports webhook) leaks into the tests.
    DISCORD_REPORTS_WEBHOOK: '',
    DISCORD_SUPPORTER_ROLE_ID: '',
    ADMIN_DISCORD_IDS: '',
    SUPPORT_URL: '',
    TRUST_PROXY: '',
    TURSO_DATABASE_URL: '',
    TURSO_AUTH_TOKEN: '',
    ...env,
  });
  // config.js reads the environment once per process, so later starts in the same
  // test file set the per-start values on it directly.
  const { config } = await import('../server/config.js');
  config.dataDir = dataDir;
  config.seedDemo = /^(1|true)$/i.test(process.env.SEED_DEMO);
  const { startServer } = await import('../server/app.js');
  const app = await startServer();
  return {
    ...app,
    dataDir,
    client: () => new Client(app.url),
    async stop({ keepData = false } = {}) {
      await app.close();
      if (!keepData) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// Walks the Discord OAuth redirect dance (against the fake Discord) the way a browser would.
export async function signInWithDiscord(app, discordUrl, name, gamertag) {
  const client = app.client();
  const start = await client.get('/auth/discord?next=/create');
  assert.equal(start.status, 302);
  const authorize = new URL(start.headers.get('location'));
  assert.equal(`${authorize.origin}${authorize.pathname}`, `${discordUrl}/oauth2/authorize`);
  assert.equal(authorize.searchParams.get('scope'), 'identify guilds.join');
  const finish = await client.get(`/auth/discord/callback?code=${name}&state=${authorize.searchParams.get('state')}`);
  assert.equal(finish.status, 302);
  assert.equal(finish.headers.get('location'), '/create');
  const { me } = (await client.get('/api/bootstrap')).data;
  assert.equal(me.verified, true);
  client.firstSignIn = me.needsProfile;
  client.me = (await client.ok('PATCH', '/api/me', { gamertag })).me;
  return client;
}

export async function waitFor(check, timeout = 3000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for a condition');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

// A browser-like client with its own cookie jar.
export class Client {
  constructor(base) {
    this.base = base;
    this.cookies = new Map();
    this.me = null;
  }

  cookieHeader() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(method, url, { body, headers = {}, raw } = {}) {
    const init = { method, headers: { ...headers }, redirect: 'manual' };
    if (this.cookies.size) init.headers.Cookie = this.cookieHeader();
    if (method !== 'GET' && method !== 'HEAD') {
      init.headers['Content-Type'] ??= 'application/json';
      init.body = raw ?? JSON.stringify(body ?? {});
    }
    const res = await fetch(this.base + url, init);
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      if (/max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(index + 1));
    }
    const text = await res.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON (an HTML page)
    }
    return { status: res.status, data, headers: res.headers };
  }

  get(url, options) {
    return this.request('GET', url, options);
  }

  post(url, body, options) {
    return this.request('POST', url, { ...options, body });
  }

  // Like request(), but fails the test unless the response is a success.
  async ok(method, url, body) {
    const res = await this.request(method, url, { body });
    assert.ok(res.status < 300, `${method} ${url} returned ${res.status}: ${JSON.stringify(res.data)}`);
    return res.data;
  }

  async guest(gamertag) {
    const data = await this.ok('POST', '/api/auth/guest', { gamertag });
    this.me = data.me;
    return this;
  }

  // Opens the live event stream. next() waits for the next matching event.
  async events() {
    const controller = new AbortController();
    const res = await fetch(`${this.base}/api/events`, {
      headers: this.cookies.size ? { Cookie: this.cookieHeader() } : {},
      signal: controller.signal,
    });
    const decoder = new TextDecoder();
    const received = [];
    const waiters = new Set();
    let buffer = '';
    let cursor = 0;
    let ended;
    const closed = new Promise((resolve) => {
      ended = resolve;
    });

    (async () => {
      try {
        for await (const chunk of res.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let index;
          while ((index = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const event = block.match(/^event: (.+)$/m)?.[1];
            const data = block.match(/^data: (.+)$/m)?.[1];
            if (!event || !data) continue;
            received.push({ event, data: JSON.parse(data) });
            for (const check of waiters) check();
          }
        }
      } catch {
        // aborted
      }
      ended();
    })();

    return {
      received,
      closed, // settles when the server ends the stream (or it's closed here)
      next(predicate, timeout = 3000) {
        return new Promise((resolve, reject) => {
          let timer = null;
          const check = () => {
            const index = received.findIndex((event, i) => i >= cursor && predicate(event));
            if (index < 0) return;
            cursor = index + 1;
            waiters.delete(check);
            clearTimeout(timer);
            resolve(received[index]);
          };
          timer = setTimeout(() => {
            waiters.delete(check);
            reject(new Error('Timed out waiting for an event'));
          }, timeout);
          waiters.add(check);
          check();
        });
      },
      close: () => controller.abort(),
    };
  }
}
