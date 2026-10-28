import { config } from './config.js';
import { HttpError } from './lib/http.js';
import { rateLimit } from './lib/ratelimit.js';
import { CATALOG } from './catalog.js';

export function registerRoutes(router, { store, auth, groups, moderation }) {
  const signedIn = (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sign in first.');
    return ctx.user;
  };
  const groupFrom = (ctx) => {
    const group = store.data.groups[ctx.params.id];
    if (!group) throw new HttpError(404, 'That group doesn’t exist anymore.');
    return group;
  };
  const detail = (ctx, group) => groups.detailFor(group, ctx.user?.id, { withChat: true });
  // Most group actions share one shape: do the thing, return the fresh group.
  const groupAction = (fn) => async (ctx) => {
    const group = groupFrom(ctx);
    await fn(group, signedIn(ctx), ctx);
    return detail(ctx, group);
  };

  router.get('/api/health', () => ({ ok: true }));

  router.get('/api/bootstrap', (ctx) => ({
    me: ctx.user ? auth.me(ctx.user) : null,
    config: {
      appName: config.appName,
      allowGuests: config.allowGuests,
      discordLogin: config.discord.loginEnabled,
      discordParties: config.discord.botEnabled,
      discordChannelType: config.discord.channelType,
      discordInviteUrl: config.discord.inviteUrl || null,
      demo: config.seedDemo,
      sessionHours: config.sessionHours,
      supportUrl: config.supportUrl || null,
      supporterPerks: Boolean(config.discord.botEnabled && config.discord.supporterRoleId),
    },
    catalog: CATALOG,
  }));

  router.get('/api/events', (ctx) => {
    groups.connect(ctx);
  });

  // ---- Accounts --------------------------------------------------------------

  router.post('/api/auth/guest', (ctx) => {
    const user = auth.guestLogin(ctx, ctx.body);
    groups.refreshUser(user);
    return { me: auth.me(user) };
  });

  router.post('/api/auth/logout', (ctx) => {
    auth.endSession(ctx);
    return { ok: true };
  });

  router.get('/auth/discord', (ctx) => auth.beginDiscordLogin(ctx));

  router.get('/auth/discord/callback', async (ctx) => {
    const user = await auth.finishDiscordLogin(ctx);
    if (!user) return;
    groups.refreshUser(user);
    groups.checkSupporter(user, { force: true }).catch(() => {});
  });

  router.patch('/api/me', (ctx) => {
    const user = auth.updateProfile(signedIn(ctx), ctx.body);
    groups.refreshUser(user);
    return { me: auth.me(user) };
  });

  router.post('/api/me/discord/disconnect', async (ctx) => {
    const user = signedIn(ctx);
    await auth.disconnectDiscord(user);
    groups.refreshUser(user);
    return { me: auth.me(user) };
  });

  // "I just became a supporter": re-check the Discord role right away.
  router.post('/api/me/supporter', async (ctx) => {
    const user = signedIn(ctx);
    rateLimit(`supporter:${user.id}`, 6, 60_000);
    await groups.checkSupporter(user, { force: true });
    return { me: auth.me(user) };
  });

  // "Recently played with": everyone the player was in a launched party with.
  router.get('/api/me/recent', (ctx) => ({ players: groups.recentFor(signedIn(ctx)) }));

  // "For you" beside the board: open groups picked for the player, each with why.
  router.get('/api/me/recommended', (ctx) => ({ picks: groups.recommendFor(signedIn(ctx)) }));

  router.get('/api/players', (ctx) => {
    rateLimit(`search:${ctx.ip}`, 90, 60_000, 'Slow down a little, you’re searching very fast.');
    return { players: groups.searchPlayers(ctx.user, ctx.query.get('q') || '') };
  });

  router.get('/api/users/:id', (ctx) => groups.profile(ctx.params.id, ctx.user));

  router.post('/api/users/:id/block', (ctx) => {
    const user = signedIn(ctx);
    auth.block(user, ctx.params.id);
    return { me: auth.me(user) };
  });

  router.post('/api/users/:id/unblock', (ctx) => {
    const user = signedIn(ctx);
    auth.unblock(user, ctx.params.id);
    return { me: auth.me(user) };
  });

  router.post('/api/reports', (ctx) => {
    const user = signedIn(ctx);
    // Per address too, not just per player: guest accounts are free, and every report pings the reports channel.
    rateLimit(`report-ip:${ctx.ip}`, 20, 3600_000, 'That’s a lot of reports from this connection. Try again later.');
    groups.report(user, ctx.body);
    return { ok: true };
  });

  // ---- Groups ----------------------------------------------------------------

  router.get('/api/groups/:id', (ctx) => detail(ctx, groupFrom(ctx)));

  router.post('/api/groups', (ctx) => detail(ctx, groups.create(signedIn(ctx), ctx.body)));

  router.post('/api/quickmatch', (ctx) => {
    const { group, matched } = groups.quickMatch(signedIn(ctx), ctx.body);
    return { matched, group: detail(ctx, group) };
  });

  router.patch('/api/groups/:id', groupAction((g, user, ctx) => groups.update(g, user, ctx.body)));
  router.post('/api/groups/:id/join', groupAction((g, user, ctx) => groups.join(g, user, ctx.body)));
  router.post('/api/groups/:id/leave', groupAction((g, user) => groups.leave(g, user)));
  router.post('/api/groups/:id/requests/:userId/accept', groupAction((g, user, ctx) => groups.accept(g, user, ctx.params.userId)));
  router.post('/api/groups/:id/requests/:userId/decline', groupAction((g, user, ctx) => groups.decline(g, user, ctx.params.userId)));
  router.post('/api/groups/:id/invite', groupAction((g, user, ctx) => {
    // Every invite notifies someone, so a pile of guest accounts on one connection can't flood a player.
    rateLimit(`invite-ip:${ctx.ip}`, 30, 600_000, 'You’ve sent a lot of invites. Try again in a few minutes.');
    return groups.invite(g, user, ctx.body);
  }));
  router.post('/api/groups/:id/invite/decline', groupAction((g, user) => groups.declineInvite(g, user)));
  router.post('/api/groups/:id/invites/:userId/cancel', groupAction((g, user, ctx) => groups.cancelInvite(g, user, ctx.params.userId)));
  router.post('/api/groups/:id/members/:userId/kick', groupAction((g, user, ctx) => groups.kick(g, user, ctx.params.userId)));
  router.post('/api/groups/:id/launch', groupAction((g, user) => groups.launchByHost(g, user)));
  router.post('/api/groups/:id/end', groupAction((g, user) => groups.end(g, user)));
  router.post('/api/groups/:id/ready-check', groupAction((g, user) => groups.startReadyCheck(g, user)));
  router.post('/api/groups/:id/ready', groupAction((g, user, ctx) => groups.respondReady(g, user, ctx.body.ready)));
  router.post('/api/groups/:id/contact', groupAction((g, user) => groups.shareContact(g, user)));
  router.post('/api/groups/:id/ask-contacts', groupAction((g, user) => groups.askContacts(g, user)));
  router.post('/api/groups/:id/commend', groupAction((g, user, ctx) => groups.commend(g, user, ctx.body)));
  router.post('/api/groups/:id/discord/retry', groupAction((g, user) => groups.retryDiscord(g, user)));
  router.post('/api/groups/:id/boost', groupAction((g, user) => groups.boost(g, user)));

  router.post('/api/groups/:id/chat', (ctx) => {
    groups.postChat(groupFrom(ctx), signedIn(ctx), ctx.body.text);
    return { ok: true };
  });

  // ---- Admin panel -----------------------------------------------------------------

  const admin = (ctx) => {
    const user = signedIn(ctx);
    if (!auth.isAdmin(user)) throw new HttpError(403, 'Admins only.');
    return user;
  };

  router.get('/api/admin/overview', (ctx) => {
    admin(ctx);
    return moderation.overview();
  });

  router.post('/api/admin/discord/check', (ctx) => {
    admin(ctx);
    return moderation.overview({ recheck: true });
  });

  router.get('/api/admin/reports', (ctx) => {
    admin(ctx);
    return { reports: moderation.reports(ctx.query.get('status') || 'open') };
  });

  router.post('/api/admin/reports/:id/resolve', (ctx) => {
    moderation.resolveReport(admin(ctx), ctx.params.id, ctx.body);
    return { ok: true };
  });

  router.get('/api/admin/groups', (ctx) => {
    admin(ctx);
    return { groups: moderation.groupList() };
  });

  router.post('/api/admin/groups/:id/close', (ctx) => {
    moderation.closeGroup(admin(ctx), ctx.params.id);
    return { ok: true };
  });

  router.get('/api/admin/users', (ctx) => {
    admin(ctx);
    return { users: moderation.players(ctx.query.get('q') || '') };
  });

  router.post('/api/admin/users/:id/ban', (ctx) => {
    moderation.ban(admin(ctx), ctx.params.id, ctx.body);
    return { ok: true };
  });

  router.post('/api/admin/users/:id/unban', (ctx) => {
    moderation.unban(admin(ctx), ctx.params.id);
    return { ok: true };
  });

  router.get('/api/admin/log', (ctx) => {
    admin(ctx);
    return { log: moderation.log() };
  });

  router.post('/api/admin/webhook/test', async (ctx) => {
    await moderation.testWebhook(admin(ctx));
    return { ok: true };
  });
}
