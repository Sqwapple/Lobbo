// Modal flows: sign in, profile setup, Quick Match, confirmations, reports, editing.
import { html, cx } from './html.js';
import { icon, discordIcon } from './icons.js';
import { api } from './api.js';
import { state, setMe, mergeDetail } from './store.js';
import { navigate } from './router.js';
import { openModal, closeModal, modalHead, patch, toast, gameTile, maybeAskNotifications, appName } from './ui.js';
import { isNow, toLocalInput } from './format.js';

const showError = (form, err) => {
  const box = form.querySelector('.form-error');
  box.textContent = err.message || String(err);
  box.hidden = false;
};

const discordLink = () => `/auth/discord?next=${encodeURIComponent(location.pathname + location.search)}`;

// Resolves true once the player can act (signed in, with a gamertag).
export function ensureSignedIn(reason) {
  if (state.me && !state.me.needsProfile) return Promise.resolve(true);
  if (state.me) return openProfileSetup();
  return openSignIn(reason);
}

export function openSignIn(reason = 'Sign in to join groups and chat with your squad.') {
  const cfg = state.config;
  return new Promise((resolve) => {
    let done = false;
    openModal(
      html`${modalHead('Jump in')}
        <p class="muted">${reason}</p>
        ${cfg.discordLogin
          ? html`<a class="btn btn-discord btn-lg btn-block" href="${discordLink()}">${discordIcon()}Continue with Discord</a>
            <ul class="perks">
              ${cfg.discordParties ? html`<li>${icon('check')}Get dropped into a private party channel automatically</li>` : ''}
              <li>${icon('check')}Verified badge, so hosts trust you</li>
            </ul>`
          : ''}
        ${cfg.allowGuests
          ? html`${cfg.discordLogin ? html`<div class="divider"><span>or play as a guest</span></div>` : ''}
            <form class="stack" id="guest-form">
              <label class="field"><span>Your gamertag</span><input name="gamertag" maxlength="20" required autocomplete="nickname" spellcheck="false" placeholder="e.g. MasterChief117"></label>
              <p class="form-error" role="alert" hidden></p>
              <button class="btn btn-primary btn-block" type="submit">Continue as guest</button>
              <p class="fine">No email or password. You can link Discord later.</p>
            </form>`
          : ''}`,
      { onClose: () => !done && resolve(false) },
    );
    const form = document.getElementById('guest-form');
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const { me } = await api('/auth/guest', { method: 'POST', body: { gamertag: form.elements.gamertag.value } });
        done = true;
        closeModal();
        setMe(me);
        toast({ title: `Welcome, ${me.gamertag}!`, kind: 'success' });
        resolve(true);
      } catch (err) {
        showError(form, err);
        button.disabled = false;
      }
    });
  });
}

// For Discord sign-ins that don't have a gamertag yet.
export function openProfileSetup() {
  const me = state.me;
  const suggestion = (me.discord?.globalName || me.discord?.username || '').replace(/[^\p{L}\p{N} _.\-#]/gu, '').slice(0, 20);
  return new Promise((resolve) => {
    let done = false;
    openModal(
      html`${modalHead('Almost there')}
        <p class="muted">What’s your gamertag? Your squad uses it to find and invite you.</p>
        <form class="stack" id="setup-form">
          <label class="field"><span>Gamertag</span><input name="gamertag" maxlength="20" required spellcheck="false" value="${suggestion}"></label>
          <label class="check"><input type="checkbox" name="adult"><span>I’m 18 or older <em>(needed for 18+ groups)</em></span></label>
          <p class="form-error" role="alert" hidden></p>
          <button class="btn btn-primary btn-block" type="submit">Save and continue</button>
        </form>`,
      { onClose: () => !done && resolve(false) },
    );
    const form = document.getElementById('setup-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const { me: updated } = await api('/me', { method: 'PATCH', body: { gamertag: form.elements.gamertag.value, adult: form.elements.adult.checked } });
        done = true;
        closeModal();
        setMe(updated);
        resolve(true);
      } catch (err) {
        showError(form, err);
      }
    });
  });
}

