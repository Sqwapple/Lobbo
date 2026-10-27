// Post a group, with a live preview of the card it will become.
import { html, cx } from '../html.js';
import { icon } from '../icons.js';
import { api } from '../api.js';
import { state, mergeDetail } from '../store.js';
import { navigate } from '../router.js';
import { timeZone, toLocalInput } from '../format.js';
import { patch, setTitle, gameTile, groupCard, options, toast, maybeAskNotifications } from '../ui.js';

const MAX_TAGS = 5;

export function createView(main, _params, query) {
  setTitle('Post a group');
  if (!state.me) {
    main.innerHTML = String(html`<section class="page narrow"><div class="panel center-panel">
      <h1>Post a group</h1>
      <p class="muted">Sign in to post a group. It takes five seconds and there’s no email needed.</p>
      <button type="button" class="btn btn-primary btn-lg" data-action="sign-in">Sign in to continue</button>
    </div></section>`);
    return null;
  }

  const me = state.me;
  const preset = query.get('game');
  const form = {
    gameId: '',
    gameName: '',
    activity: '',
    custom: false,
    size: 4,
    when: 'now',
    startAt: '',
    description: '',
    joinMode: 'open',
    platforms: [...(me.platforms || [])],
    region: me.region || 'any',
    language: me.languages?.[0] || 'any',
    mic: Boolean(me.mic),
    skill: 'any',
    tags: [],
    adult: false,
    discordOnly: false,
    autoLaunch: true,
  };
  let gameQuery = '';

  function pickGame(id) {
    const game = state.games.get(id);
    if (!game) return;
    form.gameId = id;
    form.custom = id === 'other';
    form.activity = id === 'other' ? '' : game.activities[0].name;
    form.size = game.activities[0].size;
  }
  if (preset && state.games.has(preset)) pickGame(preset);

  const counts = new Map();
  for (const g of state.groups.values()) counts.set(g.game.id, (counts.get(g.game.id) || 0) + 1);
  // A game picked from a link goes first; "Other" always goes last.
  const sortedGames = [...state.catalog.games].sort((a, b) =>
    Number(b.id === form.gameId) - Number(a.id === form.gameId) ||
    Number(a.id === 'other') - Number(b.id === 'other') ||
    (counts.get(b.id) || 0) - (counts.get(a.id) || 0) ||
    a.name.localeCompare(b.name));

  const gamesHtml = () => {
    const q = gameQuery.trim().toLowerCase();
    const list = sortedGames.filter((g) => !q || g.name.toLowerCase().includes(q) || g.id === 'other');
    return html`${list.map((g) => html`<button type="button" class="${cx('game-opt', form.gameId === g.id && 'is-on')}" data-pick-game="${g.id}" role="radio" aria-checked="${form.gameId === g.id}" data-fk="game-${g.id}">${gameTile(g.id, g.name)}<span>${g.name}</span></button>`)}`;
  };

  const otherHtml = () =>
    form.gameId === 'other'
      ? html`<label class="field"><span>Game name</span><input id="c-game-name" maxlength="40" value="${form.gameName}" placeholder="Which game?" autocomplete="off"></label>`
      : '';

  const activityHtml = () => {
    const game = state.games.get(form.gameId);
    if (!game) return html`<p class="muted">Pick a game first.</p>`;
    const presets = form.gameId === 'other' ? [] : game.activities;
    return html`<div class="field"><span>Activity</span><div class="chips">
        ${presets.map((a) => html`<button type="button" class="${cx('chip', !form.custom && form.activity === a.name && 'is-on')}" data-pick-activity="${a.name}" data-size="${a.size}" data-fk="act-${a.name}">${a.name}<small>${a.size}</small></button>`)}
        <button type="button" class="${cx('chip', form.custom && 'is-on')}" data-custom-activity data-fk="act-custom">${icon('edit')}Custom</button>
      </div></div>
      ${form.custom ? html`<label class="field"><span>Your activity</span><input id="c-activity-input" maxlength="40" value="${form.activity}" placeholder="e.g. Achievement hunting" autocomplete="off"></label>` : ''}`;
  };

  const sizeHtml = () => html`<div class="field"><span>Group size <em>(including you)</em></span>
    <div class="stepper">
      <button type="button" class="icon-btn" data-size-step="-1" aria-label="Fewer players" data-fk="size-down" ${form.size <= 2 ? 'disabled' : ''}>−</button>
      <output aria-live="polite">${form.size}</output>
      <button type="button" class="icon-btn" data-size-step="1" aria-label="More players" data-fk="size-up" ${form.size >= 16 ? 'disabled' : ''}>+</button>
      <span class="muted">players, so you need ${form.size - 1} more</span>
    </div></div>`;

  const whenHtml = () => html`<div class="seg" role="radiogroup" aria-label="When">
      <button type="button" class="${cx('seg-btn', form.when === 'now' && 'is-on')}" data-when="now" aria-pressed="${form.when === 'now'}" data-fk="when-now">${icon('bolt')}Play now</button>
      <button type="button" class="${cx('seg-btn', form.when === 'later' && 'is-on')}" data-when="later" aria-pressed="${form.when === 'later'}" data-fk="when-later">${icon('calendar')}Schedule</button>
    </div>
    ${form.when === 'later'
      ? html`<label class="field"><span>Start time</span><input type="datetime-local" id="c-start" value="${form.startAt}" min="${toLocalInput(Date.now() + 10 * 60_000)}" max="${toLocalInput(Date.now() + 14 * 86_400_000)}">
        <small class="muted">That’s in ${timeZone()}. Everyone sees it in their own time zone.</small></label>`
      : ''}`;

  const switchRow = (field, title, hint) =>
    html`<label class="switch-row"><input type="checkbox" class="switch" data-check="${field}" ${form[field] ? 'checked' : ''}><span><strong>${title}</strong><small>${hint}</small></span></label>`;

  const reqsHtml = () => {
    const c = state.catalog;
    return html`<div class="field"><span>Platforms <em>(none picked means any)</em></span><div class="chips">${c.platforms.map(([key, text]) => html`<button type="button" class="${cx('chip', form.platforms.includes(key) && 'is-on')}" data-toggle-list="platforms" data-value="${key}" aria-pressed="${form.platforms.includes(key)}" data-fk="plat-${key}">${text}</button>`)}</div></div>
      <div class="grid-3">
        <label class="field"><span>Region</span><select data-field="region">${options(c.regions, form.region)}</select></label>
        <label class="field"><span>Language</span><select data-field="language">${options(c.languages, form.language)}</select></label>
        <label class="field"><span>Skill</span><select data-field="skill">${options(c.skills, form.skill)}</select></label>
      </div>
      <div class="field"><span>Vibe <em>(up to ${MAX_TAGS})</em></span><div class="chips">${c.tags.map((tag) => html`<button type="button" class="${cx('chip', form.tags.includes(tag) && 'is-on')}" data-toggle-list="tags" data-value="${tag}" aria-pressed="${form.tags.includes(tag)}" data-fk="tag-${tag}">${tag}</button>`)}</div></div>
      <div class="switches">
        ${switchRow('mic', 'Mic required', 'Only for players who’ll talk')}
        ${switchRow('adult', '18+ only', 'Players must confirm they’re 18 or older')}
        ${state.config.discordLogin ? switchRow('discordOnly', 'Discord-linked players only', 'Everyone in the group is verified') : ''}
      </div>`;
  };

  const choice = (value, title, hint, iconName) => {
    const on = form.joinMode === value;
    return html`<button type="button" class="${cx('choice', on && 'is-on')}" data-join-mode="${value}" aria-pressed="${on}" data-fk="mode-${value}">${icon(iconName)}<strong>${title}</strong><small>${hint}</small></button>`;
  };

  const joinHtml = () => html`<div class="choice-grid">
      ${choice('open', 'Instant join', 'Anyone who fits hops straight in. The fastest way to fill.', 'bolt')}
      ${choice('approval', 'Approve requests', 'You check each player before they’re added.', 'shield')}
    </div>
    <div class="switches">${switchRow('autoLaunch', 'Launch the party automatically when full', state.config.discordParties
      ? 'Creates a private Discord channel for the squad the moment you fill up'
      : 'Pings everyone and opens the party chat')}</div>`;

  const previewHtml = () => {
    const game = state.games.get(form.gameId);
    const meCard = { id: me.id, gamertag: me.gamertag, avatar: me.avatar, verified: me.verified, rep: me.rep };
    const startAt = form.when === 'later' && form.startAt ? new Date(form.startAt).getTime() : null;
    return html`<span class="preview-label">Preview</span>
      ${groupCard({
        id: 'preview',
        game: { id: form.gameId, name: form.gameId === 'other' ? form.gameName || 'Your game' : game?.name || 'Pick a game' },
        activity: form.activity || 'Pick an activity',
        description: form.description,
        size: form.size,
        hostId: me.id,
        members: [meCard],
        status: 'open',
        joinMode: form.joinMode,
        startAt,
        platforms: form.platforms,
        region: form.region,
        language: form.language,
        mic: form.mic,
        skill: form.skill,
        tags: form.tags,
        adult: form.adult,
        discordOnly: form.discordOnly,
        createdAt: Date.now(),
      }, { preview: true })}
      <p class="muted small">This is how your group shows up on the board.</p>`;
  };

  main.innerHTML = String(html`<section class="page create">
    <header class="page-head">
      <a class="back" href="/">${icon('back')}All groups</a>
      <h1>Post a group</h1>
      <p>Say what you’re playing and how many seats you need. It shows up on the board for everyone straight away.</p>
    </header>
    <div class="create-layout">
      <form id="create-form" class="create-form" novalidate>
        <section class="panel step">
          <h2><span class="step-n">1</span>Game</h2>
          <label class="search">${icon('search')}<span class="sr-only">Search games</span><input id="c-game-search" type="search" placeholder="Search games" autocomplete="off"></label>
          <div class="game-grid" id="c-games" role="radiogroup" aria-label="Game"></div>
          <div id="c-other"></div>
        </section>
        <section class="panel step">
          <h2><span class="step-n">2</span>Activity and size</h2>
          <div id="c-activity"></div>
          <div id="c-size"></div>
        </section>
        <section class="panel step">
          <h2><span class="step-n">3</span>When</h2>
          <div id="c-when"></div>
        </section>
        <section class="panel step">
          <h2><span class="step-n">4</span>Details</h2>
          <label class="field"><span>Description <em>(optional)</em></span>
            <textarea id="c-desc" maxlength="300" rows="3" placeholder="What are you playing, and who are you looking for?"></textarea>
            <small class="counter" id="c-desc-count">0/300</small>
          </label>
          <div id="c-reqs"></div>
        </section>
        <section class="panel step">
          <h2><span class="step-n">5</span>Joining</h2>
          <div id="c-join"></div>
        </section>
        <div class="create-submit">
          <p class="form-error" id="c-error" role="alert" hidden></p>
          <button class="btn btn-primary btn-lg" type="submit" id="c-submit">${icon('rocket')}Post group</button>
        </div>
      </form>
      <aside class="create-preview" id="c-preview" aria-label="Preview"></aside>
    </div>
  </section>`);

  const $ = (id) => main.querySelector(`#${id}`);
  const sections = {
    games: () => patch($('c-games'), gamesHtml()),
    other: () => patch($('c-other'), otherHtml()),
    activity: () => patch($('c-activity'), activityHtml()),
    size: () => patch($('c-size'), sizeHtml()),
    when: () => patch($('c-when'), whenHtml()),
    reqs: () => patch($('c-reqs'), reqsHtml()),
    join: () => patch($('c-join'), joinHtml()),
    preview: () => patch($('c-preview'), previewHtml()),
  };
  const update = (...names) => {
    for (const name of names) sections[name]();
    sections.preview();
  };
  Object.values(sections).forEach((renderSection) => renderSection());

  const formEl = $('create-form');

  formEl.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || target.type === 'submit') return;
    const { dataset } = target;
    if (dataset.pickGame) {
      pickGame(dataset.pickGame);
      update('games', 'other', 'activity', 'size');
      (form.gameId === 'other' ? $('c-game-name') : null)?.focus();
    } else if (dataset.pickActivity !== undefined) {
      form.custom = false;
      form.activity = dataset.pickActivity;
      form.size = Number(dataset.size);
      update('activity', 'size');
    } else if ('customActivity' in dataset) {
      form.custom = true;
      form.activity = '';
      update('activity');
      $('c-activity-input')?.focus();
    } else if (dataset.sizeStep) {
      form.size = Math.min(16, Math.max(2, form.size + Number(dataset.sizeStep)));
      update('size');
    } else if (dataset.when) {
      form.when = dataset.when;
      update('when');
      if (form.when === 'later') $('c-start')?.focus();
    } else if (dataset.toggleList) {
      const list = form[dataset.toggleList];
      const value = dataset.value;
      if (list.includes(value)) form[dataset.toggleList] = list.filter((v) => v !== value);
      else if (dataset.toggleList === 'tags' && list.length >= MAX_TAGS) toast({ title: `Pick up to ${MAX_TAGS} vibes`, kind: 'warn' });
      else form[dataset.toggleList] = [...list, value];
      update('reqs');
    } else if (dataset.joinMode) {
      form.joinMode = dataset.joinMode;
      update('join');
    }
  });

  formEl.addEventListener('input', (event) => {
    const { id } = event.target;
    if (id === 'c-game-search') {
      gameQuery = event.target.value;
      sections.games();
      return;
    }
    if (id === 'c-game-name') form.gameName = event.target.value;
    else if (id === 'c-activity-input') form.activity = event.target.value;
    else if (id === 'c-start') form.startAt = event.target.value;
    else if (id === 'c-desc') {
      form.description = event.target.value;
      $('c-desc-count').textContent = `${[...form.description].length}/300`;
    } else return;
    sections.preview();
  });

  formEl.addEventListener('change', (event) => {
    const { dataset } = event.target;
    if (dataset.field) form[dataset.field] = event.target.value;
    else if (dataset.check) form[dataset.check] = event.target.checked;
    else return;
    sections.preview();
  });

  formEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = $('c-error');
    const fail = (message) => {
      errorEl.textContent = message;
      errorEl.hidden = false;
    };
    errorEl.hidden = true;
    if (!form.gameId) return fail('Pick a game.');
    if (form.gameId === 'other' && !form.gameName.trim()) return fail('Type the name of your game.');
    if (!form.activity.trim()) return fail('Pick or type an activity.');
    let startAt = null;
    if (form.when === 'later') {
      if (!form.startAt) return fail('Pick a start time, or choose Play now.');
      startAt = new Date(form.startAt).getTime();
    }
    const button = $('c-submit');
    button.disabled = true;
    try {
      const group = await api('/groups', {
        method: 'POST',
        body: {
          gameId: form.gameId,
          gameName: form.gameName,
          activity: form.activity,
          size: form.size,
          startAt,
          description: form.description,
          joinMode: form.joinMode,
          platforms: form.platforms,
          region: form.region,
          language: form.language,
          mic: form.mic,
          skill: form.skill,
          tags: form.tags,
          adult: form.adult,
          discordOnly: form.discordOnly,
          autoLaunch: form.autoLaunch,
        },
      });
      mergeDetail(group);
      toast({ title: 'Your group is up', body: 'Invite people you’ve played with, or share the link to fill it faster.', kind: 'success' });
      maybeAskNotifications();
      navigate(`/g/${group.id}`);
    } catch (err) {
      fail(err.message);
      button.disabled = false;
    }
  });

  return null;
}
