// The live board: the welcome (or board header), "your groups", the game shelf, filters and group cards,
// with a column beside it: groups picked for the player, recent group members online, and supporting Lobbo.
import { html, cx } from '../html.js';
import { icon } from '../icons.js';
import { api } from '../api.js';
import { state, on } from '../store.js';
import { registerActions } from '../actions.js';
import { isNow } from '../format.js';
import { patch, setTitle, groupCard, gameTile, gameColor, options, isBoosted, playerRow, inviteButton, appName } from '../ui.js';

const STORAGE_KEY = 'lobbo.filters';
const defaults = () => ({
  q: '',
  game: '',
  when: 'all',
  platforms: [],
  mic: 'any',
  region: 'any',
  language: 'any',
  skill: 'any',
  tags: [],
  openOnly: true,
  instantOnly: false,
  hideAdult: false,
  sort: 'best',
});

let filters = loadFilters();
let filtersOpen = false;
let active = null; // the mounted board, so actions can refresh it

function loadFilters() {
  try {
    return { ...defaults(), ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'), q: '' };
  } catch {
    return defaults();
  }
}

function saveFilters() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...filters, q: '' }));
  } catch {
    // storage blocked: filters just won't persist
  }
}

const SOON = 15 * 60_000;

function matches(g) {
  const me = state.me;
  if (g.status === 'closed') return false;
  if (filters.game && g.game.id !== filters.game) return false;
  if (filters.when === 'now' && !isNow(g.startAt) && g.startAt - Date.now() > SOON) return false;
  if (filters.when === 'later' && (isNow(g.startAt) || g.startAt - Date.now() <= SOON)) return false;
  if (filters.platforms.length && g.platforms.length && !filters.platforms.some((p) => g.platforms.includes(p))) return false;
  if (filters.mic === 'required' && !g.mic) return false;
  if (filters.mic === 'none' && g.mic) return false;
  for (const key of ['region', 'language', 'skill']) {
    if (filters[key] !== 'any' && g[key] !== 'any' && g[key] !== filters[key]) return false;
  }
  if (filters.tags.length && !filters.tags.some((t) => g.tags.includes(t))) return false;
  if (filters.openOnly && g.members.length >= g.size) return false;
  if (filters.instantOnly && g.joinMode !== 'open') return false;
  if (filters.hideAdult && g.adult) return false;
  if (me?.blocked?.includes(g.hostId)) return false;
  if (filters.q) {
    const host = g.members.find((m) => m.id === g.hostId);
    const haystack = `${g.game.name} ${g.activity} ${g.description} ${host?.gamertag || ''} ${g.tags.join(' ')}`.toLowerCase();
    if (!filters.q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word))) return false;
  }
  return true;
}

// "Best match": nearly full, starting now, and a fit for the player's own profile.
function bestScore(g) {
  const me = state.me;
  let score = (g.members.length / g.size) * 3;
  if (isNow(g.startAt)) score += 2;
  if (me) {
    if (!g.platforms.length || g.platforms.some((p) => me.platforms?.includes(p))) score += 1.5;
    score += g.language === 'any' || me.languages?.includes(g.language) ? 1.5 : -3;
    if (g.region === 'any' || g.region === me.region) score += 1;
  }
  if (g.members.length >= g.size) score -= 5;
  score += Math.max(0, 1 - (Date.now() - g.createdAt) / 3_600_000);
  return score;
}

const SORTS = {
  best: (a, b) => bestScore(b) - bestScore(a),
  soon: (a, b) => (a.startAt || 0) - (b.startAt || 0) || b.createdAt - a.createdAt,
  new: (a, b) => b.createdAt - a.createdAt,
  full: (a, b) => b.members.length / b.size - a.members.length / a.size,
};

// Filters tucked away in the "More filters" panel. Platform and region sit in the bar itself.
const panelCount = () =>
  ['when', 'mic', 'language', 'skill'].filter((key) => filters[key] !== defaults()[key]).length +
  filters.tags.length +
  (filters.instantOnly ? 1 : 0) +
  (filters.hideAdult ? 1 : 0) +
  (filters.openOnly ? 0 : 1);

const isFiltered = () => panelCount() > 0 || filters.platforms.length > 0 || filters.region !== 'any' || Boolean(filters.game || filters.q);

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