// Guests type their Discord username once; it's saved to their profile.
export function askDiscordHandle() {
  return new Promise((resolve) => {
    let done = false;
    openModal(
      html`${modalHead('Add your Discord')}
        <p class="muted">Your squad sees it so they can add you. It’s only shared with groups you share it with.</p>
        <form class="stack" id="handle-form">
          <label class="field"><span>Discord username</span><input name="handle" maxlength="37" required spellcheck="false" autocomplete="off" placeholder="e.g. chief_117"></label>
          <p class="form-error" role="alert" hidden></p>
          <button class="btn btn-discord btn-block" type="submit">${discordIcon()}Save and share</button>
          ${state.config.discordLogin
            ? html`<p class="fine">Or <a href="${discordLink()}">link your Discord account</a> to verify it${state.config.discordParties ? ' and get added to party channels automatically' : ''}.</p>`
            : ''}
        </form>`,
      { onClose: () => !done && resolve(null) },
    );
    const form = document.getElementById('handle-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const { me } = await api('/me', { method: 'PATCH', body: { discordHandle: form.elements.handle.value } });
        if (!me.discordHandle) throw new Error('Type your Discord username.');
        done = true;
        closeModal();
        setMe(me);
        resolve(me.discordHandle);
      } catch (err) {
        showError(form, err);
      }
    });
  });
}

const PERKS = [
  ['heart', 'A Supporter badge next to your name'],
  ['bolt', 'Boost a group you host to the top of the board for an hour, once a day'],
  ['users', 'Host up to 5 groups at once instead of 3'],
];

// Ko-fi (or Patreon) gives supporters a role in the party Discord server, and the perks follow that role.
export function openSupport() {
  const body = (note = '') => {
    const cfg = state.config;
    const me = state.me;
    return html`<p class="muted">${appName()} is free and has no ads. Supporters pay for the server and get a few extras. None of them affect who gets into a group.</p>
      <ul class="perks">${PERKS.map(([name, text]) => html`<li>${icon(name)}${text}</li>`)}</ul>
      ${me?.supporter
        ? html`<div class="callout callout-ok">${icon('check')}<div><strong>You’re a ${appName()} Supporter. Thank you!</strong><span>Your perks are switched on.</span></div></div>`
        : html`${cfg.supportUrl
            ? html`<a class="btn btn-support btn-lg btn-block" href="${cfg.supportUrl}" target="_blank" rel="noopener">${icon('heart')}Become a supporter</a>`
            : html`<p class="fine">Supporter sign-ups aren’t open yet.</p>`}
          ${cfg.supporterPerks
            ? me?.discord
              ? html`<p class="fine">Perks follow the Supporter role in ${appName()}’s Discord server, so subscribe with this same Discord account (@${me.discord.username}).</p>
                <button type="button" class="btn btn-ghost btn-block" id="support-check" data-fk="support-check">I’ve subscribed, check again</button>`
              : html`<p class="fine">Perks are linked through Discord. <a href="${discordLink()}">Sign in with Discord</a> first, then subscribe with that same account.</p>`
            : ''}`}
      ${note ? html`<p class="hint">${note}</p>` : ''}`;
  };
  openModal(html`${modalHead(`Support ${appName()}`, 'heart')}<div id="support-body" class="stack">${body()}</div>`);
  const root = document.getElementById('support-body');
  root.addEventListener('click', async (event) => {
    const button = event.target.closest('#support-check');
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      const { me } = await api('/me/supporter', { method: 'POST' });
      setMe(me);
      patch(root, body(me.supporter ? '' : 'No Supporter role yet. It can take a minute to arrive after you subscribe, so try again shortly.'));
    } catch (err) {
      patch(root, body(err.message));
    }
  });
}

