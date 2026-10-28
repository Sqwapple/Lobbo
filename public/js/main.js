// Boot, header, global actions, notifications and link handling.
import { html, cx } from './html.js';
import { icon, logo } from './icons.js';
import { api } from './api.js';
import { state, on, bootstrap, connect, setMe, mergeDetail } from './store.js';
import { setRoutes, render as renderRoute, navigate, onPopState } from './router.js';
import { actions, registerActions } from './actions.js';
import { startText, isNow, ago } from './format.js';
import {
  avatar, patch, toast, toastError, copyText, closeModal, setupModal, bumpUnseen, clearUnseen,
  gameTile, busy, maybeAskNotifications, appName,
} from './ui.js';
import { ensureSignedIn, openSignIn, openQuickMatch, openProfileSetup, openSupport } from './dialogs.js';
import { browseView } from './views/browse.js';
import { groupView } from './views/group.js';
import { createView } from './views/create.js';
import { profileView } from './views/profile.js';
import { userView } from './views/user.js';
import { playersView } from './views/players.js';
import { aboutView } from './views/about.js';
import { adminView } from './views/admin.js';

setRoutes([
  { pattern: /^\/$/, view: browseView },
  { pattern: /^\/g\/([A-Za-z0-9]+)\/?$/, view: groupView },
  { pattern: /^\/create\/?$/, view: createView },
  { pattern: /^\/players\/?$/, view: playersView },
  { pattern: /^\/about\/?$/, view: aboutView },
  { pattern: /^\/profile\/?$/, view: profileView },
  { pattern: /^\/u\/([A-Za-z0-9-]+)\/?$/, view: userView },
  { pattern: /^\/admin\/?$/, view: adminView },
]);

// ---- Theme -----------------------------------------------------------------------

// theme.js applies a saved choice before the page paints; without one we follow the device.
const currentTheme = () =>
  document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('lobbo.theme', theme);
  } catch {
    // storage blocked: the choice lasts until the page is closed
  }
}

// ---- Header ----------------------------------------------------------------------

const ROLE_TEXT = { host: 'Hosting', member: 'Joined', pending: 'Requested', invited: 'Invited' };

const myGroups = () => [...state.details.values()].filter((d) => d.status !== 'closed' && d.role in ROLE_TEXT);

// Things waiting on me: invites, join requests to review, ready checks to answer.
function attentionOf(d) {
  let count = d.role === 'host' ? d.pending?.length || 0 : d.role === 'invited' ? 1 : 0;
  const check = d.readyCheck;
  if (check && !check.doneAt && check.expiresAt > Date.now() && check.responses?.[state.me?.id] === undefined) count += 1;
  return count;
}

function headerHtml() {
  const me = state.me;
  const mine = myGroups();
  const attention = mine.reduce((sum, d) => sum + attentionOf(d), 0);
  const path = location.pathname;
  const dark = currentTheme() === 'dark';
  return html`<div class="header-inner">
    <a class="brand" href="/" data-fk="brand">${logo()}<span>${state.config.appName}</span></a>
    <nav class="nav" aria-label="Main">
      <a class="${cx('nav-link', (path === '/' || path.startsWith('/g/')) && 'is-active')}" href="/" data-fk="nav-browse">Groups</a>
      <a class="${cx('nav-link', (path === '/players' || path.startsWith('/u/')) && 'is-active')}" href="/players" data-fk="nav-players">Players</a>
      <a class="${cx('nav-link', path === '/about' && 'is-active')}" href="/about" data-fk="nav-about">About</a>
    </nav>
    <div class="header-actions">
      <span class="live" id="live-count" title="People with ${appName()} open right now"><span class="dot-live" aria-hidden="true"></span>${state.stats.online} online</span>
      <a class="btn btn-primary btn-sm hide-narrow" href="/create" data-fk="h-post">${icon('plus')}Post a group</a>
      ${me?.admin ? html`<a class="${cx('icon-btn', path === '/admin' && 'is-active')}" href="/admin" data-fk="h-admin" aria-label="Admin panel" title="Admin panel">${icon('shield')}</a>` : ''}
      <button type="button" class="icon-btn" data-action="toggle-theme" data-fk="h-theme" aria-label="${dark ? 'Use the light theme' : 'Use the dark theme'}" title="${dark ? 'Light theme' : 'Dark theme'}">${icon(dark ? 'sun' : 'moon')}</button>
      ${state.config.supportUrl || state.config.supporterPerks
        ? html`<button type="button" class="${cx('btn', 'btn-sm', 'support-btn', me?.supporter && 'is-supporter')}" data-action="open-support" data-fk="h-support" aria-label="Support ${appName()}" title="Support ${appName()}">${icon('heart')}<span class="support-label">${me?.supporter ? 'Supporter' : 'Support'}</span></button>`
        : ''}
      ${me
        ? html`<button type="button" class="icon-btn squads-btn" data-action="toggle-squads" data-fk="h-squads" aria-label="Your groups" aria-expanded="false" aria-controls="squads-pop">
            ${icon('users')}${mine.length ? html`<span class="${cx('badge', attention && 'badge-hot')}">${attention || mine.length}</span>` : ''}
          </button>
          <a class="me-chip" href="/profile" data-fk="h-me" aria-label="Your profile">${avatar(me, 'sm')}<span class="hide-narrow">${me.gamertag}</span></a>`
        : html`<button type="button" class="btn btn-sm" data-action="sign-in" data-fk="h-signin">Sign in</button>`}
    </div>
  </div>`;
}