function seg(key, choices) {
  return html`<div class="seg">${choices.map(([value, text]) => html`<button type="button" class="${cx('seg-btn', filters[key] === value && 'is-on')}" data-action="set-filter" data-key="${key}" data-value="${value}" aria-pressed="${filters[key] === value}" data-fk="f-${key}-${value}">${text}</button>`)}</div>`;
}

function chipList(key, items) {
  return html`<div class="chips">${items.map(([value, text]) => html`<button type="button" class="${cx('chip', filters[key].includes(value) && 'is-on')}" data-action="toggle-filter" data-key="${key}" data-value="${value}" aria-pressed="${filters[key].includes(value)}" data-fk="f-${key}-${value}">${text}</button>`)}</div>`;
}

function flag(key, text) {
  return html`<label class="switch-row compact"><input type="checkbox" class="switch" data-flag="${key}" ${filters[key] ? 'checked' : ''}><span><strong>${text}</strong></span></label>`;
}

function filtersHtml() {
  const c = state.catalog;
  return html`<div class="fgroup"><span class="flabel">When</span>${seg('when', [['all', 'Any time'], ['now', 'Now'], ['later', 'Later']])}</div>
    <div class="fgroup"><span class="flabel">Mic</span>${seg('mic', [['any', 'Any'], ['required', 'Mic on'], ['none', 'No mic']])}</div>
    <label class="fgroup"><span class="flabel">Language</span><select data-filter="language">${options(c.languages, filters.language)}</select></label>
    <label class="fgroup"><span class="flabel">Skill</span><select data-filter="skill">${options(c.skills, filters.skill)}</select></label>
    <div class="fgroup fgroup-wide"><span class="flabel">Vibe</span>${chipList('tags', c.tags.map((t) => [t, t]))}</div>
    <div class="filters-foot">
      <div class="switches">${flag('openOnly', 'Open seats only')}${flag('instantOnly', 'Instant join only')}${flag('hideAdult', 'Hide 18+ groups')}</div>
      <button type="button" class="link-btn" data-action="reset-filters" data-fk="f-reset">Reset filters</button>
    </div>`;
}

// The live numbers, as a scoreboard for visitors and one line for signed-in players.
function scoreHtml() {
  const s = state.stats;
  return html`<span class="score-num">${s.openSlots}</span>
    <span class="score-label">open seat${s.openSlots === 1 ? '' : 's'} right now</span>
    <span class="score-sub"><span class="dot-live" aria-hidden="true"></span>${s.online} online · ${plural(s.openGroups, 'group')} · ${plural(s.partiesToday, 'party', 'parties')} today</span>`;
}

const sublineText = () => {
  const s = state.stats;
  return `${plural(s.openSlots, 'open seat')} across ${plural(s.openGroups, 'group')}. ${s.online} ${s.online === 1 ? 'person' : 'people'} online.`;
};

function introHtml() {
  if (state.me) {
    return html`<section class="board-head">
      <div>
        <h1>Open groups</h1>
        <p id="board-sub">${sublineText()}</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-lg" data-action="quick-match" data-fk="head-quick">${icon('bolt')}Find me a group</button>
        <a class="btn btn-primary btn-lg" href="/create">${icon('plus')}Post a group</a>
      </div>
    </section>`;
  }
  return html`<section class="hero">
    <div class="hero-copy">
      <span class="kicker">LFG for PC, console and mobile</span>
      <h1>Short a player?</h1>
      <p>Post what you’re playing and let the empty seats fill up, or grab a seat in someone else’s group. ${state.config.discordParties
        ? 'Full groups get their own private Discord voice channel.'
        : 'Then chat with your group right here.'} It all runs in the browser, so there’s nothing to install.</p>
      <div class="hero-cta">
        <button type="button" class="btn btn-primary btn-lg" data-action="quick-match" data-fk="hero-quick">${icon('bolt')}Find me a group</button>
        <a class="btn btn-lg" href="/create">${icon('plus')}Post a group</a>
      </div>
    </div>
    <div class="scoreboard" id="scoreboard" aria-live="polite">${scoreHtml()}</div>
  </section>`;
}