export function confirmDialog({ title, body = '', confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    openModal(
      html`${modalHead(title)}
        ${body ? html`<p class="muted">${body}</p>` : ''}
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
          <button type="button" class="${cx('btn', danger ? 'btn-danger' : 'btn-primary')}" id="confirm-yes" autofocus>${confirm}</button>
        </div>`,
      { onClose: () => !done && resolve(false) },
    );
    document.getElementById('confirm-yes').addEventListener('click', () => {
      done = true;
      closeModal();
      resolve(true);
    });
  });
}

const LAST_QUICK = 'lobbo.quickGame';

export async function openQuickMatch(presetGameId) {
  if (!(await ensureSignedIn('Sign in to use Quick Match.'))) return;
  const counts = new Map();
  for (const g of state.groups.values()) {
    if (g.status !== 'closed' && g.joinMode === 'open' && g.members.length < g.size) counts.set(g.game.id, (counts.get(g.game.id) || 0) + 1);
  }
  const games = state.catalog.games
    .filter((g) => g.id !== 'other')
    .sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || a.name.localeCompare(b.name));
  let last = null;
  try {
    last = localStorage.getItem(LAST_QUICK);
  } catch {
    last = null;
  }
  let gameId = [presetGameId, last].find((id) => id && id !== 'other' && state.games.has(id)) || games[0].id;
  let activity = '';
  let platform = state.me.platforms?.[0] || '';
  let working = false;

  const body = () => {
    const game = state.games.get(gameId);
    return html`<p class="muted">Pick a game and we’ll drop you into the best open group, or start one that other players can join.</p>
      <div class="qm-game">
        ${gameTile(game.id, game.name, 'lg')}
        <label class="field"><span>Game</span><select id="qm-game">${games.map((g) => html`<option value="${g.id}" ${g.id === gameId ? 'selected' : ''}>${g.name}${counts.get(g.id) ? ` (${counts.get(g.id)} open)` : ''}</option>`)}</select></label>
      </div>
      <div class="field"><span>Activity</span><div class="chips">${[{ name: '' }, ...game.activities].map((a) => html`<button type="button" class="${cx('chip', activity === a.name && 'is-on')}" data-qm-activity="${a.name}" data-fk="qm-a-${a.name}">${a.name || 'Anything'}</button>`)}</div></div>
      <div class="field"><span>Playing on</span><div class="chips">${state.catalog.platforms.map(([key, text]) => html`<button type="button" class="${cx('chip', platform === key && 'is-on')}" data-qm-platform="${key}" data-fk="qm-p-${key}">${text}</button>`)}</div></div>
      <p class="form-error" role="alert" hidden></p>
      <button type="button" class="btn btn-primary btn-lg btn-block" id="qm-go" data-fk="qm-go" ${working ? 'disabled' : ''}>${working ? html`<span class="spinner"></span>Finding your squad…` : html`${icon('bolt')}Find my squad`}</button>`;
  };

  openModal(html`${modalHead('Quick Match', 'bolt')}<div id="qm-body" class="stack">${body()}</div>`);
  const root = document.getElementById('qm-body');
  const render = () => patch(root, body());

  root.addEventListener('change', (event) => {
    if (event.target.id !== 'qm-game') return;
    gameId = event.target.value;
    activity = '';
    render();
  });
  root.addEventListener('click', async (event) => {
    const activityButton = event.target.closest('[data-qm-activity]');
    const platformButton = event.target.closest('[data-qm-platform]');
    if (activityButton) {
      activity = activityButton.dataset.qmActivity;
      render();
    } else if (platformButton) {
      platform = platform === platformButton.dataset.qmPlatform ? '' : platformButton.dataset.qmPlatform;
      render();
    } else if (event.target.closest('#qm-go') && !working) {
      working = true;
      render();
      try {
        const result = await api('/quickmatch', { method: 'POST', body: { gameId, activity, platform } });
        try {
          localStorage.setItem(LAST_QUICK, gameId);
        } catch {
          // ignore
        }
        const group = mergeDetail(result.group);
        closeModal();
        const host = group.members.find((m) => m.id === group.hostId);
        toast({
          title: result.matched ? 'Matched! 🎮' : 'You’re hosting a new group',
          body: result.matched
            ? `You joined ${host?.gamertag || 'a'}’s ${group.game.name} group.`
            : 'No open group fit, so we started one. Other Quick Match players will land here.',
          kind: 'success',
          timeout: 7000,
        });
        maybeAskNotifications();
        navigate(`/g/${group.id}`);
      } catch (err) {
        working = false;
        render();
        root.querySelector('.form-error').textContent = err.message;
        root.querySelector('.form-error').hidden = false;
      }
    }
  });
}