// Phones: the main links as a tab bar along the bottom.
function tabbarHtml() {
  const path = location.pathname;
  const me = state.me;
  const tab = (href, name, text, on, extra = '') =>
    html`<a class="${cx('tab', on && 'is-active', href === '/create' && 'tab-post')}" href="${href}" ${on ? html`aria-current="page"` : ''}>${icon(name)}${text}${extra}</a>`;
  return html`${tab('/', 'grid', 'Groups', path === '/' || path.startsWith('/g/'))}
    ${tab('/players', 'users', 'Players', path === '/players' || path.startsWith('/u/'))}
    ${tab('/about', 'info', 'About', path === '/about')}
    ${tab('/create', 'plus', 'Post', path === '/create')}
    ${me
      ? tab('/profile', 'user', 'You', path === '/profile')
      : html`<button type="button" class="tab" data-action="sign-in">${icon('user')}Sign in</button>`}`;
}

function squadsHtml() {
  const mine = myGroups();
  return html`<h3>Your groups</h3>
    ${mine.length
      ? html`<ul>${mine.map((d) => {
          const attention = attentionOf(d);
          const role = d.role === 'member' && d.status === 'launched' ? 'Playing' : ROLE_TEXT[d.role];
          return html`<li><a class="squad-link" href="/g/${d.id}">
            ${gameTile(d.game.id, d.game.name, 'sm')}
            <span class="squad-text"><strong>${d.activity}</strong><small>${d.game.name} · ${role} · ${d.members.length}/${d.size}</small></span>
            ${attention ? html`<span class="badge badge-hot">${attention}</span>` : ''}
          </a></li>`;
        })}</ul>`
      : html`<p class="muted">You’re not in any groups yet.</p><button type="button" class="btn btn-primary btn-sm btn-block" data-action="quick-match">${icon('bolt')}Find me a group</button>`}`;
}

function renderHeader() {
  patch(document.getElementById('header'), headerHtml());
  patch(document.getElementById('tabbar'), tabbarHtml());
  const pop = document.getElementById('squads-pop');
  if (!pop.hidden) patch(pop, squadsHtml());
}

function toggleSquads(force) {
  const pop = document.getElementById('squads-pop');
  const open = force ?? pop.hidden;
  pop.hidden = !open;
  document.querySelector('.squads-btn')?.setAttribute('aria-expanded', String(open));
  if (open) patch(pop, squadsHtml());
}

// ---- Global actions ------------------------------------------------------------

registerActions({
  'close-modal': () => closeModal(),
  'sign-in': () => openSignIn(),
  async 'sign-out'() {
    await api('/auth/logout', { method: 'POST' });
    setMe(null);
    toast({ title: 'Signed out' });
    navigate('/');
  },
  'quick-match': (el) => openQuickMatch(el.dataset.game || ''),
  'open-support': () => openSupport(),
  'toggle-squads': () => toggleSquads(),
  'toggle-theme'() {
    setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    renderHeader();
  },
  copy: (el) => copyText(el.dataset.copy, el.dataset.what || 'Text'),
  reload: () => location.reload(),
  async join(el) {
    const id = el.dataset.id;
    if (!(await ensureSignedIn('Sign in to join this group.'))) return;
    const note = el.closest('form')?.querySelector('[name="note"]')?.value || '';
    const data = await busy(el, () => api(`/groups/${id}/join`, { method: 'POST', body: { note } }));
    if (!data) return;
    const group = mergeDetail(data);
    if (group.role === 'pending') {
      toast({ title: 'Request sent', body: 'The host will review it. We’ll let you know.', kind: 'success' });
    } else {
      toast({ title: 'You’re in', body: `${group.game.name}: ${group.activity}`, kind: 'success' });
      if (location.pathname !== `/g/${id}`) navigate(`/g/${id}`);
    }
    maybeAskNotifications();
  },
});

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (el && !el.matches(':disabled')) {
    const handler = actions[el.dataset.action];
    if (handler) {
      event.preventDefault();
      Promise.resolve()
        .then(() => handler(el, event))
        .catch(toastError);
      return;
    }
  }

  // In-app navigation for same-origin links.
  const link = event.target.closest('a[href]');
  if (link && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    const url = new URL(link.href, location.href);
    const samePageAnchor = url.hash && url.pathname === location.pathname && url.search === location.search;
    const internal = url.origin === location.origin && !samePageAnchor && !link.target && !link.hasAttribute('download') && !/^\/(auth|api)\//.test(url.pathname);
    if (internal) {
      event.preventDefault();
      if (link.closest('#modal')) closeModal();
      navigate(url.pathname + url.search);
    }
  }

  const pop = document.getElementById('squads-pop');
  if (!pop.hidden && !event.target.closest('#squads-pop, .squads-btn')) toggleSquads(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') toggleSquads(false);
});

