# Lobbo: find people to play with

A looking-for-group site for PC, console and mobile players. Post what you're playing and let the empty seats fill up, or grab a seat in someone else's group. Nothing to install: it runs in any browser, from a gaming PC to a phone to the browser on a console. When a group fills up, the bot drops the whole squad into a private Discord voice channel automatically.

The site's name is a single setting, `APP_NAME`. If you change it, also rename the "Lobbo Parties" category in your Discord server to match, because Lobbo finds its party channels by that category name.

## What makes it better than a post board

| | Lobbo | Typical LFG sites/apps |
|---|---|---|
| Install | None. Any browser on PC, phone or console | App download (GamerLink) |
| Platforms | PC, PlayStation, Xbox, Switch, mobile and cloud, with crossplay filters | Often one platform per site |
| Board | Live: groups, seats and chat update instantly | Refresh, re-post, "bump" to stay visible |
| Finding a group | **Find me a group** (Quick Match) joins the best open group, or starts one others land in. **For you**, beside the board, picks open groups from who you've played with, the games you play and well-commended hosts, and says why | Scroll and hope |
| After you match | Private Discord channel made for the squad, or one-click Discord and player-name sharing | Swap tags in comments or DMs |
| Playing again | **Recent group members** (like a "recently played with" list), player search, and invites that skip the approval queue | Add everyone as a friend on every platform |
| Coordination | Group chat, ready check, scheduled sessions in everyone's own time zone, calendar export | Usually none |
| Trust | Approve-to-join, commends/reputation, Discord-verified badges, 18+ and Discord-only groups, block and report | Mostly none |
| Sharing | Group links unfurl with a preview in Discord | Plain links |

Other details:

