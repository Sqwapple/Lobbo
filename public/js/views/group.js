// One group: details, squad, join requests, the Discord party panel and live chat.
import { html, cx } from '../html.js';
import { icon, discordIcon } from '../icons.js';
import { api } from '../api.js';
import { state, on, mergeDetail } from '../store.js';
import { registerActions } from '../actions.js';
import { ago, clock, whenLong, isNow } from '../format.js';
import {
  patch, setTitle, label, gameTile, gameColor, avatar, verifiedBadge, supporterBadge, repBadge, whenBadge, statusPill,
  groupTags, joinInfo, isBoosted, toast, busy, shareGroup, downloadCalendar, appName,
} from '../ui.js';
import { confirmDialog, openReport, openEditGroup, askDiscordHandle, openInviteFor } from '../dialogs.js';

let page = null; // the mounted group page, so actions can reach its data

const IN_PARTY = ['host', 'member', 'alumni'];

const activeCheck = (g) => {
  const check = g.readyCheck;
  return check && !check.doneAt && check.expiresAt > Date.now() ? check : null;
};

const discordLink = (id) => `/auth/discord?next=${encodeURIComponent(`/g/${id}`)}`;

// ---- Sections ------------------------------------------------------------------

function headHtml(g) {
  const host = g.members.find((m) => m.id === g.hostId);
  return html`<a class="back" href="/">${icon('back')}All groups</a>
    <div class="ghead">
      <div class="ghead-band">
        ${gameTile(g.game.id, g.game.name, 'sm')}
        <span class="ghead-game">${g.game.name}</span>
        <div class="ghead-share">
          ${IN_PARTY.includes(g.role) ? html`<a class="btn btn-sm show-narrow" href="#g-chat">${icon('chat')}Chat</a>` : ''}
          <button type="button" class="btn btn-sm" data-action="share-group" data-fk="share">${icon('share')}Share</button>
        </div>
      </div>
      <div class="ghead-body">
        <h1>${g.activity}</h1>
        <div class="ghead-meta">
          ${statusPill(g)}${isBoosted(g) ? html`<span class="status status-boost">${icon('bolt')}Boosted</span>` : ''}${whenBadge(g.startAt)}
          ${host ? html`<span class="muted">Hosted by <a href="/u/${host.id}">${host.gamertag}</a></span>` : ''}
        </div>
      </div>
    </div>`;
}

function readyCheckHtml(g) {
  const check = activeCheck(g);
  if (!check) return '';
  const ready = g.members.filter((m) => check.responses[m.id] === true).length;
  const mine = check.responses[state.me?.id];
  return html`<div class="ready" role="status">
    <div class="ready-head"><strong>${icon('check')}Ready check</strong><span class="countdown" data-until="${check.expiresAt}">${Math.max(0, Math.ceil((check.expiresAt - Date.now()) / 1000))}s</span></div>
    <div class="ready-bar"><span style="width:${Math.round((ready / g.members.length) * 100)}%"></span></div>
    <p class="muted small">${ready} of ${g.members.length} ready</p>
    ${mine === true
      ? html`<p class="ok">${icon('check')}You’re ready!</p>`
      : html`<div class="row"><button type="button" class="btn btn-primary" data-action="ready" data-value="1" data-fk="ready-yes">I’m ready</button><button type="button" class="btn btn-ghost" data-action="ready" data-value="0" data-fk="ready-no">Not yet</button></div>`}
  </div>`;
}

// Supporter perk. Everyone else gets the same button, which explains how to unlock it.
function boostButton(g) {
  if (!state.config.supporterPerks || g.members.length >= g.size) return '';
  const me = state.me;
  if (!me?.supporter) {
    return html`<button type="button" class="btn btn-ghost" data-action="open-support" data-fk="boost" title="A ${appName()} Supporter perk">${icon('bolt')}Boost</button>`;
  }
  const boosted = isBoosted(g);
  const waiting = !boosted && me.boostReadyAt > Date.now();
  const title = boosted ? 'At the top of the board' : waiting ? `Your next boost is ready at ${clock(me.boostReadyAt)}` : 'Pin this group to the top of the board for an hour';
  return html`<button type="button" class="btn btn-ghost" data-action="boost" data-fk="boost" title="${title}" ${boosted || waiting ? 'disabled' : ''}>${icon('bolt')}${boosted ? 'Boosted' : 'Boost'}</button>`;
}