window.addEventListener('popstate', onPopState);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderHeader());
document.addEventListener('routechange', () => {
  toggleSquads(false);
  renderHeader();
});

// ---- Live events -------------------------------------------------------------------

on('auth', () => {
  connect();
  renderHeader();
  renderRoute();
});
on('me', renderHeader);
on('details', renderHeader);
on('stats', () => {
  const live = document.getElementById('live-count');
  if (live) live.lastChild.textContent = `${state.stats.online} online`;
});
on('connection', () => {
  document.body.classList.toggle('is-offline', state.everConnected && state.connection !== 'online');
});

on('notify', (note) => {
  // Where "View" goes: the note's own link (admins' report alerts), or the group it's about.
  const href = note.href || (note.groupId ? `/g/${note.groupId}` : null);
  const onPage = href && location.pathname + location.search === href;
  const kind = ['declined', 'kicked', 'invite-declined', 'closed'].includes(note.kind) ? 'warn' : ['accepted', 'commend', 'launch'].includes(note.kind) ? 'success' : 'info';
  toast({
    title: note.title,
    body: note.body,
    kind,
    timeout: note.important ? 9000 : 5000,
    action: href && !onPage ? { label: 'View', href } : null,
  });
  if (!document.hidden) return;
  bumpUnseen();
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const notification = new Notification(note.title, { body: note.body, tag: `${note.kind}:${note.groupId || ''}`, icon: '/favicon.svg' });
      notification.onclick = () => {
        window.focus();
        if (href) navigate(href);
        notification.close();
      };
    } catch {
      // some browsers only allow notifications from a service worker
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) clearUnseen();
});

// Keep "in 5 min" / "2 min ago" labels fresh.
setInterval(() => {
  for (const el of document.querySelectorAll('[data-start]')) {
    const startAt = Number(el.dataset.start) || null;
    const text = el.querySelector('.when-text');
    if (text) text.textContent = startText(startAt);
    el.classList.toggle('when-now', isNow(startAt));
  }
  for (const el of document.querySelectorAll('[data-ago]')) el.textContent = ago(Number(el.dataset.ago));
}, 20_000);

// Free hosting plans sleep after a few idle minutes (and Lobbo forgets its data when they
// do). A tiny request now and then keeps the server awake while anyone has the site open.
setInterval(() => {
  fetch('/api/health', { cache: 'no-store' }).catch(() => {});
}, 5 * 60_000);

// ---- Boot --------------------------------------------------------------------------

const AUTH_ERRORS = {
  cancelled: 'Discord sign-in was cancelled.',
  expired: 'That sign-in link expired. Try again.',
  failed: 'Discord sign-in didn’t work. Try again.',
  busy: 'Discord is busy right now, so sign-in didn’t go through. Try again in a few minutes.',
  limited: 'Lots of sign-in attempts came from your connection. Wait a few minutes, then try again.',
  banned: 'This account has been banned.',
};

async function boot() {
  setupModal();
  try {
    await bootstrap();
  } catch (err) {
    document.getElementById('main').innerHTML = String(html`<section class="page narrow"><div class="panel center-panel"><h1>Can’t reach the server</h1><p class="muted">${err.message}</p><button type="button" class="btn btn-primary" data-action="reload">Try again</button></div></section>`);
    return;
  }

  const params = new URLSearchParams(location.search);
  const authError = params.get('auth');
  if (authError) {
    params.delete('auth');
    const rest = params.toString();
    history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : ''));
  }

  renderHeader();
  connect();
  renderRoute();
  document.documentElement.classList.add('is-ready');

  if (authError) {
    // "Busy" isn't anyone's mistake, so it reads as a warning and stays up a little longer.
    const busy = authError === 'busy';
    toast({ title: AUTH_ERRORS[authError] || 'Sign-in failed.', kind: busy ? 'warn' : 'error', timeout: busy ? 10_000 : 5000 });
  }
  if (state.me?.needsProfile) openProfileSetup();
}

boot();