function emptyHtml() {
  const game = state.games.get(filters.game);
  return html`<div class="empty">
    <span class="empty-icon">${icon('users')}</span>
    <h3>${isFiltered() ? 'Nothing matches right now' : 'The board is quiet'}</h3>
    <p class="muted">${game
      ? `Nobody has posted a ${game.name} group yet. Post one and it shows up here for everyone straight away.`
      : 'Post a group and it shows up here for everyone straight away, or let “Find me a group” start one for you.'}</p>
    <div class="row center">
      <a class="btn btn-primary" href="/create${filters.game ? `?game=${filters.game}` : ''}">${icon('plus')}Post a group</a>
      <button type="button" class="btn" data-action="quick-match" data-game="${filters.game}">${icon('bolt')}Find me a group</button>
      ${isFiltered() ? html`<button type="button" class="btn btn-subtle" data-action="reset-filters">Clear filters</button>` : ''}
    </div>
  </div>`;
}

const skeletons = () => html`${Array.from({ length: 6 }, () => html`<div class="gcard skeleton" aria-hidden="true"><div class="gcard-band"></div><span></span><span></span><span></span></div>`)}`;

const ROLE_TEXT = { host: 'Hosting', member: 'Joined', pending: 'Requested', invited: 'Invited' };

function mineHtml() {
  const mine = [...state.details.values()].filter((d) => d.status !== 'closed' && d.role in ROLE_TEXT);
  if (!mine.length) return '';
  mine.sort((a, b) =>
    Number(b.role === 'invited') - Number(a.role === 'invited') ||
    Number(b.role === 'host') - Number(a.role === 'host') ||
    b.createdAt - a.createdAt);
  return html`<h2 class="section-title">${icon('users')}Your groups</h2>
    <div class="mine-row">${mine.map((d) => {
      const requests = d.role === 'host' ? d.pending?.length || 0 : 0;
      const role = d.role === 'member' && d.status === 'launched' ? 'Playing' : ROLE_TEXT[d.role];
      const end = requests
        ? html`<span class="badge badge-hot">${requests} new</span>`
        : d.role === 'invited'
          ? html`<span class="pill pill-invited">Invite</span>`
          : html`<span class="mine-count">${d.members.length}/${d.size}</span>`;
      return html`<a class="mine" href="/g/${d.id}" data-fk="mine-${d.id}" style="--game:${gameColor(d.game.id)}">
        ${gameTile(d.game.id, d.game.name, 'sm')}
        <span class="mine-text"><strong>${d.activity}</strong><span>${d.game.name} · ${role}</span></span>
        ${end}
      </a>`;
    })}</div>`;
}

function shelfHtml() {
  const counts = new Map();
  for (const g of state.groups.values()) if (g.status !== 'closed') counts.set(g.game.id, (counts.get(g.game.id) || 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id]) => id);
  if (filters.game && !top.includes(filters.game)) top.unshift(filters.game);
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  return html`<button type="button" class="${cx('gchip', !filters.game && 'is-on')}" data-action="set-game" data-value="" data-fk="gchip-all">All games<span class="count">${total}</span></button>${top.map((id) => {
    const game = state.games.get(id);
    if (!game) return '';
    return html`<button type="button" class="${cx('gchip', filters.game === id && 'is-on')}" data-action="set-game" data-value="${id}" data-fk="gchip-${id}">${gameTile(id, game.name, 'xs')}${game.name}<span class="count">${counts.get(id) || 0}</span></button>`;
  })}`;
}

// ---- The column beside the board ----------------------------------------------------------

const pickHtml = ({ group: g, reason }) =>
  html`<a class="mine side-pick" href="/g/${g.id}" data-fk="side-pick-${g.id}" style="--game:${gameColor(g.game.id)}">
    ${gameTile(g.game.id, g.game.name, 'sm')}
    <span class="mine-text"><strong>${g.activity}</strong><span>${g.game.name}</span><small class="side-pick-why">${reason}</small></span>
    <span class="mine-count">${g.members.length}/${g.size}</span>
  </a>`;

// "Ko-fi" when the support link goes there, so the button says where it leads.
const supportSite = () => (/ko-fi\.com/i.test(state.config.supportUrl || '') ? 'Ko-fi' : '');

