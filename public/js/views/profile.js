// The signed-in player's own profile and settings.
import { html, cx } from '../html.js';
import { icon, discordIcon } from '../icons.js';
import { api } from '../api.js';
import { state, on, setMe } from '../store.js';
import { registerActions } from '../actions.js';
import { monthYear } from '../format.js';
import { patch, setTitle, avatar, verifiedBadge, supporterBadge, options, toast, busy, appName } from '../ui.js';
import { confirmDialog } from '../dialogs.js';
import { commendsHtml, playerFacts } from './user.js';

let active = null;

function notifyHtml() {
  let body;
  if (!('Notification' in window)) body = html`<p class="muted">This browser doesn’t support notifications.</p>`;
  else if (Notification.permission === 'granted') body = html`<p class="ok">${icon('check')}Browser notifications are on.</p>`;
  else if (Notification.permission === 'denied') body = html`<p class="muted">Notifications are blocked for this site. Allow them in your browser’s site settings.</p>`;
  else body = html`<button type="button" class="btn btn-ghost" data-action="enable-notifications">${icon('bell')}Turn on browser notifications</button>`;
  return html`<h2 class="panel-title">${icon('bell')}Notifications</h2><p class="muted">Get pinged when someone wants to join, the host lets you in, you’re invited, or a ready check starts.</p>${body}`;
}

