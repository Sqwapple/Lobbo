// A stand-in for the parts of Discord's API the app uses, so the bot flow can be tested offline.
import http from 'node:http';

export const GUILD_ID = '900000000000000001';
export const BOT_ID = '900000000000000002';
export const BOT_ROLE_ID = '900000000000000003';
export const SUPPORTER_ROLE_ID = '900000000000000004';
export const BOT_TOKEN = 'test-bot-token';
export const CLIENT_ID = '123456789';
export const CLIENT_SECRET = 'shh';
// Everything the bot's invite link asks for (the number printed in that link).
export const BOT_PERMISSIONS = '305516113';

export const USERS = {
  alice: { id: '100000000000000001', username: 'alice', global_name: 'Alice', avatar: null, discriminator: '0' },
  bob: { id: '100000000000000002', username: 'bob.gg', global_name: 'Bob', avatar: 'abc123', discriminator: '0' },
  cara: { id: '100000000000000003', username: 'cara', global_name: null, avatar: null, discriminator: '0' },
  dave: { id: '100000000000000004', username: 'dave', global_name: 'Dave', avatar: null, discriminator: '0' },
  erin: { id: '100000000000000005', username: 'erin', global_name: 'Erin', avatar: null, discriminator: '0' },
};

// Real Discord IDs carry their creation time, which Lobbo uses to find old channels.
const DISCORD_EPOCH = 1420070400000n;
export const snowflake = (time, sequence = 0) => String(((BigInt(time) - DISCORD_EPOCH) << 22n) + BigInt(sequence));

