import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT, bareHost } from './config.js';
import { createRouter, createStatic, HttpError, parseCookies, readJson, sendJson, clientIp, escapeHtml } from './lib/http.js';
import { rateLimit } from './lib/ratelimit.js';
import { createStore } from './store.js';
import { createTurso } from './turso.js';
import { createHub } from './realtime.js';
import { createAuth } from './auth.js';
import { createGroups } from './groups.js';
import { createAdmin } from './admin.js';
import { createAutomod } from './automod.js';
import { registerRoutes } from './routes.js';
import { seedDemo, clearDemoData } from './demo.js';
import { captureConsole } from './lib/logbook.js';
import * as discord from './discord.js';

const PUBLIC_DIR = path.join(ROOT, 'public');

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data: https://cdn.discordapp.com",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Once a browser has been here over HTTPS, it won't use plain HTTP for the site for a year, so
  // nobody on the same Wi-Fi can quietly downgrade the connection and read the sign-in cookie.
  ...(config.publicUrl.startsWith('https://') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};

// The Discord app's owner runs the site, so they're an admin without any extra setup.
function loadDiscordOwners(attempt = 1) {
  discord
    .getAppOwnerIds()
    .then((ids) => {
      config.discord.ownerIds = ids;
    })
    .catch((err) => {
      console.warn(`[admin] Couldn't look up who owns the Discord app: ${err.message}`);
      // Keep trying, less and less often, so a spell of Discord turning the server away
      // doesn't leave the owner without the admin panel until the next restart.
      setTimeout(() => loadDiscordOwners(attempt + 1), Math.min(attempt, 15) * 60_000).unref();
    });
}