export function profileView(main) {
  setTitle('Your profile');
  if (!state.me) {
    main.innerHTML = String(html`<section class="page narrow"><div class="panel center-panel"><h1>Your profile</h1><p class="muted">Sign in to set up your player card.</p><button type="button" class="btn btn-primary btn-lg" data-action="sign-in">Sign in</button></div></section>`);
    return null;
  }

  const me = state.me;
  const draft = {
    platforms: [...(me.platforms || [])],
    languages: [...(me.languages || [])],
  };
  const languages = state.catalog.languages.filter(([key]) => key !== 'any');

  const cardHtml = () => {
    const m = state.me;
    return html`${avatar(m, 'xl')}
      <div class="profile-text">
        <h1>${m.gamertag}${m.supporter ? supporterBadge() : ''}${m.verified ? verifiedBadge() : ''}</h1>
        <p class="profile-meta"><span>${m.verified ? 'Discord linked' : 'Guest profile'}</span><span>Joined ${monthYear(m.createdAt)}</span><span>${m.rep} commend${m.rep === 1 ? '' : 's'}</span></p>
        ${playerFacts(m)}
      </div>
      <a class="btn btn-ghost btn-sm" href="/u/${m.id}">View public profile</a>`;
  };

  const discordHtml = () => {
    const m = state.me;
    if (m.discord) {
      return html`<h2 class="panel-title">${discordIcon()}Discord</h2>
        <div class="dstate dstate-ok">${icon('check')}<div><strong>Linked as @${m.discord.username}</strong><span>${state.config.discordParties ? 'You’re added to private party channels automatically.' : 'Your squad can see your Discord when you share it.'}</span></div></div>
        <button type="button" class="btn btn-subtle btn-sm" data-action="discord-disconnect">Unlink Discord</button>`;
    }
    if (!state.config.discordLogin) return '';
    return html`<h2 class="panel-title">${discordIcon()}Discord</h2>
      <p class="muted">Link your Discord account to get a verified badge${state.config.discordParties ? ' and be dropped into private party channels automatically when your group launches' : ''}.</p>
      <a class="btn btn-discord" href="/auth/discord?next=/profile">${discordIcon()}Link Discord</a>`;
  };

  const supportHtml = () => {
    if (!state.config.supportUrl && !state.config.supporterPerks) return '';
    const m = state.me;
    return html`<h2 class="panel-title">${icon('heart')}${appName()} Supporter</h2>
      <p class="muted">${m.supporter
        ? `You’re a supporter. Thanks for keeping ${appName()} running! Your badge, daily Boost and 5 hosted groups are switched on.`
        : 'Supporters pay for the server and get a badge, a daily Boost to the top of the board, and can host 5 groups at once.'}</p>
      <button type="button" class="${m.supporter ? 'btn btn-ghost' : 'btn btn-support'}" data-action="open-support">${icon('heart')}${m.supporter ? 'Your perks' : `Support ${appName()}`}</button>`;
  };

  const chipsHtml = (key, list, max) => html`${list.map(([value, text]) => html`<button type="button" class="${cx('chip', draft[key].includes(value) && 'is-on')}" data-p-toggle="${key}" data-value="${value}" data-max="${max || ''}" aria-pressed="${draft[key].includes(value)}" data-fk="p-${key}-${value}">${text}</button>`)}`;

  const blockedHtml = () => {
    const blocked = state.me.blockedUsers || [];
    return html`<h2 class="panel-title">${icon('shield')}Blocked players</h2>
      ${blocked.length
        ? html`<ul class="blocked-list">${blocked.map((u) => html`<li>${avatar(u, 'sm')}<a href="/u/${u.id}">${u.gamertag}</a><button type="button" class="btn btn-subtle btn-sm" data-action="unblock" data-user="${u.id}" data-name="${u.gamertag}">Unblock</button></li>`)}</ul>`
        : html`<p class="muted">You haven’t blocked anyone. Block players from their profile.</p>`}`;
  };

  const switchRow = (name, title, hint, checked) =>
    html`<label class="switch-row"><input type="checkbox" class="switch" name="${name}" ${checked ? 'checked' : ''}><span><strong>${title}</strong><small>${hint}</small></span></label>`;

  main.innerHTML = String(html`<section class="page narrow profile">
    <header class="page-head"><a class="back" href="/">${icon('back')}All groups</a><h1>Your profile</h1></header>
    <div class="panel profile-card" id="p-card"></div>
    <section class="panel" id="p-discord"></section>
    <section class="panel" id="p-support"></section>
    <form class="panel stack" id="p-form" novalidate>
      <h2 class="panel-title">${icon('user')}Player card</h2>
      <div class="grid-2">
        <label class="field"><span>Player name</span><input name="gamertag" maxlength="20" required spellcheck="false" value="${me.gamertag}"></label>
        <label class="field"><span>Discord username ${me.discord ? html`<em>(from your linked account)</em>` : html`<em>(optional)</em>`}</span>
          <input name="discordHandle" maxlength="37" spellcheck="false" autocomplete="off" placeholder="e.g. chief_117" value="${me.discord ? me.discord.username : me.discordHandle}" ${me.discord ? 'disabled' : ''}></label>
      </div>
      <div class="field"><span>Platforms</span><div class="chips" id="p-platforms"></div></div>
      <div class="field"><span>Languages <em>(up to 3)</em></span><div class="chips" id="p-languages"></div></div>
      <div class="grid-2">
        <label class="field"><span>Region</span><select name="region">${options(state.catalog.regions, me.region)}</select></label>
        <label class="field"><span>Who can invite you to groups</span><select name="invites">${options(state.catalog.inviteSettings, me.invites)}</select></label>
      </div>
      <label class="field"><span>Bio <em>(optional)</em></span><textarea name="bio" maxlength="160" rows="2" placeholder="Mains, ranks, what you’re into">${me.bio}</textarea></label>
      <div class="switches">
        ${switchRow('mic', 'I play with a mic', 'Shown on your player card', me.mic)}
        ${switchRow('adult', 'I’m 18 or older', 'Lets you join 18+ groups', me.adult)}
        ${switchRow('autoShare', 'Share my Discord automatically', 'Posts your Discord to the group chat whenever you join a group', me.autoShare)}
      </div>
      <p class="form-error" role="alert" hidden></p>
      <div class="row end"><button class="btn btn-primary" type="submit">Save changes</button></div>
    </form>
    <section class="panel" id="p-commends"></section>
    <section class="panel" id="p-notify"></section>
    <section class="panel" id="p-blocked"></section>
    <div class="row"><button type="button" class="btn btn-danger-ghost" data-action="sign-out">${icon('logout')}Sign out</button></div>
  </section>`);

  const $ = (id) => main.querySelector(`#${id}`);
  const renderChips = () => {
    patch($('p-platforms'), chipsHtml('platforms', state.catalog.platforms));
    patch($('p-languages'), chipsHtml('languages', languages, 3));
  };
  const renderLive = () => {
    if (!state.me) return;
    patch($('p-card'), cardHtml());
    const discord = discordHtml();
    $('p-discord').hidden = !String(discord);
    patch($('p-discord'), discord);
    patch($('p-support'), supportHtml());
    patch($('p-commends'), html`<h2 class="panel-title">${icon('star')}Your commends</h2>${commendsHtml(state.me.commends)}`);
    patch($('p-blocked'), blockedHtml());
    patch($('p-notify'), notifyHtml());
  };

  const form = $('p-form');
  form.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-p-toggle]');
    if (!chip) return;
    const key = chip.dataset.pToggle;
    const value = chip.dataset.value;
    const max = Number(chip.dataset.max) || Infinity;
    if (draft[key].includes(value)) draft[key] = draft[key].filter((v) => v !== value);
    else if (draft[key].length >= max) toast({ title: `Pick up to ${max}`, kind: 'warn' });
    else draft[key] = [...draft[key], value];
    renderChips();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const f = form.elements;
    const errorEl = form.querySelector('.form-error');
    errorEl.hidden = true;
    const body = {
      gamertag: f.gamertag.value,
      platforms: draft.platforms,
      languages: draft.languages,
      region: f.region.value,
      bio: f.bio.value,
      mic: f.mic.checked,
      adult: f.adult.checked,
      autoShare: f.autoShare.checked,
      invites: f.invites.value,
    };
    if (!state.me.discord) body.discordHandle = f.discordHandle.value;
    const button = form.querySelector('button[type="submit"]');
    try {
      const result = await busy(button, () => api('/me', { method: 'PATCH', body }));
      if (!result) return;
      setMe(result.me);
      toast({ title: 'Profile saved', kind: 'success' });
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    }
  });

  renderChips();
  renderLive();
  active = { renderLive };
  const off = on('me', renderLive);
  return () => {
    off();
    active = null;
  };
}

registerActions({
  async 'enable-notifications'() {
    if (!('Notification' in window)) return;
    await Notification.requestPermission().catch(() => {});
    active?.renderLive();
  },
  async 'discord-disconnect'(el) {
    const ok = await confirmDialog({
      title: 'Unlink Discord?',
      body: 'You’ll lose the verified badge and won’t be added to party channels until you link it again.',
      confirm: 'Unlink',
      danger: true,
    });
    if (!ok) return;
    const result = await busy(el, () => api('/me/discord/disconnect', { method: 'POST' }));
    if (result) {
      setMe(result.me);
      toast({ title: 'Discord unlinked' });
    }
  },
});