function actionsHtml(g) {
  const info = joinInfo(g);
  if (g.status === 'closed') {
    return html`<div class="callout">${icon('flag')}<div><strong>This session has ended.</strong><span>${IN_PARTY.includes(g.role) ? 'GG! Commend the teammates who made it fun.' : 'Find another group or start your own.'}</span></div></div>
      <div class="row"><button type="button" class="btn btn-primary" data-action="quick-match" data-game="${g.game.id}">${icon('bolt')}Quick Match</button><a class="btn btn-ghost" href="/create?game=${g.game.id}">Create a group</a></div>`;
  }
  if (g.role === 'host') {
    const launched = Boolean(g.launchedAt);
    const enough = g.members.length >= 2;
    return html`<div class="host-bar">
        ${launched ? '' : html`<button type="button" class="btn btn-primary" data-action="launch" data-fk="launch" ${enough ? '' : 'disabled'}>${icon('rocket')}Launch party${g.members.length < g.size ? ` (${g.members.length}/${g.size})` : ''}</button>`}
        ${g.members.length < g.size ? html`<button type="button" class="btn" data-action="invite-players" data-fk="invite">${icon('user-plus')}Invite players</button>` : ''}
        <button type="button" class="btn btn-ghost" data-action="ready-check" data-fk="ready-check" ${enough && !activeCheck(g) ? '' : 'disabled'}>${icon('check')}Ready check</button>
        ${boostButton(g)}
        <button type="button" class="btn btn-ghost" data-action="edit-group" data-fk="edit">${icon('edit')}Edit</button>
        ${g.startAt && !isNow(g.startAt) ? html`<button type="button" class="btn btn-ghost" data-action="add-calendar" data-fk="cal">${icon('calendar')}Calendar</button>` : ''}
        <button type="button" class="btn btn-danger-ghost" data-action="end-group" data-fk="end">End session</button>
      </div>
      ${launched
        ? html`<p class="hint">The party is live. ${g.members.length < g.size ? 'New players who join are added to it automatically.' : ''}</p>`
        : html`<p class="hint">${g.autoLaunch ? 'The party launches by itself when the group fills.' : 'Launch whenever your squad is ready.'}${state.config.discordParties ? ' Launching creates a private Discord channel for everyone.' : ''}</p>`}
      ${readyCheckHtml(g)}`;
  }
  if (g.role === 'member') {
    return html`${readyCheckHtml(g)}
      <div class="callout callout-ok">${icon('check')}<div><strong>You’re in the squad.</strong><span>${g.launchedAt ? 'The party is live. Have fun!' : `Waiting for ${g.size - g.members.length > 0 ? `${g.size - g.members.length} more player${g.size - g.members.length === 1 ? '' : 's'}` : 'the host to launch'}.`}</span></div></div>
      <div class="row">
        ${g.startAt && !isNow(g.startAt) ? html`<button type="button" class="btn btn-ghost" data-action="add-calendar" data-fk="cal">${icon('calendar')}Add to calendar</button>` : ''}
        <button type="button" class="btn btn-danger-ghost" data-action="leave" data-fk="leave">Leave group</button>
      </div>`;
  }
  if (g.role === 'pending') {
    return html`<div class="callout callout-wait">${icon('clock')}<div><strong>Request sent</strong><span>Waiting for the host to let you in. We’ll notify you.</span></div></div>
      <button type="button" class="btn btn-ghost" data-action="leave" data-fk="leave">Cancel request</button>`;
  }
  if (g.role === 'invited' && !info.blocked) {
    const by = g.invite?.by;
    return html`<div class="callout callout-invite">${by ? avatar(by, 'md') : icon('user-plus')}<div><strong>${by ? `${by.gamertag} invited you` : 'You’re invited'}</strong><span>No need to wait for approval. Jump in if you’re free.</span></div></div>
      <div class="row">
        <button type="button" class="btn btn-primary btn-lg" data-action="join" data-id="${g.id}" data-fk="join">${icon('plus')}Join group</button>
        <button type="button" class="btn btn-ghost btn-lg" data-action="decline-invite" data-fk="decline-invite">No thanks</button>
      </div>`;
  }
  if (info.blocked) {
    return html`<div class="callout callout-warn">${icon('lock')}<div><strong>${info.blocked}</strong><span>${info.reason || ''}</span></div></div>
      ${info.blocked === 'Full' ? html`<button type="button" class="btn btn-primary" data-action="quick-match" data-game="${g.game.id}">${icon('bolt')}Quick Match instead</button>` : ''}
      ${info.fix ? html`<a class="btn btn-ghost" href="/profile">Update your profile</a>` : ''}`;
  }
  if (info.action === 'request') {
    return html`<form class="join-form">
      <label class="field"><span>Message to the host <em>(optional)</em></span><input name="note" maxlength="140" autocomplete="off" placeholder="e.g. Diamond support main, have a mic"></label>
      <button type="button" class="btn btn-primary btn-lg btn-block" data-action="join" data-id="${g.id}" data-fk="join">${icon('plus')}Request to join</button>
      <p class="hint">The host reviews requests before you’re added.</p>
    </form>`;
  }
  return html`<button type="button" class="btn btn-primary btn-lg btn-block" data-action="join" data-id="${g.id}" data-fk="join">${icon('plus')}Join group</button>
    <p class="hint">${g.launchedAt ? 'This party is already playing and needs more players.' : 'Instant join, no approval needed.'}</p>`;
}

