// Shared UI pieces: cards, avatars, badges, toasts, the modal and small helpers.
import { html, cx } from './html.js';
import { icon, discordIcon } from './icons.js';
import { state } from './store.js';
import { startText, isNow } from './format.js';

// ---- Document --------------------------------------------------------------

let baseTitle = document.title;
let unseen = 0;
const showTitle = () => {
  document.title = unseen ? `(${unseen}) ${baseTitle}` : baseTitle;
};

// The site's name comes from the server's APP_NAME setting.
export const appName = () => state.config.appName || 'Lobbo';

export function setTitle(text) {
  const app = appName();
  baseTitle = text ? `${text} · ${app}` : `${app}: find people to play with`;
  showTitle();
}

export function bumpUnseen() {
  unseen += 1;
  showTitle();
}

export function clearUnseen() {
  unseen = 0;
  showTitle();
}

// Replaces an element's contents but keeps keyboard/controller focus on the same control,
// so live updates don't throw people off while they navigate with a gamepad.
export function patch(el, content) {
  if (!el) return;
  const active = document.activeElement;
  const key = active && el.contains(active) ? active.dataset.fk || null : null;
  el.innerHTML = String(content ?? '');
  if (key) el.querySelector(`[data-fk="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

export const options = (list, selected) =>
  list.map(([value, text]) => html`<option value="${value}" ${value === selected ? 'selected' : ''}>${text}</option>`);

// ---- Catalog lookups -------------------------------------------------------

export const label = (list, key) => state.catalog[list]?.find((item) => item[0] === key)?.[1] ?? key;
export const gameColor = (id) => state.games.get(id)?.color || '#52525b';

const initials = (name = '') =>
  name.split(/\s+/).filter(Boolean).map((word) => [...word][0]).join('').slice(0, 3).toUpperCase() || '?';

export function gameTile(gameId, name, size = '') {
  const game = state.games.get(gameId);
  let text = game && game.id !== 'other' ? game.short : gameId ? initials(name) : '?';
  if (game?.id === 'other' && name === game.name) text = '+'; // the "Other game" option itself
  return html`<span class="${cx('tile', size && `tile-${size}`, [...text].length > 3 && 'tile-long')}" style="--game:${gameColor(gameId)}" aria-hidden="true">${text}</span>`;
}

// ---- People ----------------------------------------------------------------

const AVATAR_COLORS = ['#e8723a', '#3b82f6', '#16a34a', '#db2777', '#ca8a04', '#0891b2', '#dc2626', '#0d9488', '#65a30d', '#ea580c'];

function hashOf(text) {
  let hash = 0;
  for (const ch of String(text)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return hash;
}

export function avatar(user, size = 'md') {
  if (!user) return html`<span class="${cx('avatar', `avatar-${size}`, 'avatar-empty')}" aria-hidden="true"></span>`;
  if (user.avatar) {
    return html`<img class="${cx('avatar', `avatar-${size}`)}" src="${user.avatar}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  }
  const letters = [...(user.gamertag || '?')].filter((c) => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join('').toUpperCase() || '?';
  return html`<span class="${cx('avatar', `avatar-${size}`)}" style="--avatar:${AVATAR_COLORS[hashOf(user.id) % AVATAR_COLORS.length]}" aria-hidden="true">${letters}</span>`;
}

// An avatar with a dot that shows whether the player has the site open right now.
export const presence = (user, size = 'md') =>
  html`<span class="${cx('presence', user?.online && 'is-online')}" title="${user?.online ? 'Online now' : 'Offline'}">${avatar(user, size)}</span>`;

export const verifiedBadge = () => html`<span class="vbadge" title="Discord linked">${discordIcon()}</span>`;

export const supporterBadge = () => html`<span class="sbadge" title="${appName()} Supporter">${icon('heart')}</span>`;

export const isBoosted = (g) => Boolean(g.boostedUntil && g.boostedUntil > Date.now());

export const repBadge = (user) =>
  user?.rep ? html`<span class="rep" title="${user.rep} commends">${icon('star')}${user.rep}</span>` : '';

// ---- Groups ----------------------------------------------------------------

export function whenBadge(startAt) {
  const now = isNow(startAt);
  return html`<span class="${cx('when', now && 'when-now')}" data-start="${startAt || ''}">${
    now ? html`<span class="pulse" aria-hidden="true"></span>` : icon('clock')
  }<span class="when-text">${startText(startAt)}</span></span>`;
}

export function statusPill(g) {
  const open = g.size - g.members.length;
  if (g.status === 'closed') return html`<span class="status status-closed">Ended</span>`;
  if (g.status === 'launched') return html`<span class="status status-live">${open > 0 ? `Playing · needs ${open}` : 'Playing'}</span>`;
  if (g.status === 'full') return html`<span class="status status-full">Full</span>`;
  return html`<span class="status status-open">${open} seat${open === 1 ? '' : 's'} open</span>`;
}

const PLATFORM_SHORT = { pc: 'PC', ps: 'PS', series: 'Xbox', one: 'Xbox One', switch: 'Switch', mobile: 'Mobile', cloud: 'Cloud' };
const platformText = (list) =>
  list.length >= 3 ? 'Crossplay' : list.map((p) => PLATFORM_SHORT[p] || label('platforms', p)).join(' · ');

export function groupTags(g, max = 6) {
  const items = [];
  if (isBoosted(g)) items.push(html`<span class="tag tag-boost">${icon('bolt')}Boosted</span>`);
  if (g.mic) items.push(html`<span class="tag">${icon('mic')}Mic</span>`);
  if (g.platforms?.length) items.push(html`<span class="tag">${icon('gamepad')}${platformText(g.platforms)}</span>`);
  if (g.region && g.region !== 'any') items.push(html`<span class="tag">${icon('globe')}${label('regions', g.region)}</span>`);
  if (g.language && g.language !== 'any') items.push(html`<span class="tag">${label('languages', g.language)}</span>`);
  if (g.skill && g.skill !== 'any') items.push(html`<span class="tag">${label('skills', g.skill)}</span>`);
  if (g.adult) items.push(html`<span class="tag tag-warn">18+</span>`);
  if (g.discordOnly) items.push(html`<span class="tag tag-discord">${discordIcon()}Discord only</span>`);
  if (g.joinMode === 'approval') items.push(html`<span class="tag">${icon('shield')}Approval</span>`);
  for (const tag of g.tags || []) items.push(html`<span class="tag tag-soft">${tag}</span>`);
  return html`<div class="tags">${items.slice(0, max)}${items.length > max ? html`<span class="tag tag-soft">+${items.length - max}</span>` : ''}</div>`;
}

export function slots(g, max = 6) {
  const shown = g.members.slice(0, max);
  const empty = Math.max(0, Math.min(g.size, max) - shown.length);
  return html`<div class="slots" title="${g.members.length} of ${g.size} players">${shown.map((m) => avatar(m, 'sm'))}${Array.from(
    { length: empty },
    () => html`<span class="slot-empty" aria-hidden="true"></span>`,
  )}<span class="slots-count">${g.members.length}/${g.size}</span></div>`;
}

// What the signed-in player can do with a group, and why not if they can't.
export function joinInfo(g) {
  const me = state.me;
  const role = me ? state.details.get(g.id)?.role : null;
  if (me) {
    if (g.hostId === me.id) return { role: 'host' };
    if (g.members.some((m) => m.id === me.id)) return { role: 'member' };
    if (role === 'pending') return { role: 'pending' };
  }
  if (g.status === 'closed') return { role: 'none', blocked: 'Ended', reason: 'This session has ended.' };
  if (g.members.length >= g.size) return { role: 'none', blocked: 'Full', reason: 'This group is full right now.' };
  if (me) {
    if (g.adult && !me.adult) return { role: 'none', blocked: '18+ only', reason: 'Confirm you’re 18 or older in your profile to join.', fix: true };
    if (g.discordOnly && !me.discord) return { role: 'none', blocked: 'Discord only', reason: 'The host only accepts players with Discord linked.', fix: true };
    if (me.blocked?.includes(g.hostId)) return { role: 'none', blocked: 'Blocked', reason: 'You blocked the host.' };
  }
  // An invite from the host skips the approval queue.
  if (role === 'invited') return { role: 'invited', action: 'join' };
  return { role: 'none', action: g.joinMode === 'approval' ? 'request' : 'join' };
}

export function joinButton(g, info = joinInfo(g)) {
  if (info.role === 'host' || info.role === 'member') {
    return html`<a class="btn btn-ghost btn-sm" href="/g/${g.id}" data-fk="open-${g.id}">Open</a>`;
  }
  if (info.role === 'pending') {
    return html`<a class="btn btn-subtle btn-sm" href="/g/${g.id}" data-fk="open-${g.id}">${icon('clock')}Requested</a>`;
  }
  if (info.blocked) return html`<span class="btn btn-sm btn-disabled" title="${info.reason || ''}">${info.blocked}</span>`;
  return html`<button type="button" class="btn btn-primary btn-sm" data-action="join" data-id="${g.id}" data-fk="join-${g.id}">${
    info.action === 'request' ? 'Request' : 'Join'
  }</button>`;
}

// A group on the board: a band in the game's colour, the details, then a stub with the seats.
export function groupCard(g, { preview = false } = {}) {
  const host = g.members.find((m) => m.id === g.hostId);
  const info = preview ? { role: 'none', action: g.joinMode === 'approval' ? 'request' : 'join' } : joinInfo(g);
  const mine = ['host', 'member', 'pending'].includes(info.role);
  return html`<article class="${cx('gcard', mine && 'gcard-mine', g.status === 'full' && 'gcard-full', isBoosted(g) && 'gcard-boosted')}" style="--game:${gameColor(g.game.id)}">
    ${preview ? '' : html`<a class="gcard-hit" href="/g/${g.id}" data-fk="card-${g.id}" aria-label="${g.game.name}: ${g.activity}. ${g.members.length} of ${g.size} players."></a>`}
    <header class="gcard-band">
      ${gameTile(g.game.id, g.game.name, 'sm')}
      <span class="gcard-game">${g.game.name}</span>
      ${whenBadge(g.startAt)}
    </header>
    <div class="gcard-body">
      <h3 class="gcard-title">${g.activity}</h3>
      ${g.description ? html`<p class="gcard-desc">${g.description}</p>` : ''}
      ${groupTags(g, 5)}
    </div>
    <footer class="gcard-foot">
      ${slots(g, 5)}
      <span class="gcard-host">${host ? html`${icon('crown', 'icon-crown')}<span class="gcard-host-name">${host.gamertag}</span>${host.supporter ? supporterBadge() : ''}${host.verified ? verifiedBadge() : ''}` : ''}</span>
      ${preview ? html`<span class="btn btn-primary btn-sm" aria-hidden="true">${info.action === 'request' ? 'Request' : 'Join'}</span>` : joinButton(g, info)}
    </footer>
  </article>`;
}

// One player in a list: search results, recently played with, the invite picker.
export function playerRow(player, { detail = '', action = '' } = {}) {
  return html`<li class="prow">
    <a class="prow-link" href="/u/${player.id}">
      ${presence(player)}
      <span class="prow-text">
        <strong><span>${player.gamertag}</span>${player.supporter ? supporterBadge() : ''}${player.verified ? verifiedBadge() : ''}${repBadge(player)}</strong>
        ${detail ? html`<small>${detail}</small>` : ''}
      </span>
    </a>
    ${action}
  </li>`;
}

export const inviteButton = (player) =>
  state.me && player.id !== state.me.id
    ? html`<button type="button" class="btn btn-sm" data-action="invite-player" data-user="${player.id}" data-name="${player.gamertag}" data-fk="invite-${player.id}">${icon('user-plus')}Invite</button>`
    : '';

// ---- Feedback --------------------------------------------------------------

const TOAST_ICONS = { error: 'alert', success: 'check', warn: 'info', info: 'bell' };

export function toast({ title, body = '', kind = 'info', action = null, timeout = 5000 }) {
  const root = document.getElementById('toasts');
  if (!root) return;
  let timer;
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML = String(html`<span class="toast-icon">${icon(TOAST_ICONS[kind] || 'bell')}</span>
    <div class="toast-body"><strong>${title}</strong>${body ? html`<span>${body}</span>` : ''}</div>
    ${action
      ? action.href
        ? html`<a class="btn btn-ghost btn-sm toast-action" href="${action.href}">${action.label}</a>`
        : html`<button type="button" class="btn btn-ghost btn-sm toast-action">${action.label}</button>`
      : ''}
    <button type="button" class="toast-close" aria-label="Dismiss">${icon('x')}</button>`);
  const dismiss = () => {
    clearTimeout(timer);
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 180);
  };
  el.querySelector('.toast-close').addEventListener('click', dismiss);
  el.querySelector('.toast-action')?.addEventListener('click', () => {
    action.onClick?.();
    dismiss();
  });
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => {
    timer = setTimeout(dismiss, 2500);
  });
  root.append(el);
  while (root.children.length > 4) root.firstElementChild.remove();
  timer = setTimeout(dismiss, timeout);
}

