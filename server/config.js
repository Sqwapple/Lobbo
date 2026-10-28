import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

loadDotEnv(path.join(ROOT, '.env'));

const env = (key, fallback = '') => {
  const value = process.env[key];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
};
const bool = (key, fallback) => {
  const value = env(key);
  return value ? /^(1|true|yes|on)$/i.test(value) : fallback;
};
const num = (key, fallback) => {
  const value = env(key);
  return value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback;
};

const port = num('PORT', 3000);
const production = env('NODE_ENV') === 'production';
// Render sets RENDER=true and RENDER_EXTERNAL_URL (the service's https address).
const onRender = Boolean(env('RENDER'));
const dataDir = path.resolve(ROOT, env('DATA_DIR', 'data'));
const publicUrl = env('PUBLIC_URL', env('RENDER_EXTERNAL_URL', `http://localhost:${port}`)).replace(/\/+$/, '');
const supportUrl = env('SUPPORT_URL');
const reportsWebhook = env('DISCORD_REPORTS_WEBHOOK');
const tursoUrl = env('TURSO_DATABASE_URL');
// With PUBLIC_URL set (a custom domain, say), production sends visitors on any other address there.
// "www." doesn't count: hosts redirect between a domain and its www version themselves, and
// redirecting again would bounce people back and forth.
export const bareHost = (host) => String(host || '').toLowerCase().replace(/^www\./, '');
const canonicalHost = (() => {
  if (!production || !env('PUBLIC_URL')) return '';
  try {
    return bareHost(new URL(publicUrl).host);
  } catch {
    return '';
  }
})();

export const config = {
  appName: env('APP_NAME', 'Lobbo'),
  port,
  host: env('HOST', production || onRender ? '0.0.0.0' : '127.0.0.1'),
  publicUrl,
  canonicalHost,
  production,
  secureCookies: publicUrl.startsWith('https://'),
  dataDir,
  trustProxy: bool('TRUST_PROXY', onRender),
  // Render serves every app through Cloudflare, which tells us the visitor's address in a header
  // visitors can't fake. Elsewhere, only turn this on if every request comes through Cloudflare.
  behindCloudflare: bool('BEHIND_CLOUDFLARE', onRender),
  // Where people become supporters, e.g. a Ko-fi page. Only http(s) links are used.
  supportUrl: /^https?:\/\//i.test(supportUrl) ? supportUrl : '',
  allowGuests: bool('ALLOW_GUESTS', true),
  seedDemo: bool('SEED_DEMO', false) || process.argv.includes('--demo'),
  rateLimits: bool('RATE_LIMITS', true),
  sessionHours: num('SESSION_HOURS', 6),
  sessionSecret: env('SESSION_SECRET') || loadOrCreateSecret(dataDir),
  adminDiscordIds: env('ADMIN_DISCORD_IDS').split(',').map((id) => id.trim()).filter(Boolean),
  // A Discord channel webhook that receives every report and moderation action.
  reportsWebhook: /^https?:\/\//i.test(reportsWebhook) ? reportsWebhook : '',
  // A Turso database that keeps a copy of everything, for hosts that wipe their disk on restart.
  turso: /^(libsql|https?):\/\//i.test(tursoUrl) && env('TURSO_AUTH_TOKEN') ? { url: tursoUrl, token: env('TURSO_AUTH_TOKEN') } : null,
  discord: {
    clientId: env('DISCORD_CLIENT_ID'),
    clientSecret: env('DISCORD_CLIENT_SECRET'),
    botToken: env('DISCORD_BOT_TOKEN'),
    guildId: env('DISCORD_GUILD_ID'),
    categoryId: env('DISCORD_CATEGORY_ID'),
    channelType: env('DISCORD_PARTY_CHANNEL', 'voice') === 'text' ? 'text' : 'voice',
    inviteUrl: env('DISCORD_INVITE_URL'),
    // The role Ko-fi (or Patreon) gives paying supporters in the party server.
    supporterRoleId: env('DISCORD_SUPPORTER_ROLE_ID'),
    // Filled in at startup: whoever owns the Discord app is an admin here too.
    ownerIds: [],
    // Overridable so the tests can point the app at a fake Discord.
    apiBase: env('DISCORD_API_BASE', 'https://discord.com/api/v10').replace(/\/+$/, ''),
    authorizeUrl: env('DISCORD_AUTHORIZE_URL', 'https://discord.com/oauth2/authorize'),
    redirectUri: `${publicUrl}/auth/discord/callback`,
  },
};

config.discord.loginEnabled = Boolean(config.discord.clientId && config.discord.clientSecret);
config.discord.botEnabled = Boolean(
  config.discord.loginEnabled && config.discord.botToken && config.discord.guildId,
);

// Minimal .env reader so the app needs no dependencies. Real environment variables win.
function loadDotEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    const quoted = value.match(/^(['"])(.*)\1$/);
    value = quoted ? quoted[2] : value.replace(/\s+#.*$/, '');
    process.env[match[1]] = value;
  }
}

function loadOrCreateSecret(dir) {
  const file = path.join(dir, '.secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing) return existing;
  } catch {
    // first run
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