export async function startServer() {
  captureConsole(); // so the admin panel can show recent warnings and errors
  const store = await createStore(config.dataDir, { remote: config.turso ? createTurso(config.turso) : null });
  const hub = createHub();
  const auth = createAuth(store);
  const groups = createGroups({ store, hub, auth });
  const moderation = createAdmin({ store, hub, auth, groups });
  const automod = createAutomod({ store });
  const router = createRouter();
  registerRoutes(router, { store, auth, groups, moderation });
  const serveStatic = createStatic(PUBLIC_DIR);
  if (config.seedDemo) seedDemo({ store, groups });
  else clearDemoData(store);
  if (config.discord.clientId && config.discord.botToken) loadDiscordOwners();

  let indexTemplate = null;
  const template = () => {
    // Re-read in development so edits to index.html show up without a restart.
    if (!indexTemplate || !config.production) indexTemplate = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    return indexTemplate;
  };

  // The page shell, with title and link-preview tags so shared group links unfurl nicely in Discord.
  function renderIndex(ctx) {
    let title = `${config.appName}: find people to play with`;
    let description = `Find people to play with on PC, PlayStation, Xbox, Switch and mobile. Post a group or join one in seconds, right in your browser.${
      config.discord.botEnabled ? ' Full groups get their own private Discord voice channel automatically.' : ''
    }`;
    const match = ctx.path.match(/^\/g\/([A-Za-z0-9]+)\/?$/);
    const group = match && store.data.groups[match[1]];
    if (group) {
      const open = group.size - group.memberIds.length;
      title = `${group.gameName}: ${group.activity} · ${config.appName}`;
      const status = group.closedAt ? 'Session ended' : open > 0 ? `Looking for ${open} more (${group.memberIds.length}/${group.size})` : 'Group is full';
      const when = group.startAt ? `starts ${new Date(group.startAt).toUTCString().replace(':00 GMT', ' UTC')}` : 'playing now';
      description = `${status}, ${when}.${group.description ? ` ${group.description}` : ''}`;
    }
    const meta = [
      `<meta name="description" content="${escapeHtml(description)}">`,
      `<meta property="og:site_name" content="${escapeHtml(config.appName)}">`,
      `<meta property="og:title" content="${escapeHtml(title)}">`,
      `<meta property="og:description" content="${escapeHtml(description)}">`,
      '<meta property="og:type" content="website">',
      `<meta property="og:url" content="${escapeHtml(config.publicUrl + ctx.path)}">`,
      `<meta property="og:image" content="${escapeHtml(`${config.publicUrl}/og-image.png`)}">`,
      `<meta property="og:image:alt" content="${escapeHtml(`${config.appName} logo`)}">`,
      '<meta name="twitter:card" content="summary">',
    ].join('\n    ');
    // Replacer functions, so "$&" in a group description is never treated as a pattern.
    const body = template()
      .replace('%TITLE%', () => escapeHtml(title))
      .replace('<!--META-->', () => meta)
      .replaceAll('%APP_NAME%', () => escapeHtml(config.appName));
    ctx.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    ctx.res.end(body);
  }

  function sendManifest(res) {
    sendJson(res, 200, {
      name: `${config.appName}: find people to play with`,
      short_name: config.appName,
      start_url: '/',
      display: 'standalone',
      background_color: '#f3efe4',
      theme_color: '#f3efe4',
      icons: [
        { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    });
  }

  // Blocks writes that come from other websites.
  function checkOrigin(ctx) {
    const origin = ctx.req.headers.origin;
    if (!origin) return;
    const host = (config.trustProxy && ctx.req.headers['x-forwarded-host']) || ctx.req.headers.host;
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new HttpError(403, 'Cross-site request blocked.');
    }
    if (originHost !== host && origin !== config.publicUrl) throw new HttpError(403, 'Cross-site request blocked.');
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const ctx = {
      req,
      res,
      path: url.pathname,
      query: url.searchParams,
      cookies: parseCookies(req.headers.cookie),
      ip: clientIp(req, { trustProxy: config.trustProxy, cloudflare: config.behindCloudflare }),
      params: {},
      body: {},
      user: null,
    };
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);

    // Pages on any other address (like the host's own *.onrender.com one) move to PUBLIC_URL,
    // because Discord sign-in only works on the address it sends people back to.
    if (config.canonicalHost && req.method === 'GET' && !ctx.path.startsWith('/api/')) {
      const host = bareHost((config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host);
      if (host && host !== config.canonicalHost) {
        res.writeHead(301, { Location: `${config.publicUrl}${req.url}` });
        res.end();
        return;
      }
    }

    try {
      ctx.user = auth.userFromRequest(ctx);
      if (ctx.path.startsWith('/api/') || ctx.path.startsWith('/auth/')) {
        const match = router.match(req.method, ctx.path);
        if (!match) throw new HttpError(404, 'Not found.');
        if (match.methodNotAllowed) throw new HttpError(405, 'Method not allowed.');
        ctx.params = match.params;
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          checkOrigin(ctx);
          // A backstop for every action: nobody clicks this fast, and most actions send an update to
          // everyone online, so a script hammering one could slow the site down for all.
          rateLimit(`actions:${ctx.user?.id || ctx.ip}`, 120, 60_000);
          ctx.body = await readJson(req);
          automod.checkMuted(ctx);
        }
        const result = await match.handler(ctx);
        if (res.headersSent) return;
        if (result === undefined) {
          res.writeHead(204);
          res.end();
        } else {
          sendJson(res, 200, result);
        }
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
      if (ctx.path === '/manifest.webmanifest') return sendManifest(res);
      if (await serveStatic(req, res, ctx.path)) return;
      if (/\.[a-z0-9]{1,8}$/i.test(ctx.path)) throw new HttpError(404, 'Not found.');
      renderIndex(ctx);
    } catch (err) {
      if (err.blocked) automod.strike(ctx, err.blocked);
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (res.headersSent) {
        res.end();
        return;
      }
      const message = status === 500 ? 'Something went wrong on our side. Try again.' : err.message;
      if (ctx.path.startsWith('/api/')) {
        sendJson(res, status, { error: message });
      } else {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(message);
      }
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      res.destroy();
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  const { port } = server.address();
  const host = config.host === '0.0.0.0' || config.host === '::' ? 'localhost' : config.host;

  return {
    url: `http://${host}:${port}`,
    port,
    store,
    groups,
    async close() {
      groups.stop();
      hub.closeAll();
      await store.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