// `side` holds what's been fetched: picks and recent group members (null while loading).
function sideHtml(side) {
  const me = state.me;
  const cards = [];
  if (me) {
    cards.push(html`<section class="panel side-card">
      <h2 class="section-title">${icon('target')}For you</h2>
      ${side.picks === null
        ? html`<div class="loading-block"><span class="spinner"></span></div>`
        : side.picks.length
          ? html`<div class="side-picks">${side.picks.map(pickHtml)}</div>`
          : html`<p class="muted">Nothing right now. Groups for games you’ve played, and from people you’ve played with, show up here.</p>`}
    </section>`);
    const online = (side.recent || []).filter((r) => r.player.online).slice(0, 5);
    if (online.length) {
      cards.push(html`<section class="panel side-card">
        <h2 class="section-title">${icon('users')}Online now</h2>
        <ul class="plist">${online.map((r) => playerRow(r.player, { detail: `Played ${r.game.name} together`, action: inviteButton(r.player) }))}</ul>
      </section>`);
    }
  } else {
    cards.push(html`<section class="panel side-card">
      <h2 class="section-title">${icon('target')}Groups picked for you</h2>
      <p class="muted">Sign in and ${appName()} suggests groups from the games you play and the people you’ve played with.</p>
      <button type="button" class="btn btn-block" data-action="sign-in">Sign in</button>
    </section>`);
  }
  if (state.config.supportUrl && !me?.supporter) {
    cards.push(html`<section class="panel side-card">
      <h2 class="section-title">${icon('heart')}Support ${appName()}</h2>
      <p class="muted">${appName()} is free and has no ads. If it’s helped you find a squad, you can chip in${supportSite() ? ` on ${supportSite()}` : ''}${state.config.supporterPerks ? ' and get supporter perks' : ''}.</p>
      <button type="button" class="btn btn-support btn-block" data-action="open-support">${icon('heart')}Become a supporter</button>
    </section>`);
  }
  return html`${cards}`;
}