function contactRow(member, contact) {
  return html`<li class="contact-row">
    ${avatar(member, 'sm')}
    <strong class="contact-name">${member.gamertag}</strong>
    ${contact?.discord
      ? html`<button type="button" class="contact-line contact-discord" data-action="copy" data-copy="${contact.discord}" data-what="Discord username" title="Copy Discord username">${discordIcon()}<span>${contact.discord}</span>${icon('copy')}</button>`
      : html`<span class="muted small">Discord not shared yet</span>`}
  </li>`;
}

function discordStateHtml(g) {
  const d = g.discord;
  const me = state.me;
  if (!d?.enabled) return '';
  const mine = d.members?.[me?.id];
  const linkCta = (text) =>
    state.config.discordLogin && !me?.discord
      ? html`<div class="share-cta"><p>${text}</p><a class="btn btn-discord" href="${discordLink(g.id)}">${discordIcon()}Link Discord</a></div>`
      : '';
  const kind = state.config.discordChannelType === 'text' ? 'text channel' : 'voice channel (with text chat)';

  if (!g.launchedAt) {
    return html`<div class="dstate">${icon('clock')}<div><strong>Discord channel: waiting for launch</strong><span>When the party launches, everyone with Discord linked is added to a private ${kind}.</span></div></div>
      ${linkCta('Link Discord now so you’re added automatically.')}`;
  }
  if (d.status === 'creating' || d.status === 'idle') {
    return html`<div class="dstate"><span class="spinner"></span><div><strong>Creating your Discord channel…</strong><span>Adding the squad to the party server.</span></div></div>`;
  }
  if (d.status === 'error') {
    return html`<div class="callout callout-warn">${icon('alert')}<div><strong>Couldn’t create the Discord channel</strong><span>${d.error}</span></div></div>
      ${g.status !== 'closed' ? html`<button type="button" class="btn btn-ghost" data-action="discord-retry" data-fk="d-retry">${icon('refresh')}Retry</button>` : ''}`;
  }
  if (d.status === 'deleted') return html`<p class="muted">The Discord channel was removed when the session ended.</p>`;
  return html`<div class="dstate dstate-ok">${discordIcon()}<div><strong>Your private Discord channel is ready</strong><span>${mine?.state === 'ok' ? 'You’re in. Jump in and say hi.' : 'Only your squad can see it.'}</span></div></div>
    ${mine?.state === 'ok' ? html`<a class="btn btn-discord btn-block" href="${d.url}" target="_blank" rel="noopener">${discordIcon()}Open in Discord${icon('external')}</a>` : ''}
    ${mine?.state === 'adding' ? html`<p class="hint"><span class="spinner"></span>Adding you to the channel…</p>` : ''}
    ${mine?.state === 'failed'
      ? html`<div class="callout callout-warn">${icon('alert')}<div><strong>We couldn’t add you</strong><span>${mine.error}</span></div></div>
        <button type="button" class="btn btn-ghost" data-action="discord-retry" data-fk="d-retry">${icon('refresh')}Retry</button>`
      : ''}
    ${!mine || mine.state === 'unlinked' ? linkCta('Link Discord to get added to the channel.') : ''}
    ${state.config.discordInviteUrl && mine?.state === 'failed' ? html`<p class="fine">Or join the party server first: <a href="${state.config.discordInviteUrl}" target="_blank" rel="noopener">server invite</a>, then press Retry.</p>` : ''}`;
}