- Group sizes default to each activity's usual party size, e.g. a Destiny raid is 6.
- Groups that are already playing can backfill: new joiners go straight into the live party.
- Everyone in a launched party lands in each other's **Recent group members** list on the Players page, newest first. Hosts can invite them, or anyone found by name, from the group page. Players choose who may invite them: anyone, only people they've played with, or nobody.
- You get browser notifications and a tab badge when the host accepts you, someone asks to join or invites you, the group fills, or a ready check starts.
- Light and dark themes (it follows the device, and there's a switch in the header). Big focus outlines and plain buttons make it easy to drive with a controller in a console browser.
- There are no ads or trackers, and Discord tags are only shown to your own squad.
- An optional Supporter tier (through Ko-fi) can pay the hosting bill. Its perks are cosmetic or convenience only, never pay-to-win.

## Run it

1. Install [Node.js LTS](https://nodejs.org) (version 20.10 or newer). That's the only requirement. There's no `npm install` because the app has zero dependencies.
2. In this folder:

```bash
npm run demo
```

3. Open http://localhost:3000.

`npm run demo` fills the board with sample players and groups whose hosts accept requests automatically, so you can try every flow by yourself. Use `npm start` for a clean board, `npm run dev` to restart automatically when server files change, and `npm test` to run the test suite.

Without any Discord settings, the site runs in **guest mode**: players pick a player name, chat in the group, and share their Discord with the squad in one click.

## Discord: can it put everyone in a group chat?

**Not as a group DM.** Discord only lets apps create group DMs through an old GameBridge endpoint that is capped at **10 active group DMs for the entire app**. That's fine for a test, but useless for a real site.

**What Lobbo does instead does the same job:**

1. Players click **Continue with Discord**. They approve the `identify` and `guilds.join` permissions once.
2. When a group fills (or the host presses Launch), the bot adds everyone to your **party hub server** using that permission. They don't need an invite.
3. The bot creates a **private voice channel with built-in text chat** that only the squad can see, then @mentions them with the squad list, player names and start time in each player's own time zone.
4. Late joiners are added to the channel, leavers lose access, and the channel is deleted when the host ends the session or after `SESSION_HOURS`.
5. Players who aren't on Discord, or whose add failed (for example because they're already in Discord's maximum number of servers), get a clear message and a **Retry** button. The on-site chat and **Share my Discord** button always work as a fallback.

Discord voice works on PC, phones, and Xbox and PlayStation consoles, so the party channel doubles as party chat whatever people play on.

### Setting it up (about 10 minutes)

1. Create an app at https://discord.com/developers/applications.
2. In **OAuth2**, copy the **Client ID** and **Client Secret**, and add this redirect: `http://localhost:3000/auth/discord/callback` (and later `https://your-domain/auth/discord/callback`).
3. In **Bot**, click **Reset Token** and copy the token. No privileged intents are needed.
4. Make a Discord server to be the party hub, for example "Lobbo". In Discord, turn on **Settings → Advanced → Developer Mode**, then right-click the server and **Copy Server ID**.
5. Copy `.env.example` to `.env` and fill in `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID`.
6. Run `npm start`. The console prints a **bot invite link** with exactly the permissions the bot needs. Open it and add the bot to the hub server. When you restart, the console shows `Party server  <your server name>`.
7. Test it with two Discord accounts in two browsers: create a group of size 2, join it from the other account, and the channel appears.

The bot shows as offline in the member list. That's normal: Lobbo only calls Discord's REST API, so the bot never needs to connect.

To get only Discord sign-in (verified badges, no bot), set just the client ID and secret.

Limits to know about:

- A Discord server holds 500 channels, so one hub supports about 500 parties at once. Channels are deleted when sessions end, and Lobbo makes overflow categories itself (50 channels each).
- Party channels live in categories named "Lobbo Parties". Don't put your own channels in them: Lobbo deletes old channels there that it isn't tracking.
- Set `DISCORD_PARTY_CHANNEL=text` if you'd rather have text channels than voice channels.

## Deploying on Render

`render.yaml` sets everything up as a Render Blueprint.

1. Sign up at https://render.com with your GitHub account.
2. Click **New → Blueprint**, pick this repository, and paste the four `DISCORD_*` values when asked. Render fills in the site's address, a session secret and the proxy setting by itself.
3. When the first deploy finishes, add `https://<your service>.onrender.com/auth/discord/callback` to your Discord app's OAuth2 redirects. The deploy log prints the exact URL.
4. From then on, every push to the branch Render watches redeploys automatically.

**Free plan or Starter.** The Blueprint starts on the free plan. It sleeps after 15 minutes without visitors, and the next visitor waits up to a minute. Its disk isn't kept either, so it forgets accounts and groups whenever it sleeps or redeploys; people just sign in with Discord again. Lobbo keeps it awake while anyone has the site open, and removes Discord channels left over from a reset after a few hours. For always-on with saved data, switch to **Starter** with a disk (about $7.25/month) by following the comments at the top of `render.yaml`.

**Keeping data on the free plan.** Lobbo can keep a copy of everything in a free [Turso](https://turso.tech) database, so accounts, sign-ins, groups and reports survive sleeps and redeploys. It costs nothing and needs no card.

1. Sign up at turso.tech and create a database in a European location.
2. Copy the database URL (it starts with `libsql://`) and create a token for the database.
3. In Render's **Environment** tab, add them as `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`.
4. Keep `SESSION_SECRET` as it is, because saved sign-ins are locked with it.

Lobbo writes at most once every 5 seconds, and only when something changed, so it stays far inside the free plan. On startup it loads the database copy. If the database can't be reached, Lobbo runs from the server's disk and doesn't save to the database until the next restart, so it never writes over good data with an empty board. Turso puts a database to sleep after 10 days with no use; wake it from the Turso dashboard or CLI before starting Lobbo again.

**Custom domain.** Add the domain in Render (Settings → Custom Domains) and point your DNS at it. Then do two more things:

1. Set `PUBLIC_URL` to the domain, for example `https://lobbo.online`, in the service's **Environment** tab.
2. Add `https://<your domain>/auth/discord/callback` to the Discord app's OAuth2 redirects.

With `PUBLIC_URL` set, visitors on the old `*.onrender.com` address are sent to your domain, so everyone signs in on the same address. Discord sign-in only works on the address it returns to.

Other hosts work too. Run `npm start` with `NODE_ENV=production`, `PUBLIC_URL`, `TRUST_PROXY=true`, `SESSION_SECRET`, `DATA_DIR` pointing at a persistent disk, and the `DISCORD_*` values. `TRUST_PROXY=true` takes each visitor's address (used for spam limits) from the last `X-Forwarded-For` entry, which is right for one proxy such as nginx or Caddy in front of the app. If every request comes through Cloudflare, also set `BEHIND_CLOUDFLARE=true`.

Data lives in memory and is saved to `DATA_DIR/db.json`. That's fine for one server process and thousands of players. If you outgrow it, `server/store.js` is the only file that needs to change (Postgres is the natural next step).

So the saved data doesn't grow forever, guests nobody has seen for 30 days are deleted, along with their sign-ins. By then a guest's sign-in has run out, so nobody could get back into the account anyway. Players with Discord linked, banned players, and anyone in an open group (as a member, with a join request or with an invite) are kept. Group chats, reports and the admin log keep what a deleted guest left behind and show **Unknown player** in place of their name.

## Supporters (Ko-fi)

Lobbo can pay for its own hosting with an optional Supporter tier. Supporters get:

- a Supporter heart next to their name,
- a Boost that pins a group they host to the top of the board for an hour, once a day,
- room to host 5 groups at once instead of 3.

Payments never touch Lobbo. Ko-fi (or Patreon) gives supporters a role in your party server, and Lobbo checks for that role.

1. Make a page at https://ko-fi.com and connect a payout method.
2. In your party server, create a role called **Supporter** (Server Settings → Roles).
3. On Ko-fi, turn on **Memberships**, add a tier such as "Lobbo Supporter" at $3/month, and add the Discord role reward: connect your server and pick the Supporter role. Ko-fi's own role has to sit above Supporter in the role list so it can hand the role out.
4. Right-click the Supporter role in Server Settings → Roles → **Copy Role ID**. Put it in `DISCORD_SUPPORTER_ROLE_ID`, and your Ko-fi page in `SUPPORT_URL`, either in `.env` or in Render's **Environment** tab.
5. To try the perks without paying, give yourself the Supporter role in Discord. Then click the heart in Lobbo's header and press **I've subscribed, check again**.

Ko-fi keeps 5% of memberships, plus card fees. Three supporters at $3 a month covers Render's Starter plan.

## Moderation

- Players can block each other (no shared groups, hidden messages) and report players or groups. Reports keep a copy of the relevant chat as evidence.
- **Auto-mod.** Player names, bios, Discord usernames, group posts, join notes and chat messages are checked against `server/blocked-words.txt`. Anything containing a word on the list is turned away with a message asking the player to change it. The check sees through numbers for letters, lookalike letters, repeated letters and spaced-out letters. The file explains how to add words, how to block a word only on its own, and how to always allow an innocent word. Reports and admin notes aren't checked, so people can quote what was said. Each blocked try shows in the admin panel's recent warnings. Five within an hour mute the player for 24 hours: they can still play, but can't post or change any text. The mute is posted to the reports channel and shown on the Players tab.
- **Reports channel.** Make a webhook for a private Discord channel (Channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL) and put the URL in `DISCORD_REPORTS_WEBHOOK`. Every report is posted there straight away, with the reported player, the group and their latest messages, and so is every moderation action. The channel keeps a record even when the free plan forgets its data. The webhook URL works like a password: anyone who has it can post in that channel, so keep it in the server's environment, never in the code.
- **Admin panel** at `/admin`. The owner of the Discord app is an admin automatically once they sign in with Discord. Add more admins by putting their Discord user IDs in `ADMIN_DISCORD_IDS`, comma-separated (in Discord, turn on Developer Mode, then right-click a name and choose Copy User ID). The panel has five tabs:
  - **Overview:** live numbers, whether Discord sign-in, party channels and the reports channel are working, and the server's recent warnings and errors.
  - **Reports:** each report with its evidence. Ban the player, close the group, or mark the report resolved with a note.
  - **Groups:** every open or playing group. Closing one ends it for everyone, tells them a moderator closed it, and deletes its Discord channel.
  - **Players:** everyone, banned players included, searchable by player name, Discord name or ID. Ban or unban from here. A ban signs the player out and removes them from their groups. A Discord-linked account can't sign back in.
  - **Log:** what each admin did and when.
- Inputs are length-limited and stripped of invisible characters. Everything is HTML-escaped on render, and writes are rate-limited and protected against cross-site requests.

## Project layout

```
server/
  index.js      startup and console output
  app.js        HTTP server, security headers, page metadata for link previews
  routes.js     the JSON API
  groups.js     groups, joining, approvals, invites, chat, ready checks, commends, Quick Match,
                recent group members and player search
  admin.js      the admin panel: overview, reports, groups, players and the audit log
  modlog.js     posts reports and moderation actions to the Discord reports channel
  automod.js    turns away slurs in names, bios, group posts and chat, and mutes repeat tries
  blocked-words.txt  the auto-mod's word list (edit this one to add words)
  party.js      turns a launched group into a Discord channel and keeps it in sync
  discord.js    Discord REST + OAuth client
  auth.js       sessions, guest accounts, Sign in with Discord, profiles
  catalog.js    games, activities and default party sizes, regions, tags
  realtime.js   live updates (Server-Sent Events)
  store.js      in-memory data saved to data/db.json
  demo.js       sample data for `npm run demo`
public/         the web app (plain JavaScript modules, no build step)
tests/          API tests, plus a fake Discord API to test the bot flow offline
render.yaml     one-click setup on Render
```

Edit `server/catalog.js` to add games or change activities and party sizes.

## Ideas for next steps

- **Linked game accounts**: Steam, Xbox and PlayStation sign-in, so player names can't be faked and squads can add each other in one click.
- **Web push**, so notifications arrive even when the tab is closed.
- **Discord slash commands** (`/lfg`) so people can post and join from inside the hub server.
- Postgres and multiple server instances for large scale.
