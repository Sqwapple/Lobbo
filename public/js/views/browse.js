// The live board: filters, game strip, "your groups" and the grid of group cards.
import { html, cx } from '../html.js';
import { icon } from '../icons.js';
import { state, on } from '../store.js';
import { registerActions } from '../actions.js';
import { isNow } from '../format.js';
import { patch, setTitle, groupCard, gameTile, gameColor, options, isBoosted } from '../ui.js';

const STORAGE_KEY = 'rally.filters';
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

const filterCount = () =>
  ['when', 'mic', 'region', 'language', 'skill'].filter((key) => filters[key] !== defaults()[key]).length +
  filters.platforms.length +
  filters.tags.length +
  (filters.instantOnly ? 1 : 0) +
  (filters.hideAdult ? 1 : 0) +
  (filters.openOnly ? 0 : 1);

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
  const games = [...c.games].sort((a, b) => a.name.localeCompare(b.name));
  return html`<div class="filters-head"><h2>Filters</h2><button type="button" class="link-btn" data-action="reset-filters" data-fk="f-reset">Reset</button></div>
    <label class="fgroup"><span class="flabel">Game</span><select data-filter="game"><option value="">All games</option>${options(games.map((g) => [g.id, g.name]), filters.game)}</select></label>
    <div class="fgroup"><span class="flabel">When</span>${seg('when', [['all', 'Any'], ['now', 'Now'], ['later', 'Later']])}</div>
    <div class="fgroup"><span class="flabel">Platform</span>${chipList('platforms', c.platforms)}</div>
    <div class="fgroup"><span class="flabel">Mic</span>${seg('mic', [['any', 'Any'], ['required', 'Mic on'], ['none', 'No mic']])}</div>
    <label class="fgroup"><span class="flabel">Region</span><select data-filter="region">${options(c.regions, filters.region)}</select></label>
    <label class="fgroup"><span class="flabel">Language</span><select data-filter="language">${options(c.languages, filters.language)}</select></label>
    <label class="fgroup"><span class="flabel">Skill</span><select data-filter="skill">${options(c.skills, filters.skill)}</select></label>
    <div class="fgroup"><span class="flabel">Vibe</span>${chipList('tags', c.tags.map((t) => [t, t]))}</div>
    <div class="fgroup switches">
      ${flag('openOnly', 'Open slots only')}
      ${flag('instantOnly', 'Instant join only')}
      ${flag('hideAdult', 'Hide 18+ groups')}
    </div>`;
}

function statsHtml() {
  const s = state.stats;
  return html`<div><dt>Online now</dt><dd><span class="dot-live" aria-hidden="true"></span>${s.online}</dd></div>
    <div><dt>Open groups</dt><dd>${s.openGroups}</dd></div>
    <div><dt>Open slots</dt><dd>${s.openSlots}</dd></div>
    <div><dt>Parties today</dt><dd>${s.partiesToday}</dd></div>`;
}

function emptyHtml() {
  const filtered = filterCount() > 0 || filters.game || filters.q;
  const game = state.games.get(filters.game);
  return html`<div class="empty">
    <span class="empty-icon">${icon('users')}</span>
    <h3>${filtered ? 'No groups match right now' : 'The board is quiet'}</h3>
    <p class="muted">${game ? `Nobody is looking for ${game.name} players yet. Start a group and it appears here for everyone instantly.` : 'Start a group and it appears here for everyone instantly, or let Quick Match start one for you.'}</p>
    <div class="row center">
      <a class="btn btn-primary" href="/create${filters.game ? `?game=${filters.game}` : ''}">${icon('plus')}Create a group</a>
      <button type="button" class="btn btn-ghost" data-action="quick-match" data-game="${filters.game}">${icon('bolt')}Quick Match</button>
      ${filtered ? html`<button type="button" class="btn btn-subtle" data-action="reset-filters">Clear filters</button>` : ''}
    </div>
  </div>`;
}

const skeletons = () => html`${Array.from({ length: 6 }, () => html`<div class="gcard skeleton" aria-hidden="true"><span></span><span></span><span></span></div>`)}`;