export async function startMockDiscord() {
  const calls = [];
  const state = {
    channels: new Map(),
    members: new Set(),
    tokens: new Map(),
    memberRoles: new Map(), // Discord user ID -> role IDs
    failJoin: new Map(),
    failChannels: null,
    webhooks: [], // what was posted to the reports webhook
    failWebhook: null,
    holdWebhooks: null, // a promise: webhook posts wait for it, like a very slow Discord
    blocked: false, // Cloudflare turning this server's IP address away (a plain-text 429)
    tokenRateLimits: 0, // how many short, normal rate limits the token endpoint gives before answering
    joinRateLimits: 0, // the same for adding a player to the server
    ownerId: USERS.alice.id, // whoever owns the Discord app
    appId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    botPermissions: BOT_PERMISSIONS,
    sequence: 0,
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    const route = new URL(req.url, 'http://mock').pathname.replace(/^\/api\/v10/, '');
    const auth = req.headers.authorization || '';
    calls.push({ method: req.method, route, auth, body: json, form: json ? null : Object.fromEntries(new URLSearchParams(raw)) });

    const send = (status, body) => {
      res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const newId = () => snowflake(Date.now(), state.sequence++ % 4096);
    let m;

    // The consent screen: approve straight away as ?as=<user> (default alice).
    if (req.method === 'GET' && route === '/oauth2/authorize') {
      const query = new URL(req.url, 'http://mock').searchParams;
      const back = new URL(query.get('redirect_uri'));
      back.searchParams.set('code', query.get('as') || 'alice');
      back.searchParams.set('state', query.get('state'));
      res.writeHead(302, { Location: back.toString() });
      return res.end();
    }

    // Everything below is the server talking to Discord, which a blocked address can't do.
    if (state.blocked) {
      res.writeHead(429, { 'Content-Type': 'text/plain' });
      return res.end('error code: 1015');
    }

    if (req.method === 'POST' && route === '/oauth2/token') {
      if (state.tokenRateLimits > 0) {
        state.tokenRateLimits -= 1;
        return send(429, { message: 'You are being rate limited.', retry_after: 0.05, global: false });
      }
      const form = new URLSearchParams(raw);
      if (form.get('client_id') !== state.appId || form.get('client_secret') !== state.clientSecret) return send(401, { error: 'invalid_client' });
      if (form.get('grant_type') === 'client_credentials') return send(200, { access_token: 'owner-token', expires_in: 604800, scope: 'identify', token_type: 'Bearer' });
      const user = form.get('grant_type') === 'authorization_code' ? USERS[form.get('code')] : null;
      if (!user) return send(400, { error: 'invalid_grant' });
      const token = `access-${user.username}`;
      state.tokens.set(token, user);
      return send(200, { access_token: token, refresh_token: `refresh-${user.username}`, expires_in: 604800, scope: 'identify guilds.join', token_type: 'Bearer' });
    }

    if (req.method === 'GET' && route === '/users/@me') {
      if (auth === `Bot ${BOT_TOKEN}`) return send(200, { id: BOT_ID, username: 'lobbo-bot', bot: true });
      const user = state.tokens.get(auth.replace('Bearer ', ''));
      return user ? send(200, user) : send(401, { message: '401: Unauthorized', code: 0 });
    }

    // A channel webhook: whoever has the URL can post, so there's no auth header.
    if (req.method === 'POST' && /^\/api\/webhooks\/\d+\/[\w-]+$/.test(route)) {
      if (state.holdWebhooks) await state.holdWebhooks;
      if (state.failWebhook) return send(state.failWebhook.status, state.failWebhook.body);
      state.webhooks.push(json);
      return send(204);
    }

    if (auth !== `Bot ${BOT_TOKEN}`) return send(401, { message: '401: Unauthorized', code: 0 });

    if (req.method === 'GET' && route === '/oauth2/applications/@me') {
      return send(200, { id: state.appId, name: 'Lobbo', owner: { id: state.ownerId, username: 'owner' } });
    }

    if (req.method === 'GET' && route === `/guilds/${GUILD_ID}`) {
      return send(200, {
        id: GUILD_ID,
        name: 'Lobbo Hub',
        roles: [
          { id: GUILD_ID, name: '@everyone', permissions: '0' },
          { id: BOT_ROLE_ID, name: 'Lobbo', permissions: state.botPermissions },
          { id: SUPPORTER_ROLE_ID, name: 'Supporter', permissions: '0' },
        ],
      });
    }

    if (req.method === 'GET' && (m = route.match(new RegExp(`^/guilds/${GUILD_ID}/members/(\\d+)$`)))) {
      if (m[1] === BOT_ID) return send(200, { user: { id: BOT_ID }, roles: [BOT_ROLE_ID] });
      if (!state.members.has(m[1]) && !state.memberRoles.has(m[1])) return send(404, { message: 'Unknown Member', code: 10007 });
      return send(200, { user: { id: m[1] }, roles: state.memberRoles.get(m[1]) || [] });
    }

    if (req.method === 'PUT' && (m = route.match(/^\/guilds\/(\d+)\/members\/(\d+)$/))) {
      if (state.joinRateLimits > 0) {
        state.joinRateLimits -= 1;
        res.writeHead(429, { 'Content-Type': 'application/json', 'X-RateLimit-Limit': '5' });
        return res.end(JSON.stringify({ message: 'You are being rate limited.', retry_after: 0.05, global: false }));
      }
      const failure = state.failJoin.get(m[2]);
      if (failure) return send(failure.status, failure.body);
      if (!state.tokens.has(json?.access_token)) return send(403, { message: 'Invalid OAuth2 access token', code: 50025 });
      if (state.members.has(m[2])) return send(204);
      state.members.add(m[2]);
      return send(201, { user: { id: m[2] } });
    }

    if (req.method === 'GET' && route === `/guilds/${GUILD_ID}/channels`) return send(200, [...state.channels.values()]);

    if (req.method === 'POST' && route === `/guilds/${GUILD_ID}/channels`) {
      if (state.failChannels && json.type !== 4) return send(state.failChannels.status, state.failChannels.body);
      const channel = { id: newId(), guild_id: GUILD_ID, position: state.channels.size, parent_id: null, ...json };
      state.channels.set(channel.id, channel);
      return send(201, channel);
    }

    if (req.method === 'POST' && (m = route.match(/^\/channels\/(\d+)\/messages$/))) {
      if (!state.channels.has(m[1])) return send(404, { message: 'Unknown Channel', code: 10003 });
      return send(200, { id: newId(), channel_id: m[1], ...json });
    }

    if ((m = route.match(/^\/channels\/(\d+)\/permissions\/(\d+)$/))) {
      const channel = state.channels.get(m[1]);
      if (!channel) return send(404, { message: 'Unknown Channel', code: 10003 });
      channel.permission_overwrites = channel.permission_overwrites.filter((o) => o.id !== m[2]);
      if (req.method === 'PUT') channel.permission_overwrites.push({ id: m[2], ...json });
      return send(204);
    }

    if (req.method === 'DELETE' && (m = route.match(/^\/channels\/(\d+)$/))) {
      const channel = state.channels.get(m[1]);
      if (!channel) return send(404, { message: 'Unknown Channel', code: 10003 });
      state.channels.delete(m[1]);
      return send(200, channel);
    }

    send(404, { message: `The mock has no route for ${req.method} ${route}`, code: 0 });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    state,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
