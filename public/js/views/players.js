// Players: look anyone up by name, and the "recently played with" list.
import { html } from '../html.js';
import { icon } from '../icons.js';
import { api } from '../api.js';
import { state, on } from '../store.js';
import { registerActions } from '../actions.js';
import { ago } from '../format.js';
import { patch, setTitle, playerRow, inviteButton, busy, toastError } from '../ui.js';
import { openInvite } from '../dialogs.js';

const loading = () => html`<div class="loading-block"><span class="spinner"></span></div>`;

const searchDetail = (p) => (p.online ? 'Online now' : p.verified ? 'Discord linked' : 'Guest player');

const recentDetail = (r) =>
  html`${r.player.online ? 'Online · ' : ''}<b>${r.game.name}</b> · ${r.activity} · <span data-ago="${r.at}">${ago(r.at)}</span>${r.times > 1 ? ` · ${r.times} games together` : ''}`;

export function playersView(main, _params, query) {
  setTitle('Players');
  let alive = true;
  let q = (query.get('q') || '').trim();
  let results = null;
  let recent = null;
  let timer = 0;
  let latest = 0;

  main.innerHTML = String(html`<section class="page players">
    <header class="page-head">
      <h1>Players</h1>
      <p>Look someone up by name, or find the people you’ve played with and get the group back together.</p>
    </header>
    <div class="players-layout">
      <section class="panel" aria-labelledby="p-search-title">
        <h2 class="panel-title" id="p-search-title">${icon('search')}Find a player</h2>
        <label class="search search-lg">${icon('search')}<span class="sr-only">Player name</span><input id="player-q" type="search" placeholder="Search player names" autocomplete="off" spellcheck="false" value="${q}"></label>
        <div id="player-results" aria-live="polite"></div>
      </section>
      <section class="panel" aria-labelledby="p-recent-title">
        <h2 class="panel-title" id="p-recent-title">${icon('history')}Recent group members</h2>
        <div id="recent-list"></div>
      </section>
    </div>
  </section>`);

  const $ = (id) => main.querySelector(`#${id}`);

  const resultsHtml = () => {
    if ([...q].length < 2) {
      return html`<p class="muted">Type at least two letters. Spaces and capitals don’t matter, so “nova strike” finds NovaStrike.</p>`;
    }
    if (!results) return loading();
    if (!results.length) {
      return html`<div class="empty empty-sm"><h3>No one by that name</h3><p class="muted">Check the spelling, or try part of the name.</p></div>`;
    }
    return html`<ul class="plist">${results.map((p) => playerRow(p, { detail: searchDetail(p), action: inviteButton(p) }))}</ul>`;
  };

  const recentHtml = () => {
    if (!state.me) {
      return html`<p class="muted">Everyone you’re in a party with shows up here, like a “recently played with” list. Sign in to start yours.</p>
        <div><button type="button" class="btn btn-primary" data-action="sign-in">Sign in</button></div>`;
    }
    if (!recent) return loading();
    if (!recent.length) {
      return html`<div class="empty empty-sm"><span class="empty-icon">${icon('users')}</span><h3>Nobody yet</h3><p class="muted">When a group you’re in launches, everyone in it lands here, so you can find them again and invite them to your next group.</p></div>`;
    }
    return html`<p class="muted small">Newest first. Only you can see this list.</p>
      <ul class="plist">${recent.map((r) => playerRow(r.player, { detail: recentDetail(r), action: inviteButton(r.player) }))}</ul>`;
  };

  async function runSearch() {
    const mine = ++latest;
    let found = [];
    try {
      found = (await api(`/players?q=${encodeURIComponent(q)}`)).players;
    } catch (err) {
      toastError(err);
    }
    if (!alive || mine !== latest) return;
    results = found;
    patch($('player-results'), resultsHtml());
  }

  async function loadRecent() {
    if (state.me) {
      try {
        const data = await api('/me/recent');
        if (alive) recent = data.players;
      } catch {
        if (alive) recent = [];
      }
    }
    if (alive) patch($('recent-list'), recentHtml());
  }

  $('player-q').addEventListener('input', (event) => {
    q = event.target.value.trim();
    results = null;
    clearTimeout(timer);
    // Keep the search in the address, so refresh and Back bring it back.
    history.replaceState(null, '', q ? `/players?q=${encodeURIComponent(q)}` : '/players');
    if ([...q].length >= 2) timer = setTimeout(runSearch, 250);
    patch($('player-results'), resultsHtml());
  });

  patch($('player-results'), resultsHtml());
  patch($('recent-list'), recentHtml());
  if ([...q].length >= 2) runSearch();
  loadRecent();

  // A party launching adds people to the list.
  const off = on('notify', (note) => {
    if (note.kind === 'launch') loadRecent();
  });
  return () => {
    alive = false;
    clearTimeout(timer);
    off();
  };
}

registerActions({
  'invite-player': (el) => busy(el, () => openInvite({ id: el.dataset.user, gamertag: el.dataset.name })),
});