function mineHtml() {
  const mine = [...state.details.values()].filter((d) => d.status !== 'closed' && ['host', 'member', 'pending'].includes(d.role));
  if (!mine.length) return '';
  mine.sort((a, b) => Number(b.role === 'host') - Number(a.role === 'host') || b.createdAt - a.createdAt);
  return html`<h2 class="section-title">${icon('users')}Your groups</h2>
    <div class="mine-row">${mine.map((d) => {
      const requests = d.role === 'host' ? d.pending?.length || 0 : 0;
      const role = d.role === 'host' ? 'Hosting' : d.role === 'pending' ? 'Requested' : d.status === 'launched' ? 'Playing' : 'Joined';
      return html`<a class="mine" href="/g/${d.id}" data-fk="mine-${d.id}" style="--game:${gameColor(d.game.id)}">
        ${gameTile(d.game.id, d.game.name, 'sm')}
        <span class="mine-text"><strong>${d.activity}</strong><span>${d.game.name} · ${role}</span></span>
        ${requests ? html`<span class="badge badge-hot">${requests} new</span>` : html`<span class="mine-count">${d.members.length}/${d.size}</span>`}
      </a>`;
    })}</div>`;
}

function stripHtml() {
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

export function browseView(main, _params, query) {
  const preset = query.get('game');
  if (preset && state.games.has(preset)) filters.game = preset;
  setTitle(null);
  const cfg = state.config;

  main.innerHTML = String(html`
    <section class="hero">
      <div class="hero-copy">
        <h1>Find your squad. <span class="accent">No install needed.</span></h1>
        <p>Live LFG for Xbox players. It runs in any browser, even Edge on your console. ${cfg.discordParties
          ? 'When your group fills, everyone gets dropped into a private Discord channel automatically.'
          : 'Chat with your group and swap Discord tags in one click.'}</p>
        <div class="hero-cta">
          <button type="button" class="btn btn-primary btn-lg" data-action="quick-match" data-fk="hero-quick">${icon('bolt')}Quick Match</button>
          <a class="btn btn-ghost btn-lg" href="/create">${icon('plus')}Create a group</a>
        </div>
      </div>
      <dl class="hero-stats" id="hero-stats">${statsHtml()}</dl>
    </section>
    ${cfg.demo ? html`<p class="demo-note">${icon('info')}Demo mode: the players and groups here are samples. Hosts accept requests automatically.</p>` : ''}
    <section class="my-groups" id="my-groups"></section>
    <div class="browse">
      <aside class="filters" id="filters" aria-label="Filters"></aside>
      <section class="board" aria-label="Groups">
        <div class="board-bar">
          <label class="search">${icon('search')}<span class="sr-only">Search groups</span><input id="board-search" type="search" placeholder="Search games, activities, players…" autocomplete="off"></label>
          <button type="button" class="btn btn-ghost show-narrow" data-action="toggle-filters" aria-controls="filters" aria-expanded="false" id="filters-toggle">${icon('filter')}Filters<span class="badge" id="filter-count" hidden></span></button>
          <label class="sort"><span class="sr-only">Sort by</span><select id="board-sort">${options([['best', 'Best match'], ['soon', 'Starting soon'], ['new', 'Newest'], ['full', 'Almost full']], filters.sort)}</select></label>
        </div>
        <div class="game-strip" id="game-strip" role="toolbar" aria-label="Games"></div>
        <p class="result-count" id="result-count" aria-live="polite"></p>
        <div class="grid" id="board-grid"></div>
      </section>
    </div>`);

  const el = (id) => main.querySelector(`#${id}`);
  const search = el('board-search');

  function renderFilters() {
    patch(el('filters'), filtersHtml());
    const count = filterCount();
    el('filter-count').textContent = count;
    el('filter-count').hidden = !count;
  }

  function renderBoard() {
    patch(el('my-groups'), mineHtml());
    patch(el('game-strip'), stripHtml());
    if (!state.ready) {
      patch(el('board-grid'), skeletons());
      return;
    }
    const sort = SORTS[filters.sort] || SORTS.best;
    // Supporters' boosted groups sit on top whatever the sort.
    const list = [...state.groups.values()].filter(matches).sort((a, b) => Number(isBoosted(b)) - Number(isBoosted(a)) || sort(a, b));
    el('result-count').textContent = list.length ? `${list.length} group${list.length === 1 ? '' : 's'}` : '';
    patch(el('board-grid'), list.length ? html`${list.map((g) => groupCard(g))}` : emptyHtml());
  }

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
  el('board-sort').addEventListener('change', (event) => {
    filters.sort = event.target.value;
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
      const open = el('filters').classList.toggle('is-open');
      el('filters-toggle').setAttribute('aria-expanded', String(open));
    },
  };

  renderFilters();
  renderBoard();
  const offs = [
    on('groups', schedule),
    on('details', schedule),
    on('me', schedule),
    on('snapshot', schedule),
    on('stats', () => patch(el('hero-stats'), statsHtml())),
  ];
  return () => {
    offs.forEach((off) => off());
    cancelAnimationFrame(frame);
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