function partyHtml(g) {
  const cfg = state.config;
  if (!IN_PARTY.includes(g.role)) {
    return html`<h2 class="panel-title">${discordIcon()}Party up</h2>
      <p class="muted">${cfg.discordParties
        ? 'When the party launches, the squad gets its own private Discord voice channel. No group DMs or friend requests needed.'
        : 'Squad members share their Discord and player names in the group chat with one click.'}</p>`;
  }
  const contacts = g.contacts || {};
  const me = state.me;
  const shared = g.members.filter((m) => contacts[m.id]?.discord).length;
  const myContact = contacts[me?.id];
  const discordOk = g.discord?.members?.[me?.id]?.state === 'ok';
  const open = g.status !== 'closed';
  return html`<h2 class="panel-title">${discordIcon()}Party up</h2>
    ${discordStateHtml(g)}
    <div class="contacts">
      <div class="contacts-head">
        <h3>Squad Discords <span class="muted">${shared}/${g.members.length} shared</span></h3>
        ${g.role === 'host' && open && g.members.length > 1 && shared < g.members.length ? html`<button type="button" class="link-btn" data-action="ask-contacts" data-fk="ask">Ask everyone to share</button>` : ''}
      </div>
      ${open && !myContact?.discord
        ? html`<div class="share-cta">
            <p>${discordOk ? 'Want to add each other as friends too?' : 'Share your Discord with the squad so you can party up after this.'}</p>
            <button type="button" class="btn btn-discord" data-action="share-contact" data-fk="share-contact">${discordIcon()}Share my Discord</button>
          </div>`
        : ''}
      <ul class="contact-list">${g.members.map((m) => contactRow(m, contacts[m.id]))}</ul>
    </div>`;
}

function membersHtml(g) {
  const me = state.me;
  const isHost = g.role === 'host';
  const check = activeCheck(g);
  const open = g.status !== 'closed';
  const rows = g.members.map((m) => html`<li class="member">
    <a class="member-link" href="/u/${m.id}">
      ${avatar(m)}
      <span class="member-name"><strong>${m.gamertag}</strong>
        <span class="member-badges">${m.id === g.hostId ? html`<span class="pill pill-host">${icon('crown')}Host</span>` : ''}${m.supporter ? supporterBadge() : ''}${m.verified ? verifiedBadge() : ''}${repBadge(m)}</span>
      </span>
    </a>
    ${check ? html`<span class="${cx('ready-dot', check.responses[m.id] === true && 'is-ready', check.responses[m.id] === false && 'is-not')}" title="${check.responses[m.id] === true ? 'Ready' : check.responses[m.id] === false ? 'Not ready' : 'Waiting'}"></span>` : ''}
    <button type="button" class="icon-btn" data-action="copy" data-copy="${m.gamertag}" data-what="Player name" title="Copy player name" aria-label="Copy ${m.gamertag}’s player name">${icon('copy')}</button>
    ${isHost && open && m.id !== me?.id ? html`<button type="button" class="icon-btn icon-btn-danger" data-action="kick" data-user="${m.id}" data-name="${m.gamertag}" title="Remove from group" aria-label="Remove ${m.gamertag}">${icon('x')}</button>` : ''}
  </li>`);
  const empty = open ? Math.max(0, g.size - g.members.length) : 0;
  return html`<h2 class="panel-title">${icon('users')}Squad <span class="muted">${g.members.length}/${g.size}</span></h2>
    <ul class="members">${rows}${Array.from({ length: empty }, () => html`<li class="member member-empty"><span class="avatar avatar-md avatar-empty"></span><span class="muted">Open seat</span></li>`)}</ul>
    ${isHost && g.pending?.length
      ? html`<h3 class="subhead">Join requests <span class="badge badge-hot">${g.pending.length}</span></h3>
        <ul class="requests">${g.pending.map((p) => html`<li class="request">
          ${avatar(p.user)}
          <div class="request-body">
            <a href="/u/${p.user.id}"><strong>${p.user.gamertag}</strong></a>${p.user.supporter ? supporterBadge() : ''}${p.user.verified ? verifiedBadge() : ''}${repBadge(p.user)}
            ${p.note ? html`<p class="request-note">“${p.note}”</p>` : ''}
            <span class="muted small" data-ago="${p.at}">${ago(p.at)}</span>
          </div>
          <div class="request-actions">
            <button type="button" class="btn btn-primary btn-sm" data-action="accept" data-user="${p.user.id}" data-fk="accept-${p.user.id}" ${g.members.length >= g.size ? 'disabled' : ''} title="${g.members.length >= g.size ? 'Your group is full' : 'Add to the squad'}">Accept</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="decline" data-user="${p.user.id}" data-fk="decline-${p.user.id}">Decline</button>
          </div>
        </li>`)}</ul>`
      : ''}
    ${isHost && open && g.invites?.length
      ? html`<h3 class="subhead">Invited <span class="muted">waiting for a reply</span></h3>
        <ul class="invites">${g.invites.map((i) => html`<li class="invite-row">
          ${avatar(i.user, 'sm')}
          <span class="invite-text"><strong>${i.user.gamertag}</strong><small class="muted" data-ago="${i.at}">${ago(i.at)}</small></span>
          <button type="button" class="icon-btn" data-action="cancel-invite" data-user="${i.user.id}" title="Cancel invite" aria-label="Cancel ${i.user.gamertag}’s invite">${icon('x')}</button>
        </li>`)}</ul>`
      : ''}`;
}

