// Turns a launched group into a private Discord channel and keeps it in sync:
// adds everyone to the hub server, grants late joiners access, removes leavers,
// and deletes the channel when the session ends.
import { config } from './config.js';
import { HttpError } from './lib/http.js';
import * as discord from './discord.js';

const escapeMarkdown = (text) => String(text).replace(/([\\*_~`|>])/g, '\\$1');

export function createParty({ store, auth, publish, system }) {
  const enabled = config.discord.botEnabled;
  const users = store.data.users;

  const log = (what, err) => console.warn(`[discord] ${what}: ${err.message}${err.code ? ` (code ${err.code})` : ''}`);

  async function addToServer(user) {
    if (!user?.discord) return { state: 'unlinked' };
    try {
      await discord.addGuildMember(user.discord.id, await auth.discordAccessToken(user));
      return { state: 'ok' };
    } catch (err) {
      log(`adding ${user.discord.username} to the server failed`, err);
      return { state: 'failed', error: discord.describeError(err) };
    }
  }

  async function launch(group) {
    if (!enabled || group.closedAt) return;
    if (group.discord && group.discord.status !== 'error') return;
    group.discord = { status: 'creating', members: {}, channelId: null, url: null, error: null };
    publish(group);

    const linked = [];
    for (const id of [...group.memberIds]) {
      const result = await addToServer(users[id]);
      group.discord.members[id] = result;
      if (result.state === 'ok') linked.push(users[id]);
    }

    try {
      const channel = await discord.createPartyChannel({
        name: channelName(group),
        topic: `${group.gameName} — ${group.activity} · ${config.publicUrl}/g/${group.id}`,
        memberIds: linked.map((user) => user.discord.id),
        reason: `${config.appName} party ${group.id}`,
      });
      Object.assign(group.discord, { status: 'ready', channelId: channel.id, url: discord.channelUrl(channel.id), createdAt: Date.now() });
      await discord.sendMessage(channel.id, welcomeMessage(group, linked)).catch((err) => log('welcome message failed', err));
      system(group, linked.length
        ? 'Your private Discord channel is ready. Hit “Open in Discord”.'
        : 'The Discord channel is ready, but nobody could be added yet. Link Discord and press Retry.');

      // The squad may have changed while we were talking to Discord.
      for (const user of linked) if (!group.memberIds.includes(user.id)) await revoke(group, user);
      for (const id of group.memberIds) if (!group.discord.members[id]) await syncMember(group, users[id]);
    } catch (err) {
      log('creating the party channel failed', err);
      Object.assign(group.discord, { status: 'error', error: discord.describeError(err) });
      system(group, err.busy
        ? 'Discord is busy right now, so the channel isn’t ready. Press Retry in a few minutes, or share your Discord in this chat.'
        : 'Couldn’t set up the Discord channel. Share your Discord in this chat instead, or press Retry.');
    }

    if (group.closedAt) await close(group); // ended while the channel was being made
    publish(group);
  }

  // Gives one player access to an existing party channel (late joiners and retries).
  async function syncMember(group, user) {
    if (!enabled || !user || group.closedAt || group.discord?.status !== 'ready') return;
    if (!user.discord) {
      group.discord.members[user.id] = { state: 'unlinked' };
      publish(group);
      return;
    }
    group.discord.members[user.id] = { state: 'adding' };
    publish(group);

    let result = await addToServer(user);
    if (result.state === 'ok') {
      try {
        await discord.grantAccess(group.discord.channelId, user.discord.id);
        await discord
          .sendMessage(group.discord.channelId, {
            content: `👋 <@${user.discord.id}> (**${escapeMarkdown(user.gamertag)}**) joined the party.`,
            allowed_mentions: { users: [user.discord.id] },
          })
          .catch((err) => log('join message failed', err));
      } catch (err) {
        log('granting channel access failed', err);
        result = { state: 'failed', error: discord.describeError(err) };
      }
    }
    if (!group.discord?.channelId) return;
    if (!group.memberIds.includes(user.id)) {
      await revoke(group, user); // they left while we were adding them
    } else {
      group.discord.members[user.id] = result;
    }
    publish(group);
  }

  async function revoke(group, user) {
    if (group.discord) delete group.discord.members[user.id];
    if (!group.discord?.channelId || !user?.discord) return;
    await discord.revokeAccess(group.discord.channelId, user.discord.id).catch((err) => log('removing channel access failed', err));
  }

  function removeMember(group, user) {
    if (enabled && group.discord) revoke(group, user);
  }

  async function close(group) {
    if (!enabled || !group.discord?.channelId) return;
    const channelId = group.discord.channelId;
    Object.assign(group.discord, { status: 'deleted', channelId: null, url: null });
    try {
      await discord.deleteChannel(channelId);
    } catch (err) {
      log('deleting the party channel failed', err);
      group.discord.orphanId = channelId; // retried by the sweeper
    }
    store.save();
  }

  async function retry(group, user) {
    if (!enabled) throw new HttpError(400, 'Discord parties aren’t set up on this site.');
    if (group.closedAt) throw new HttpError(410, 'This group has ended.');
    if (!group.launchedAt) throw new HttpError(400, 'The party hasn’t launched yet.');
    if (!group.discord || group.discord.status === 'error') return launch(group);
    if (group.discord.status === 'ready') return syncMember(group, user);
  }

  // A restart that lost Lobbo's data (the free hosting plan does this when it sleeps)
  // would leave party channels behind forever, so old untracked ones get deleted.
  async function cleanup(groups) {
    if (!enabled) return 0;
    const active = new Set(groups.map((g) => g.discord?.channelId).filter(Boolean));
    try {
      const removed = await discord.deleteStaleChannels(active, (config.sessionHours + 1) * 3600_000);
      if (removed) console.log(`[discord] Removed ${removed} leftover party channel${removed === 1 ? '' : 's'}.`);
      return removed;
    } catch (err) {
      log('cleaning up leftover party channels failed', err);
      return 0;
    }
  }

  let sweeping = false;
  async function sweep(groups) {
    if (!enabled || sweeping) return;
    sweeping = true;
    try {
      for (const group of groups) {
        if (!group.discord?.orphanId) continue;
        try {
          await discord.deleteChannel(group.discord.orphanId);
          delete group.discord.orphanId;
          store.save();
        } catch (err) {
          log('retrying a channel delete failed', err);
        }
      }
    } finally {
      sweeping = false;
    }
  }

  function channelName(group) {
    if (config.discord.channelType === 'text') {
      const slug = `${group.gameName} ${group.activity}`
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
      return `${slug || 'party'}-${group.id.slice(0, 4).toLowerCase()}`;
    }
    return `🎮 ${group.gameName} · ${group.activity}`.slice(0, 95);
  }

  function welcomeMessage(group, linked) {
    const members = group.memberIds.map((id) => users[id]).filter(Boolean);
    const startAt = group.startAt ? Math.floor(group.startAt / 1000) : null;
    const squad = members.map((user) =>
      `${user.id === group.hostId ? '👑' : '•'} **${escapeMarkdown(user.gamertag)}**${user.discord ? ` — <@${user.discord.id}>` : ' — not on Discord yet'}`);
    return {
      content: `${linked.map((user) => `<@${user.discord.id}>`).join(' ')} your party is ready! ${config.discord.channelType === 'voice' ? 'Hop in voice when you’re set. 🎮' : 'Say hi and party up. 🎮'}`,
      allowed_mentions: { users: linked.map((user) => user.discord.id) },
      embeds: [
        {
          title: `${group.gameName} — ${group.activity}`.slice(0, 256),
          url: `${config.publicUrl}/g/${group.id}`,
          color: 0xff5b35,
          description: [group.description ? `> ${escapeMarkdown(group.description).replace(/\n/g, '\n> ')}` : '', squad.join('\n')]
            .filter(Boolean)
            .join('\n\n')
            .slice(0, 4000),
          fields: [
            { name: 'Starts', value: startAt ? `<t:${startAt}:F> (<t:${startAt}:R>)` : 'Now', inline: true },
            { name: 'Player names', value: members.map((user) => `\`${user.gamertag}\``).join(' ').slice(0, 1024) || '—', inline: true },
          ],
          footer: { text: 'This channel is temporary. It’s deleted when the session ends.' },
        },
      ],
    };
  }

  return { enabled, launch, syncMember, removeMember, close, retry, sweep, cleanup };
}
