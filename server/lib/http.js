// Small HTTP helpers: a router, JSON bodies, cookies and static files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createRouter() {
  const routes = [];
  const add = (method) => (pattern, handler) => {
    const keys = [];
    const source = pattern.replace(/:(\w+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
    routes.push({ method, regex: new RegExp(`^${source}/?$`), keys, handler });
  };

  return {
    get: add('GET'),
    post: add('POST'),
    patch: add('PATCH'),
    delete: add('DELETE'),
    match(method, pathname) {
      let pathMatched = false;
      for (const route of routes) {
        const found = route.regex.exec(pathname);
        if (!found) continue;
        pathMatched = true;
        if (route.method !== method && !(method === 'HEAD' && route.method === 'GET')) continue;
        const params = {};
        try {
          route.keys.forEach((key, i) => {
            params[key] = decodeURIComponent(found[i + 1]);
          });
        } catch {
          throw new HttpError(400, 'Bad URL.');
        }
        return { handler: route.handler, params };
      }
      return pathMatched ? { methodNotAllowed: true } : null;
    },
  };
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

// Every write request must be JSON. Browsers can't send that cross-site without a
// CORS preflight, which (with SameSite cookies and the Origin check) blocks CSRF.
export async function readJson(req, limit = 32 * 1024) {
  const type = req.headers['content-type'] || '';
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'Requests must be sent as JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'That request is too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

export function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

export function setCookie(res, name, value, { maxAge, secure = false, httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax'];
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  const previous = res.getHeader('Set-Cookie');
  const list = Array.isArray(previous) ? previous : previous ? [String(previous)] : [];
  res.setHeader('Set-Cookie', [...list, parts.join('; ')]);
}

// The visitor's address, for rate limits. Visitors can send these headers themselves, so only what
// our own proxies wrote counts: Cloudflare's CF-Connecting-IP (Cloudflare replaces whatever the
// visitor sent), or else the last X-Forwarded-For entry, the one the proxy in front of us added.
// The entries before it are whatever the visitor claimed.
export function clientIp(req, { trustProxy = false, cloudflare = false } = {}) {
  let ip = cloudflare ? String(req.headers['cf-connecting-ip'] || '').trim() : '';
  if (!net.isIP(ip) && trustProxy) ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  if (!net.isIP(ip)) ip = req.socket.remoteAddress || '';
  return net.isIP(ip) ? addressGroup(ip) : 'unknown';
}

// IPv6 visitors usually get a whole /64 block of addresses to pick from, so they're counted by block.
function addressGroup(ip) {
  if (net.isIPv4(ip)) return ip;
  const mapped = ip.match(/^::ffff:([\d.]+)$/i);
  if (mapped && net.isIPv4(mapped[1])) return mapped[1];
  const [head, tail] = ip.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const parts = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return `${parts.slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':')}::/64`;
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

export function createStatic(rootDir) {
  const root = path.resolve(rootDir);
  return async function serveStatic(req, res, pathname) {
    let relative;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      return false;
    }
    if (relative.includes('\0')) return false;
    const file = path.join(root, relative);
    // index.html is a template; the app renders it with page metadata instead.
    if (!file.startsWith(root + path.sep) || path.basename(file) === 'index.html') return false;
    let stat;
    try {
      stat = await fsp.stat(file);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;

    const modified = stat.mtime.toUTCString();
    const headers = {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Last-Modified': modified,
      'Cache-Control': 'no-cache',
    };
    if (req.headers['if-modified-since'] === modified) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    fs.createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
    return true;
  };
}