function infoHtml(g) {
  return html`<h2 class="panel-title">${icon('info')}About this group</h2>
    ${g.description ? html`<p class="desc">${g.description}</p>` : ''}
    <dl class="facts">
      <div><dt>When</dt><dd>${whenLong(g.startAt)}</dd></div>
      <div><dt>Platforms</dt><dd>${g.platforms.length ? g.platforms.map((p) => label('platforms', p)).join(', ') : 'Any'}</dd></div>
      <div><dt>Mic</dt><dd>${g.mic ? 'Required' : 'Optional'}</dd></div>
      <div><dt>Region</dt><dd>${label('regions', g.region)}</dd></div>
      <div><dt>Language</dt><dd>${label('languages', g.language)}</dd></div>
      <div><dt>Skill</dt><dd>${label('skills', g.skill)}</dd></div>
      <div><dt>Joining</dt><dd>${g.joinMode === 'open' ? 'Instant join' : 'Host approves requests'}</dd></div>
      ${g.adult ? html`<div><dt>Age</dt><dd>18+ only</dd></div>` : ''}
    </dl>
    ${groupTags({ ...g, mic: false, platforms: [], region: 'any', language: 'any', skill: 'any', joinMode: 'open' }, 12)}
    <p class="muted small">Posted <span data-ago="${g.createdAt}">${ago(g.createdAt)}</span> · <button type="button" class="link-btn" data-action="report" data-group="${g.id}">Report group</button></p>`;
}

function commendHtml(g) {
  if (!g.launchedAt || !IN_PARTY.includes(g.role)) return '';
  const me = state.me;
  const mates = (g.partyIds || []).filter((id) => id !== me?.id).map((id) => g.people?.[id]).filter(Boolean);
  if (!mates.length) return '';
  return html`<h2 class="panel-title">${icon('star')}Commend your squad</h2>
    <p class="muted">Good teammates rise to the top. Commends show on profiles.</p>
    <ul class="commends">${mates.map((p) => {
      const given = g.commended?.[p.id];
      return html`<li class="commend-row">
        ${avatar(p, 'sm')}<strong>${p.gamertag}</strong>
        ${given
          ? html`<span class="pill pill-ok">${icon('check')}${label('commends', given)}</span>`
          : html`<div class="chips">${state.catalog.commends.map(([key, text, iconName]) => html`<button type="button" class="chip" data-action="commend" data-user="${p.id}" data-kind="${key}" data-fk="commend-${p.id}-${key}">${icon(iconName)}${text}</button>`)}</div>`}
      </li>`;
    })}</ul>`;
}

// ---- Chat ----------------------------------------------------------------------

