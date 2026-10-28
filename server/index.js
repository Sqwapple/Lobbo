import { config } from './config.js';
import { startServer } from './app.js';
import * as discord from './discord.js';
import { blockList } from './automod.js';

const app = await startServer();
const d = config.discord;
const localUrl = `http://localhost:${config.port}`;

console.log(`\n  ${config.appName} is running at ${config.publicUrl === localUrl ? `http://localhost:${app.port}` : config.publicUrl}\n`);
console.log(`  Guest accounts     ${config.allowGuests ? 'on' : 'off'}`);
console.log(`  Discord sign-in    ${d.loginEnabled ? 'on' : 'off (set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET)'}`);
console.log(`  Discord parties    ${d.botEnabled ? `on (${d.channelType} channels)` : 'off (also set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID)'}`);
if (d.botEnabled) {
  console.log(`  Supporter perks    ${d.supporterRoleId ? 'on' : 'off (set DISCORD_SUPPORTER_ROLE_ID)'}${d.supporterRoleId && !config.supportUrl ? ', but SUPPORT_URL is empty so nobody can sign up' : ''}`);
}
const saved = app.store.status();
console.log(`  Saved data         ${!saved.remote ? 'this server’s disk only (set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to keep it through restarts)' : saved.ready ? 'Turso database, plus this server’s disk' : 'this server’s disk only, because Turso couldn’t be read (see the error above)'}`);
console.log(`  Reports channel   ${config.reportsWebhook ? 'on (Discord webhook)' : 'off (set DISCORD_REPORTS_WEBHOOK to post reports to Discord)'}`);
const blocked = blockList().entries.length;
console.log(`  Auto-mod           ${blocked ? `on (${blocked} words in server/blocked-words.txt)` : 'off (server/blocked-words.txt is missing or empty)'}`);
if (d.loginEnabled) {
  const admins = [
    d.botToken ? 'the Discord app’s owner' : '',
    config.adminDiscordIds.length ? `${config.adminDiscordIds.length} from ADMIN_DISCORD_IDS` : '',
  ].filter(Boolean).join(' and ');
  console.log(`  Admins             ${admins || 'nobody yet (set ADMIN_DISCORD_IDS)'}. Admin panel: ${config.publicUrl}/admin`);
}
if (config.canonicalHost) console.log(`  Main address       ${config.publicUrl} (other addresses redirect here)`);
if (config.seedDemo) console.log('  Demo data          on (sample players and groups)');

if (d.loginEnabled) console.log(`\n  OAuth redirect URL ${d.redirectUri}\n  (add this exact URL under OAuth2 > Redirects in the Discord developer portal)`);

if (d.botEnabled) {
  const check = await discord.checkBotSetup();
  if (check.ok) {
    console.log(`\n  Party server       ${check.guild.name} (bot: ${check.bot.username}). Discord setup looks good.`);
  } else {
    console.warn('\n  Discord party channels need attention:');
    for (const problem of check.problems) console.warn(`    - ${problem}`);
  }
  console.log(`  Bot invite link    ${discord.botInviteUrl()}`);
} else if (d.clientId || d.botToken || d.guildId) {
  const missing = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID'].filter((key) => !process.env[key]?.trim());
  console.warn(`\n  Discord parties are off until these are set in .env: ${missing.join(', ')}`);
}
console.log('');

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