export function browseView(main, _params, query) {
  const preset = query.get('game');
  if (preset && state.games.has(preset)) filters.game = preset;
  setTitle(null);
  const c = state.catalog;

  main.innerHTML = String(html`
    <div id="intro">${introHtml()}</div>
    ${state.config.demo ? html`<p class="demo-note">${icon('info')}Demo mode: the players and groups here are samples. Hosts accept requests automatically.</p>` : ''}
    <section class="my-groups" id="my-groups"></section>
    <div class="board-layout">
      <section class="board" aria-label="Groups">
        <div class="shelf" id="game-strip" role="toolbar" aria-label="Games"></div>
        <div class="board-bar">
          <label class="search">${icon('search')}<span class="sr-only">Search groups</span><input id="board-search" type="search" placeholder="Search groups, games or hosts" autocomplete="off"></label>
          <select id="board-platform" aria-label="Platform"></select>
          <select id="board-region" aria-label="Region"></select>
          <button type="button" class="btn filters-btn" data-action="toggle-filters" aria-controls="filters" aria-expanded="false" id="filters-toggle">${icon('filter')}More filters<span class="badge badge-hot" id="filter-count" hidden></span></button>
          <select id="board-sort" aria-label="Sort by">${options([['best', 'Best match'], ['soon', 'Starting soon'], ['new', 'Newest'], ['full', 'Almost full']], filters.sort)}</select>
        </div>
        <div class="filters" id="filters" role="group" aria-label="More filters"></div>
        <p class="result-count" id="result-count" aria-live="polite"></p>
        <div class="grid" id="board-grid"></div>
      </section>
      <aside class="side" id="board-side" aria-label="For you"></aside>
    </div>`);

  const el = (id) => main.querySelector(`#${id}`);
  const search = el('board-search');

  function renderFilters() {
    patch(el('filters'), filtersHtml());
    patch(el('board-platform'), options([['', 'Any platform'], ...c.platforms], filters.platforms[0] || ''));
    patch(el('board-region'), options(c.regions, filters.region));
    const count = panelCount();
    el('filter-count').textContent = count;
    el('filter-count').hidden = !count;
    el('filters').classList.toggle('is-open', filtersOpen);
    el('filters-toggle').classList.toggle('is-open', filtersOpen);
    el('filters-toggle').setAttribute('aria-expanded', String(filtersOpen));
  }

  function renderBoard() {
    patch(el('my-groups'), mineHtml());
    patch(el('game-strip'), shelfHtml());
    if (!state.ready) {
      patch(el('board-grid'), skeletons());
      return;
    }
    const sort = SORTS[filters.sort] || SORTS.best;
    // Supporters' boosted groups sit on top whatever the sort.
    const list = [...state.groups.values()].filter(matches).sort((a, b) => Number(isBoosted(b)) - Number(isBoosted(a)) || sort(a, b));
    el('result-count').textContent = list.length ? plural(list.length, 'group') : '';
    patch(el('board-grid'), list.length ? html`${list.map((g) => groupCard(g))}` : emptyHtml());
  }

  function renderStats() {
    const board = el('scoreboard');
    if (board) patch(board, scoreHtml());
    const sub = el('board-sub');
    if (sub) sub.textContent = sublineText();
  }

  // The column beside the board. Picks follow the board a few seconds behind (so a burst of updates
  // is one request), and who's online is checked every minute.
  const side = { picks: null, recent: null };
  let sideUser = state.me?.id || null;
  let alive = true;
  let picksTimer = 0;
  const renderSide = () => patch(el('board-side'), sideHtml(side));
  async function loadSide(keys = ['picks', 'recent']) {
    if (!state.me) return;
    await Promise.all(keys.map(async (key) => {
      try {
        const data = await api(key === 'picks' ? '/me/recommended' : '/me/recent');
        side[key] = key === 'picks' ? data.picks : data.players;
      } catch {
        side[key] ??= [];
      }
    }));
    if (alive) renderSide();
  }
  const refreshPicks = () => {
    clearTimeout(picksTimer);
    picksTimer = setTimeout(() => loadSide(['picks']), 3000);
  };
  const onlineTimer = setInterval(() => loadSide(['recent']), 60_000);
  // Signing in or out starts the column over; any other change to the player just redraws it.
  const onMe = () => {
    const id = state.me?.id || null;
    if (id !== sideUser) {
      sideUser = id;
      side.picks = null;
      side.recent = null;
      loadSide();
    }
    renderSide();
  };

  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      renderBoard();
    });
  };

  search.addEventListener('input', () => {
    filters.q = search.value;
    schedule();
  });
  main.querySelector('.board-bar').addEventListener('change', (event) => {
    const { id, value } = event.target;
    if (id === 'board-sort') filters.sort = value;
    else if (id === 'board-platform') filters.platforms = value ? [value] : [];
    else if (id === 'board-region') filters.region = value;
    else return;
    saveFilters();
    schedule();
  });
  el('filters').addEventListener('change', (event) => {
    const select = event.target.closest('[data-filter]');
    const toggle = event.target.closest('[data-flag]');
    if (select) filters[select.dataset.filter] = select.value;
    else if (toggle) filters[toggle.dataset.flag] = toggle.checked;
    else return;
    saveFilters();
    renderFilters();
    schedule();
  });

  active = {
    refresh() {
      saveFilters();
      renderFilters();
      schedule();
    },
    toggleDrawer() {
      filtersOpen = !filtersOpen;
      renderFilters();
    },
  };

  renderFilters();
  renderBoard();
  renderSide();
  loadSide();
  const offs = [
    on('groups', schedule),
    on('groups', refreshPicks),
    on('details', schedule),
    on('me', schedule),
    on('me', onMe),
    on('snapshot', schedule),
    on('snapshot', refreshPicks),
    on('stats', renderStats),
  ];
  return () => {
    offs.forEach((off) => off());
    cancelAnimationFrame(frame);
    clearTimeout(picksTimer);
    clearInterval(onlineTimer);
    alive = false;
    active = null;
  };
}

registerActions({
  'set-filter'(el) {
    filters[el.dataset.key] = el.dataset.value;
    active?.refresh();
  },
  'toggle-filter'(el) {
    const list = filters[el.dataset.key];
    const value = el.dataset.value;
    filters[el.dataset.key] = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    active?.refresh();
  },
  'set-game'(el) {
    filters.game = el.dataset.value;
    active?.refresh();
  },
  'reset-filters'() {
    filters = { ...defaults(), sort: filters.sort };
    const search = document.getElementById('board-search');
    if (search) search.value = '';
    active?.refresh();
  },
  'toggle-filters'() {
    active?.toggleDrawer();
  },
});