function messageHtml(m, g) {
  if (m.kind === 'system') {
    return html`<li class="msg msg-system" data-id="${m.id}"><span>${m.text}</span><time>${clock(m.at)}</time></li>`;
  }
  if (state.me?.blocked?.includes(m.userId)) {
    return html`<li class="msg msg-system" data-id="${m.id}"><span>Message from a blocked player hidden.</span></li>`;
  }
  const person = g.people?.[m.userId];
  const mine = m.userId === state.me?.id;
  const meta = html`<div class="msg-meta"><strong>${person?.gamertag || 'Unknown player'}</strong>${person?.supporter ? supporterBadge() : ''}${m.userId === g.hostId ? icon('crown', 'icon-crown') : ''}<time>${clock(m.at)}</time></div>`;
  if (m.kind === 'contact') {
    return html`<li class="${cx('msg', 'msg-contact', mine && 'msg-mine')}" data-id="${m.id}">
      ${avatar(person, 'sm')}
      <div class="msg-body">${meta}
        <div class="contact-card">
          <span class="contact-card-title">${mine ? 'You shared your contact' : 'Shared their contact'}</span>
          ${m.contact.gamertag ? html`<button type="button" class="contact-line" data-action="copy" data-copy="${m.contact.gamertag}" data-what="Player name">${icon('gamepad')}<span>${m.contact.gamertag}</span>${icon('copy')}</button>` : ''}
          ${m.contact.discord ? html`<button type="button" class="contact-line contact-discord" data-action="copy" data-copy="${m.contact.discord}" data-what="Discord username">${discordIcon()}<span>${m.contact.discord}</span>${icon('copy')}</button>` : ''}
        </div>
      </div>
    </li>`;
  }
  return html`<li class="${cx('msg', mine && 'msg-mine')}" data-id="${m.id}">${avatar(person, 'sm')}<div class="msg-body">${meta}<p>${m.text}</p></div></li>`;
}

function chatShellHtml() {
  return html`<header class="chat-head"><h2 class="panel-title">${icon('chat')}Group chat</h2><div id="chat-tools"></div></header>
    <ol class="chat-log" id="chat-log" aria-live="polite" aria-label="Messages"></ol>
    <form class="chat-form" id="chat-form" autocomplete="off">
      <label class="sr-only" for="chat-input">Message</label>
      <input id="chat-input" name="text" maxlength="500" placeholder="Message your squad…" enterkeyhint="send">
      <button type="submit" class="btn btn-primary" aria-label="Send">${icon('send')}</button>
    </form>`;
}

function chatToolsHtml(g) {
  if (g.status === 'closed' || g.role === 'alumni') return '';
  const shared = g.contacts?.[state.me?.id]?.discord;
  return shared ? '' : html`<button type="button" class="btn btn-discord btn-sm" data-action="share-contact" data-fk="chat-share">${discordIcon()}Share my Discord</button>`;
}

function lockedChatHtml(g) {
  const pending = g.role === 'pending';
  return html`<header class="chat-head"><h2 class="panel-title">${icon('chat')}Group chat</h2></header>
    <div class="chat-locked">
      ${icon('lock')}
      <strong>${pending ? 'You’ll see the chat once you’re in' : 'Join to chat with the squad'}</strong>
      <span class="muted">${pending ? 'The host is reviewing your request.' : `${g.members.length} player${g.members.length === 1 ? '' : 's'} already here.`}</span>
    </div>`;
}

// ---- Page ----------------------------------------------------------------------