export const toastError = (err) => toast({ title: err?.message || 'Something went wrong.', kind: 'error' });

// Disables a button while its request runs. Returns undefined if it was already busy.
export async function busy(el, task) {
  if (el?.disabled) return undefined;
  if (el) {
    el.disabled = true;
    el.classList.add('is-busy');
  }
  try {
    return await task();
  } finally {
    if (el) {
      el.disabled = false;
      el.classList.remove('is-busy');
    }
  }
}

export async function copyText(text, what = 'Text') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    if (!copied) {
      toast({ title: `Couldn’t copy. ${what}: ${text}`, kind: 'warn', timeout: 8000 });
      return;
    }
  }
  toast({ title: `${what} copied`, kind: 'success', timeout: 2200 });
}

export async function shareGroup(g) {
  const url = `${location.origin}/g/${g.id}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: `${g.game.name}: ${g.activity} (${g.members.length}/${g.size})`, url });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  copyText(url, 'Group link');
}

export function downloadCalendar(g) {
  const stamp = (ts) => new Date(ts).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const escape = (text) => String(text).replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const url = `${location.origin}/g/${g.id}`;
  const app = appName();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${app}//LFG//EN`,
    'BEGIN:VEVENT',
    `UID:${g.id}@${location.host}`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(g.startAt)}`,
    `DTEND:${stamp(g.startAt + 2 * 3600_000)}`,
    `SUMMARY:${escape(`${g.game.name}: ${g.activity}`)}`,
    `DESCRIPTION:${escape(`${g.description ? `${g.description}\n\n` : ''}${url}`)}`,
    `URL:${url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
  link.download = `${g.game.name} ${g.activity}.ics`.replace(/[^\w.-]+/g, '-');
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function maybeAskNotifications() {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  try {
    if (localStorage.getItem('lobbo.askedNotify')) return;
    localStorage.setItem('lobbo.askedNotify', '1');
  } catch {
    // private mode: just ask
  }
  toast({
    title: 'Want a heads-up?',
    body: 'Turn on notifications and we’ll ping you when your squad fills or the host lets you in.',
    timeout: 12_000,
    action: { label: 'Turn on', onClick: () => Notification.requestPermission().catch(() => {}) },
  });
}

// ---- Modal -----------------------------------------------------------------

let onModalClose = null;
const modalEl = () => document.getElementById('modal');

export const modalHead = (title, iconName = '') =>
  html`<header class="modal-head"><h2>${iconName ? icon(iconName) : ''}${title}</h2><button type="button" class="icon-btn modal-x" data-action="close-modal" aria-label="Close">${icon('x')}</button></header>`;

export function openModal(content, { onClose = null } = {}) {
  const dialog = modalEl();
  const previous = dialog.open ? onModalClose : null;
  onModalClose = onClose;
  dialog.innerHTML = `<div class="modal-card">${content}</div>`;
  if (!dialog.open) dialog.showModal();
  previous?.();
  (dialog.querySelector('[autofocus]') || dialog.querySelector('input:not([type="hidden"]):not([type="checkbox"]), select, textarea'))?.focus();
  return dialog;
}

// Every close goes through here (Esc and backdrop clicks too), so onClose always runs once.
export function closeModal() {
  const dialog = modalEl();
  if (!dialog.open) return;
  const handler = onModalClose;
  onModalClose = null;
  dialog.close();
  dialog.innerHTML = '';
  handler?.();
}

export function setupModal() {
  const dialog = modalEl();
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeModal();
  });
  dialog.addEventListener('mousedown', (event) => {
    if (event.target === dialog) closeModal();
  });
}
