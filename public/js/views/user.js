// A player's public profile: reputation, what they're hosting, invite, block and report.
import { html } from '../html.js';
import { icon } from '../icons.js';
import { api } from '../api.js';
import { state, setMe } from '../store.js';
import { registerActions } from '../actions.js';
import { monthYear, ago } from '../format.js';
import { setTitle, avatar, verifiedBadge, supporterBadge, groupCard, label, toast, busy } from '../ui.js';
import { confirmDialog } from '../dialogs.js';

let current = null;

export function commendsHtml(commends = {}) {
  const list = state.catalog.commends.map(([key, text, iconName]) => ({ key, text, iconName, count: commends[key] || 0 }));
  const top = Math.max(0, ...list.map((c) => c.count));
  if (!top) return html`<p class="muted">No commends yet. Squadmates give them after playing together.</p>`;
  return html`<ul class="commend-list">${list.map((c) => html`<li>
    <span class="commend-icon" aria-hidden="true">${icon(c.iconName)}</span>
    <span class="commend-name">${c.text}</span>
    <span class="commend-bar"><span style="width:${Math.round((c.count / top) * 100)}%"></span></span>
    <strong>${c.count}</strong>
  </li>`)}</ul>`;
}

export function playerFacts(user) {
  const items = [];
  if (user.platforms?.length) items.push(html`<span class="tag">${icon('gamepad')}${user.platforms.map((p) => label('platforms', p)).join(', ')}</span>`);
  if (user.region && user.region !== 'any') items.push(html`<span class="tag">${icon('globe')}${label('regions', user.region)}</span>`);
  if (user.languages?.length) items.push(html`<span class="tag">${user.languages.map((l) => label('languages', l)).join(', ')}</span>`);
  items.push(html`<span class="tag">${icon('mic')}${user.mic ? 'Has a mic' : 'No mic'}</span>`);
  return html`<div class="tags">${items}</div>`;
}

export function userView(main, [id]) {
  setTitle('Player');
  main.innerHTML = String(html`<section class="page narrow"><div class="loading-block"><span class="spinner"></span>Loading player…</div></section>`);
  let alive = true;

  async function load() {
    try {
      const data = await api(`/users/${encodeURIComponent(id)}`);
      if (alive) render(data);
    } catch (err) {
      if (!alive) return;
      main.innerHTML = String(html`<section class="page narrow"><div class="panel center-panel"><h1>Player not found</h1><p class="muted">${err.status === 404 ? 'This profile doesn’t exist anymore.' : err.message}</p><a class="btn btn-primary" href="/">Back to the board</a></div></section>`);
    }
  }

  function render({ user, hosting, blockedByYou, playedWith, inviteProblem }) {
    setTitle(user.gamertag);
    const isMe = state.me?.id === user.id;
    main.innerHTML = String(html`<section class="page narrow">
      <a class="back" href="/players">${icon('back')}Players</a>
      <div class="panel profile-card">
        ${avatar(user, 'xl')}
        <div class="profile-text">
          <h1>${user.gamertag}${user.supporter ? supporterBadge() : ''}${user.verified ? verifiedBadge() : ''}</h1>
          <p class="profile-meta">${user.online ? html`<span class="online-text">Online now</span>` : ''}<span>${user.verified ? 'Discord linked' : 'Guest player'}</span><span>Joined ${monthYear(user.createdAt)}</span><span>${user.rep} commend${user.rep === 1 ? '' : 's'}</span></p>
          ${user.bio ? html`<p class="bio">${user.bio}</p>` : ''}
          ${playerFacts(user)}
        </div>
        <div class="profile-actions">
          ${isMe
            ? html`<a class="btn btn-ghost" href="/profile">${icon('edit')}Edit profile</a>`
            : html`${state.me && !blockedByYou
                ? html`<button type="button" class="btn btn-primary btn-sm" data-action="invite-player" data-user="${user.id}" data-name="${user.gamertag}" ${inviteProblem ? html`disabled title="${inviteProblem}"` : ''}>${icon('user-plus')}Invite</button>`
                : ''}
              <button type="button" class="btn btn-ghost btn-sm" data-action="copy" data-copy="${user.gamertag}" data-what="Player name">${icon('copy')}Copy name</button>
              ${state.me ? html`<button type="button" class="btn btn-subtle btn-sm" data-action="${blockedByYou ? 'unblock' : 'block'}" data-user="${user.id}" data-name="${user.gamertag}">${blockedByYou ? 'Unblock' : 'Block'}</button>` : ''}
              <button type="button" class="btn btn-subtle btn-sm" data-action="report" data-user="${user.id}" data-name="${user.gamertag}">${icon('flag')}Report</button>`}
        </div>
      </div>
      ${playedWith
        ? html`<p class="played-with">${icon('history')}<span>You played <b>${playedWith.game.name}</b> (${playedWith.activity}) together ${ago(playedWith.at)}${playedWith.times > 1 ? `, and ${playedWith.times} times in all` : ''}.</span></p>`
        : ''}
      ${inviteProblem && !isMe && state.me && !blockedByYou ? html`<p class="hint">${icon('info')}${inviteProblem}</p>` : ''}
      <section class="panel"><h2 class="panel-title">${icon('star')}Commends</h2>${commendsHtml(user.commends)}</section>
      ${hosting.length ? html`<h2 class="section-title">Hosting now</h2><div class="grid">${hosting.map((g) => groupCard(g))}</div>` : ''}
    </section>`);
  }

  current = { reload: load };
  load();
  return () => {
    alive = false;
    current = null;
  };
}

registerActions({
  async block(el) {
    const ok = await confirmDialog({
      title: `Block ${el.dataset.name}?`,
      body: 'You won’t see their groups or messages, and you can’t end up in the same group.',
      confirm: 'Block',
      danger: true,
    });
    if (!ok) return;
    const result = await busy(el, () => api(`/users/${el.dataset.user}/block`, { method: 'POST' }));
    if (!result) return;
    setMe(result.me);
    toast({ title: `${el.dataset.name} is blocked` });
    current?.reload();
  },
  async unblock(el) {
    const result = await busy(el, () => api(`/users/${el.dataset.user}/unblock`, { method: 'POST' }));
    if (!result) return;
    setMe(result.me);
    toast({ title: `${el.dataset.name || 'Player'} is unblocked` });
    current?.reload();
  },
});