export function groupView(main, [id]) {
  const view = { id, data: null, missing: false, chatAttempted: false };
  main.innerHTML = String(html`<div class="gpage"><div class="loading-block"><span class="spinner"></span>Loading group…</div></div>`);
  const root = main.firstElementChild;
  let built = false;

  // Private detail when we're in it, otherwise the live public card, otherwise what we fetched.
  function current() {
    const detail = state.details.get(id);
    if (detail) return detail;
    const listed = state.groups.get(id);
    if (listed) return { ...listed, role: 'none' };
    return view.data ? { ...view.data, role: 'none' } : null;
  }

  async function load() {
    try {
      const data = await api(`/groups/${id}`);
      view.data = data;
      view.missing = false;
      mergeDetail(data);
    } catch (err) {
      if (err.status === 404) view.missing = true;
      else toast({ title: err.message, kind: 'error' });
    }
    render();
  }

  function renderChat(g) {
    const box = root.querySelector('#g-chat');
    if (!IN_PARTY.includes(g.role)) {
      box.dataset.mode = 'locked';
      view.chatAttempted = false;
      patch(box, lockedChatHtml(g));
      return;
    }
    if (!g.chat) {
      if (box.dataset.mode !== 'loading') {
        box.dataset.mode = 'loading';
        box.innerHTML = String(html`<div class="chat-locked"><span class="spinner"></span>Loading chat…</div>`);
      }
      if (!view.chatAttempted) {
        view.chatAttempted = true;
        load();
      }
      return;
    }
    if (box.dataset.mode !== 'ready') {
      box.dataset.mode = 'ready';
      box.innerHTML = String(chatShellHtml());
      const log = box.querySelector('#chat-log');
      log.innerHTML = String(html`${g.chat.map((m) => messageHtml(m, g))}`);
      log.scrollTop = log.scrollHeight;
    }
    const input = box.querySelector('#chat-input');
    const closed = g.status === 'closed' || g.role === 'alumni';
    input.disabled = closed;
    box.querySelector('#chat-form button').disabled = closed;
    input.placeholder = closed ? 'This session has ended' : 'Message your squad…';
    patch(box.querySelector('#chat-tools'), chatToolsHtml(g));
  }

  function render() {
    const g = current();
    if (!g) {
      if (view.missing) {
        setTitle('Group not found');
        root.innerHTML = String(html`<div class="panel center-panel"><h1>This group is gone</h1><p class="muted">It ended or never existed. There are plenty more on the board.</p><div class="row center"><a class="btn btn-primary" href="/">Browse groups</a><button type="button" class="btn btn-ghost" data-action="quick-match">${icon('bolt')}Quick Match</button></div></div>`);
      }
      return;
    }
    if (!built) {
      built = true;
      root.innerHTML = String(html`<header id="g-head" class="gpage-head"></header>
        <div class="gpage-body">
          <div class="gpage-main">
            <section class="panel" id="g-actions"></section>
            <section class="panel" id="g-party"></section>
            <section class="panel" id="g-members"></section>
            <section class="panel" id="g-commend"></section>
            <section class="panel" id="g-info"></section>
          </div>
          <aside class="panel chat" id="g-chat" aria-label="Group chat"></aside>
        </div>`);
    }
    root.style.setProperty('--game', gameColor(g.game.id));
    patch(root.querySelector('#g-head'), headHtml(g));
    patch(root.querySelector('#g-actions'), actionsHtml(g));
    patch(root.querySelector('#g-party'), partyHtml(g));
    patch(root.querySelector('#g-members'), membersHtml(g));
    patch(root.querySelector('#g-commend'), commendHtml(g));
    patch(root.querySelector('#g-info'), infoHtml(g));
    renderChat(g);
    setTitle(`${g.game.name}: ${g.activity}`);
  }

  root.addEventListener('submit', async (event) => {
    const form = event.target;
    if (form.classList.contains('join-form')) {
      event.preventDefault();
      form.querySelector('[data-action="join"]')?.click();
      return;
    }
    if (form.id !== 'chat-form') return;
    event.preventDefault();
    const input = form.elements.text;
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    try {
      await api(`/groups/${id}/chat`, { method: 'POST', body: { text } });
    } catch (err) {
      input.value = text;
      toast({ title: err.message, kind: 'error' });
    }
    input.focus();
  });

  const offs = [
    on(`group:${id}`, () => {
      // Dropped off the board and we're not in it: it closed.
      if (state.ready && view.data && !state.groups.has(id) && !state.details.has(id)) view.data = { ...view.data, status: 'closed' };
      render();
    }),
    on('me', render),
    on(`chat:${id}`, (message) => {
      const box = root.querySelector('#g-chat');
      const log = box?.dataset.mode === 'ready' ? box.querySelector('#chat-log') : null;
      if (!log || log.querySelector(`[data-id="${message.id}"]`)) return;
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
      log.insertAdjacentHTML('beforeend', String(messageHtml(message, current())));
      if (nearBottom || message.userId === state.me?.id) log.scrollTop = log.scrollHeight;
    }),
  ];

  // Ready-check countdown.
  const ticker = setInterval(() => {
    let expired = false;
    for (const el of root.querySelectorAll('[data-until]')) {
      const left = Math.ceil((Number(el.dataset.until) - Date.now()) / 1000);
      el.textContent = `${Math.max(0, left)}s`;
      if (left <= 0) expired = true;
    }
    if (expired) render();
  }, 1000);

  page = { id, current };
  render();
  load();

  return () => {
    offs.forEach((off) => off());
    clearInterval(ticker);
    page = null;
  };
}