export async function openReport({ userId = null, groupId = null, name = '' }) {
  if (!(await ensureSignedIn('Sign in to send a report.'))) return;
  openModal(html`${modalHead(name ? `Report ${name}` : 'Report this group', 'flag')}
    <form class="stack" id="report-form">
      <label class="field"><span>What’s wrong?</span><select name="reason">${state.catalog.reportReasons.map(([key, text]) => html`<option value="${key}">${text}</option>`)}</select></label>
      <label class="field"><span>Details <em>(optional)</em></span><textarea name="details" maxlength="500" rows="4" placeholder="What happened?"></textarea></label>
      <p class="form-error" role="alert" hidden></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button class="btn btn-danger" type="submit">Send report</button>
      </div>
    </form>`);
  const form = document.getElementById('report-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api('/reports', { method: 'POST', body: { userId, groupId, reason: form.elements.reason.value, details: form.elements.details.value } });
      closeModal();
      toast({ title: 'Thanks for the report', body: 'A moderator will take a look.', kind: 'success' });
    } catch (err) {
      showError(form, err);
    }
  });
}

export function openEditGroup(g) {
  const scheduled = g.startAt && !isNow(g.startAt) ? toLocalInput(g.startAt) : '';
  openModal(html`${modalHead('Edit group', 'edit')}
    <form class="stack" id="edit-form">
      <label class="field"><span>Description</span><textarea name="description" maxlength="300" rows="3">${g.description}</textarea></label>
      <div class="grid-2">
        <label class="field"><span>Group size</span><input type="number" name="size" min="${Math.max(2, g.members.length)}" max="16" value="${g.size}"></label>
        <label class="field"><span>Joining</span><select name="joinMode"><option value="open" ${g.joinMode === 'open' ? 'selected' : ''}>Instant join</option><option value="approval" ${g.joinMode === 'approval' ? 'selected' : ''}>Approve requests</option></select></label>
      </div>
      <label class="field"><span>Start time <em>(empty means now)</em></span><input type="datetime-local" name="startAt" value="${scheduled}" min="${toLocalInput(Date.now())}"></label>
      <label class="check"><input type="checkbox" name="mic" ${g.mic ? 'checked' : ''}><span>Mic required</span></label>
      ${g.launchedAt ? '' : html`<label class="check"><input type="checkbox" name="autoLaunch" ${g.autoLaunch ? 'checked' : ''}><span>Launch the party automatically when full</span></label>`}
      <p class="form-error" role="alert" hidden></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button class="btn btn-primary" type="submit">Save changes</button>
      </div>
    </form>`);
  const form = document.getElementById('edit-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const f = form.elements;
    const body = {
      description: f.description.value,
      size: Number(f.size.value),
      joinMode: f.joinMode.value,
      startAt: f.startAt.value ? new Date(f.startAt.value).getTime() : null,
      mic: f.mic.checked,
    };
    if (f.autoLaunch) body.autoLaunch = f.autoLaunch.checked;
    try {
      mergeDetail(await api(`/groups/${g.id}`, { method: 'PATCH', body }));
      closeModal();
      toast({ title: 'Group updated', kind: 'success' });
    } catch (err) {
      showError(form, err);
    }
  });
}