// ---- Actions -------------------------------------------------------------------

async function groupCall(path, body) {
  if (!page) return null;
  const data = await api(`/groups/${page.id}/${path}`, { method: 'POST', body });
  return mergeDetail(data);
}

registerActions({
  async leave(el) {
    const g = page?.current();
    if (!g) return;
    if (g.role !== 'pending') {
      const ok = await confirmDialog({
        title: g.role === 'host' ? 'Leave your own group?' : 'Leave this group?',
        body: g.role === 'host' ? 'The next player in the squad becomes the host.' : 'You can rejoin later if there’s still room.',
        confirm: 'Leave',
        danger: true,
      });
      if (!ok) return;
    }
    const data = await busy(el, () => groupCall('leave'));
    if (data) toast({ title: g.role === 'pending' ? 'Request cancelled' : 'You left the group' });
  },
  launch: (el) => busy(el, () => groupCall('launch')),
  async 'end-group'(el) {
    const ok = await confirmDialog({
      title: 'End this session?',
      body: `The group closes for everyone${state.config.discordParties ? ' and its Discord channel is deleted' : ''}.`,
      confirm: 'End session',
      danger: true,
    });
    if (ok) await busy(el, () => groupCall('end'));
  },
  'ready-check': (el) => busy(el, () => groupCall('ready-check')),
  async boost(el) {
    const data = await busy(el, () => groupCall('boost'));
    if (data) toast({ title: 'Boosted to the top of the board for an hour', kind: 'success' });
  },
  ready: (el) => busy(el, () => groupCall('ready', { ready: el.dataset.value === '1' })),
  accept: (el) => busy(el, () => groupCall(`requests/${el.dataset.user}/accept`)),
  decline: (el) => busy(el, () => groupCall(`requests/${el.dataset.user}/decline`)),
  'invite-players'() {
    const g = page?.current();
    if (g) openInviteFor(g);
  },
  'cancel-invite': (el) => busy(el, () => groupCall(`invites/${el.dataset.user}/cancel`)),
  async 'decline-invite'(el) {
    const data = await busy(el, () => groupCall('invite/decline'));
    if (data) toast({ title: 'Invite turned down', body: 'The host gets a heads-up.' });
  },
  async kick(el) {
    const ok = await confirmDialog({ title: `Remove ${el.dataset.name}?`, body: 'They won’t be able to rejoin this group.', confirm: 'Remove', danger: true });
    if (ok) await busy(el, () => groupCall(`members/${el.dataset.user}/kick`));
  },
  async 'share-contact'(el) {
    const me = state.me;
    if (!me) return;
    if (!me.discord && !me.discordHandle && !(await askDiscordHandle())) return;
    const data = await busy(el, () => groupCall('contact'));
    if (data) toast({ title: 'Shared with your squad', kind: 'success' });
  },
  async 'ask-contacts'(el) {
    const data = await busy(el, () => groupCall('ask-contacts'));
    if (data) toast({ title: 'Asked the squad to share their Discord', kind: 'success' });
  },
  'discord-retry': (el) => busy(el, () => groupCall('discord/retry')),
  async commend(el) {
    const data = await busy(el, () => groupCall('commend', { userId: el.dataset.user, kind: el.dataset.kind }));
    if (data) toast({ title: 'Commend sent', kind: 'success' });
  },
  'edit-group'() {
    const g = page?.current();
    if (g) openEditGroup(g);
  },
  'add-calendar'() {
    const g = page?.current();
    if (g?.startAt) downloadCalendar(g);
  },
  'share-group'() {
    const g = page?.current();
    if (g) shareGroup(g);
  },
  report: (el) => openReport({ groupId: el.dataset.group || null, userId: el.dataset.user || null, name: el.dataset.name || '' }),
});
