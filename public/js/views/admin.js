// The admin panel: how the site is doing, reports to deal with, every live group, every player
// (banned ones too) and a log of what moderators did. The server checks admin rights on every call.
import { html, cx } from '../html.js';
import { icon, discordIcon } from '../icons.js';
import { api } from '../api.js';
import { state, on } from '../store.js';
import { registerActions } from '../actions.js';
import { ago, clock } from '../format.js';
import {
  patch, setTitle, appName, avatar, presence, gameTile, verifiedBadge, supporterBadge, statusPill, toast, busy,
  openModal, closeModal, modalHead,
} from '../ui.js';
import { confirmDialog } from '../dialogs.js';

const TABS = [
  ['overview', 'Overview', 'activity'],
  ['reports', 'Reports', 'flag'],
  ['groups', 'Groups', 'grid'],
  ['players', 'Players', 'users'],
  ['log', 'Log', 'history'],
];
const REPORT_FILTERS = [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']];

let page = null; // the mounted panel, so actions can reload it

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const loading = () => html`<div class="loading-block"><span class="spinner"></span></div>`;

function duration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}

// Admin styles only load for admins.
function ensureStyles() {
  if (document.getElementById('admin-css')) return;
  const link = document.createElement('link');
  link.id = 'admin-css';
  link.rel = 'stylesheet';
  link.href = '/admin.css';
  document.head.append(link);
}

// A small form in the modal, e.g. the reason for a ban. Resolves with the text, or null if cancelled.
function askText({ title, body = '', label, confirm, danger = false, placeholder = '' }) {
  return new Promise((resolve) => {
    let done = false;
    openModal(
      html`${modalHead(title)}
        ${body ? html`<p class="muted">${body}</p>` : ''}
        <form class="stack" id="ask-form">
          <label class="field"><span>${label} <em>(optional)</em></span><input name="text" maxlength="200" autocomplete="off" placeholder="${placeholder}"></label>
          <div class="modal-actions">
            <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
            <button type="submit" class="${cx('btn', danger ? 'btn-danger' : 'btn-primary')}">${confirm}</button>
          </div>
        </form>`,
      { onClose: () => !done && resolve(null) },
    );
    document.getElementById('ask-form').addEventListener('submit', (event) => {
      event.preventDefault();
      done = true;
      const value = event.target.elements.text.value.trim();
      closeModal();
      resolve(value);
    });
  });
}

// ---- Overview ------------------------------------------------------------------------

function statsHtml(s) {
  const tile = (label, value, note = '') =>
    html`<div class="astat"><dt>${label}</dt><dd>${value}</dd>${note ? html`<small>${note}</small>` : ''}</div>`;
  return html`<dl class="astats">
    ${tile('Online now', s.online)}
    ${tile('Players', s.players, `${s.newToday} new today · ${s.banned} banned`)}
    ${tile('Open groups', s.openGroups)}
    ${tile('Live parties', s.liveParties, `${s.partiesToday} today`)}
    ${tile('Open reports', s.openReports)}
    ${tile('Supporters', s.supporters, `${plural(s.discordLinked, 'player')} with Discord`)}
  </dl>`;
}

function check(ok, title, text) {
  return html`<li class="${cx('acheck', ok === true && 'is-ok', ok === false && 'is-bad')}"><strong>${title}</strong><span>${text}</span></li>`;
}

function discordHtml(d) {
  const c = d.check;
  const r = d.reportsChannel;
  let parties = 'Off. Set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID.';
  if (d.parties) {
    parties = !c ? 'Not checked yet.' : c.ok ? `Working in “${c.guild}”. Checked ${ago(c.at)}.` : html`Needs attention:<ul class="aproblems">${c.problems.map((p) => html`<li>${p}</li>`)}</ul>`;
  }
  let reports = 'Off. Set DISCORD_REPORTS_WEBHOOK to get reports in a Discord channel.';
  if (r.enabled) {
    reports = !r.last ? 'Connected. Nothing posted since the server started.' : r.last.ok ? `Connected. Last post went through ${ago(r.last.at)}.` : `Last post failed ${ago(r.last.at)}: ${r.last.error}`;
  }
  return html`<h2 class="panel-title">${discordIcon()}Discord</h2>
    <ul class="achecks">
      ${check(d.login, 'Sign in with Discord', d.login ? 'On.' : 'Off. Set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET.')}
      ${check(d.parties ? (c ? c.ok : null) : false, 'Party channels', parties)}
      ${check(r.enabled ? (r.last ? r.last.ok : null) : false, 'Reports channel', reports)}
    </ul>
    <div class="row">
      ${d.parties ? html`<button type="button" class="btn btn-sm" data-action="admin-discord-check">${icon('refresh')}Check Discord again</button>` : ''}
      ${r.enabled ? html`<button type="button" class="btn btn-sm" data-action="admin-webhook-test">${icon('send')}Send a test to the reports channel</button>` : ''}
    </div>`;
}

function serverHtml(s) {
  return html`<h2 class="panel-title">${icon('activity')}Server</h2>
    <dl class="facts">
      <div><dt>Address</dt><dd>${s.publicUrl}</dd></div>
      <div><dt>Running for</dt><dd title="Since ${new Date(s.startedAt).toLocaleString()}">${duration(Date.now() - s.startedAt)}</dd></div>
      <div><dt>Version</dt><dd>${s.commit || 'local copy'} · Node ${s.node.replace(/^v/, '')}</dd></div>
      <div><dt>Memory</dt><dd>${s.memoryMb} MB</dd></div>
      <div><dt>Saved data</dt><dd>${s.dataKb} KB</dd></div>
    </dl>`;
}

function logsHtml(logs) {
  return html`<h2 class="panel-title">${icon('alert')}Warnings and errors</h2>
    ${logs.length
      ? html`<ol class="alogs">${logs.map((e) => html`<li class="${cx('alog', e.level === 'error' && 'is-error')}">
          <time>${clock(e.at)}</time><span class="pill">${e.level === 'error' ? 'Error' : 'Warning'}</span><code>${e.text}</code>
        </li>`)}</ol>`
      : html`<p class="muted">Nothing since the server started. Warnings and errors show up here as they happen.</p>`}`;
}

const overviewHtml = (data) => html`${statsHtml(data.stats)}
  <div class="admin-cols">
    <section class="panel">${discordHtml(data.discord)}</section>
    <section class="panel">${serverHtml(data.server)}</section>
  </div>
  <section class="panel">${logsHtml(data.logs)}</section>`;

// ---- Reports -------------------------------------------------------------------------

function reportHtml(r) {
  const t = r.target;
  const actions = r.status === 'open'
    ? html`${t && !t.banned && !t.admin ? html`<button type="button" class="btn btn-danger btn-sm" data-action="admin-ban" data-user="${t.id}" data-name="${t.gamertag}">${icon('ban')}Ban ${t.gamertag}</button>` : ''}
      ${r.group?.active ? html`<button type="button" class="btn btn-sm" data-action="admin-close-group" data-group="${r.group.id}" data-name="${r.group.game}: ${r.group.activity}">Close the group</button>` : ''}
      <button type="button" class="btn btn-primary btn-sm" data-action="admin-resolve" data-report="${r.id}">${icon('check')}Mark resolved</button>`
    : html`<span class="muted small">Resolved by ${r.resolvedBy || 'an admin'}${r.resolvedAt ? ` ${ago(r.resolvedAt)}` : ''}${r.note ? ` · “${r.note}”` : ''}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-action="admin-reopen" data-report="${r.id}">Reopen</button>`;
  return html`<li class="${cx('panel', 'areport', r.status === 'resolved' && 'is-resolved')}">
    <div class="areport-head">
      <span class="pill pill-report">${r.reason}</span>
      <span class="muted small">${ago(r.at)} · reported by ${r.reporter ? html`<a href="/u/${r.reporter.id}">${r.reporter.gamertag}</a>` : 'Unknown player'}</span>
    </div>
    ${t
      ? html`<div class="areport-who">${avatar(t, 'md')}<div>
          <span class="arow-title"><a href="/u/${t.id}"><strong>${t.gamertag}</strong></a>${t.banned ? html`<span class="pill pill-banned">Banned</span>` : ''}</span>
          <small class="muted">${t.discord ? `Discord @${t.discord.username}` : 'Guest'}${t.openReports > 1 ? ` · ${t.openReports} open reports` : ''}</small>
        </div></div>`
      : r.targetGone
        ? html`<div class="areport-who">${avatar(null, 'md')}<div>
            <span class="arow-title"><strong>Unknown player</strong></span>
            <small class="muted">Guest account deleted after a long time away</small>
          </div></div>`
        : ''}
    ${r.group ? html`<p class="small">Group: <a href="/g/${r.group.id}">${r.group.game}: ${r.group.activity}</a>${r.group.active ? '' : html` <span class="muted">(ended)</span>`}</p>` : ''}
    ${r.details ? html`<blockquote class="areport-details">${r.details}</blockquote>` : html`<p class="muted small">No details given.</p>`}
    ${r.chat.length
      ? html`<details class="areport-chat"><summary>${plural(r.chat.length, 'chat message')} kept as evidence</summary>
          <ol>${r.chat.map((m) => html`<li><time>${clock(m.at)}</time> ${m.name ? html`<strong>${m.name}:</strong> ` : ''}${m.text}</li>`)}</ol>
        </details>`
      : ''}
    <div class="row">${actions}</div>
  </li>`;
}

const reportsHtml = (reports, status) =>
  reports.length
    ? html`<ul class="alist">${reports.map(reportHtml)}</ul>`
    : html`<div class="empty empty-sm"><h3>${status === 'open' ? 'No open reports' : 'No reports here'}</h3><p class="muted">Reports from players show up here and in your Discord reports channel.</p></div>`;

// ---- Groups and players -----------------------------------------------------------------

function groupRowHtml(g) {
  return html`<li class="arow">
    ${gameTile(g.game.id, g.game.name, 'sm')}
    <div class="arow-main">
      <a class="arow-title" href="/g/${g.id}"><strong>${g.activity}</strong></a>
      <small class="muted">${g.game.name} · hosted by ${g.host ? html`<a href="/u/${g.host.id}">${g.host.gamertag}</a>` : 'nobody'} · posted ${ago(g.createdAt)}${g.discord ? ` · Discord channel ${g.discord.status}` : ''}</small>
    </div>
    ${g.openReports ? html`<span class="badge badge-hot" title="Open reports">${g.openReports}</span>` : ''}
    ${statusPill(g)}
    <button type="button" class="btn btn-danger-ghost btn-sm" data-action="admin-close-group" data-group="${g.id}" data-name="${g.game.name}: ${g.activity}">Close</button>
  </li>`;
}

const groupsHtml = (list) =>
  list.length
    ? html`<p class="result-count">${plural(list.length, 'group')} open or playing</p><ul class="alist">${list.map(groupRowHtml)}</ul>`
    : html`<div class="empty empty-sm"><h3>No groups right now</h3><p class="muted">Open and live groups show up here.</p></div>`;

function playerRowHtml(p) {
  const facts = [
    p.discord ? `Discord @${p.discord.username}` : 'Guest',
    `joined ${ago(p.createdAt)}`,
    p.seenAt ? `seen ${ago(p.seenAt)}` : '',
    p.groups ? `in ${plural(p.groups, 'group')}` : '',
    p.openReports ? plural(p.openReports, 'open report') : '',
    p.banned && p.banNote ? `banned for “${p.banNote}”` : '',
    p.mutedUntil ? `muted by auto-mod until ${clock(p.mutedUntil)}${new Date(p.mutedUntil).toDateString() === new Date().toDateString() ? '' : ' tomorrow'}` : '',
  ].filter(Boolean).join(' · ');
  let action = '';
  if (!p.admin) {
    action = p.banned
      ? html`<button type="button" class="btn btn-sm" data-action="admin-unban" data-user="${p.id}" data-name="${p.gamertag}">Unban</button>`
      : html`<button type="button" class="btn btn-danger-ghost btn-sm" data-action="admin-ban" data-user="${p.id}" data-name="${p.gamertag}">${icon('ban')}Ban</button>`;
  }
  return html`<li class="arow">
    ${presence(p)}
    <div class="arow-main">
      <span class="arow-title"><a href="/u/${p.id}"><strong>${p.gamertag}</strong></a>${p.supporter ? supporterBadge() : ''}${p.verified ? verifiedBadge() : ''}${p.admin ? html`<span class="pill pill-host">Admin</span>` : ''}${p.banned ? html`<span class="pill pill-banned">Banned</span>` : ''}${p.mutedUntil ? html`<span class="pill pill-banned">Muted</span>` : ''}</span>
      <small class="muted">${facts}</small>
    </div>
    ${action}
  </li>`;
}

const playersHtml = (list, query) =>
  list.length
    ? html`<p class="result-count">${query ? plural(list.length, 'match', 'matches') : 'Most recently seen first'}</p><ul class="alist">${list.map(playerRowHtml)}</ul>`
    : html`<div class="empty empty-sm"><h3>Nobody found</h3><p class="muted">Search by player name, Discord name, or ID.</p></div>`;

// ---- Log ------------------------------------------------------------------------------

const LOG_TEXT = {
  ban: (e) => html`banned <strong>${e.userName}</strong>${e.note ? ` (“${e.note}”)` : ''}`,
  unban: (e) => html`unbanned <strong>${e.userName}</strong>`,
  'close-group': (e) => html`closed the group <strong>${e.note}</strong>`,
  'resolve-report': (e) => html`resolved a report${e.userName ? html` about <strong>${e.userName}</strong>` : ''}${e.note ? ` (“${e.note}”)` : ''}`,
  'reopen-report': (e) => html`reopened a report${e.userName ? html` about <strong>${e.userName}</strong>` : ''}`,
  'test-webhook': () => 'sent a test message to the reports channel',
};

const logHtml = (entries) =>
  entries.length
    ? html`<ol class="panel alog-list">${entries.map((e) => html`<li><time title="${new Date(e.at).toLocaleString()}">${ago(e.at)}</time><span><strong>${e.byName}</strong> ${(LOG_TEXT[e.action] || (() => e.action))(e)}</span></li>`)}</ol>`
    : html`<div class="empty empty-sm"><h3>Nothing yet</h3><p class="muted">Bans, closed groups and resolved reports are listed here.</p></div>`;

// ---- Page ------------------------------------------------------------------------------

export function adminView(main, _params, query) {
  setTitle('Admin');
  if (!state.me?.admin) {
    main.innerHTML = String(html`<section class="page narrow"><div class="panel center-panel">
      <h1>Error: Restricted</h1>
      <p class="muted">${state.me ? 'This account isn’t an admin.' : 'Invalid discord account'}</p>
      ${state.me ? html`<a class="btn" href="/">Back to the board</a>` : html`<button type="button" class="btn btn-primary" data-action="sign-in">Sign in</button>`}
    </div></section>`);
    return null;
  }
  ensureStyles();

  let tab = TABS.some(([key]) => key === query.get('tab')) ? query.get('tab') : 'overview';
  let reportStatus = 'open';
  let playerQuery = '';
  let openReports = null;
  let alive = true;
  let searchTimer = 0;
  let latest = 0;

  main.innerHTML = String(html`<section class="page admin">
    <header class="page-head"><h1>Admin</h1><p>Reports, groups, players and the health of ${appName()}, all in one place.</p></header>
    <nav class="seg admin-tabs" id="admin-tabs" aria-label="Admin sections"></nav>
    <div class="admin-body" id="admin-body"></div>
  </section>`);
  const $ = (id) => main.querySelector(`#${id}`);

  const tabsHtml = () =>
    html`${TABS.map(([key, text, iconName]) => html`<button type="button" class="${cx('seg-btn', tab === key && 'is-on')}" data-admin-tab="${key}" aria-pressed="${tab === key}">${icon(iconName)}${text}${key === 'reports' && openReports ? html`<span class="badge badge-hot">${openReports}</span>` : ''}</button>`)}`;

  async function load({ quiet = false } = {}) {
    const mine = ++latest;
    const list = $('admin-list');
    if (!quiet) patch(list, loading());
    let content;
    try {
      if (tab === 'overview') {
        const data = await api('/admin/overview');
        openReports = data.stats.openReports;
        content = overviewHtml(data);
      } else if (tab === 'reports') {
        content = reportsHtml((await api(`/admin/reports?status=${reportStatus}`)).reports, reportStatus);
      } else if (tab === 'groups') {
        content = groupsHtml((await api('/admin/groups')).groups);
      } else if (tab === 'players') {
        content = playersHtml((await api(`/admin/users?q=${encodeURIComponent(playerQuery)}`)).users, playerQuery);
      } else {
        content = logHtml((await api('/admin/log')).log);
      }
    } catch (err) {
      content = html`<div class="panel center-panel"><p>${err.message}</p><button type="button" class="btn" data-action="admin-reload">Try again</button></div>`;
    }
    if (!alive || mine !== latest) return;
    patch($('admin-list'), content);
    patch($('admin-tabs'), tabsHtml());
  }

  // Each tab keeps its own controls (filters, search box) outside the part that reloads.
  function showTab() {
    history.replaceState(null, '', tab === 'overview' ? '/admin' : `/admin?tab=${tab}`);
    patch($('admin-tabs'), tabsHtml());
    let controls = '';
    if (tab === 'reports') {
      controls = html`<div class="seg" role="group" aria-label="Which reports">${REPORT_FILTERS.map(([key, text]) => html`<button type="button" class="${cx('seg-btn', reportStatus === key && 'is-on')}" data-report-status="${key}" aria-pressed="${reportStatus === key}">${text}</button>`)}</div>`;
    } else if (tab === 'players') {
      controls = html`<label class="search">${icon('search')}<span class="sr-only">Search players</span><input type="search" id="admin-q" value="${playerQuery}" placeholder="Player name, Discord name or ID" autocomplete="off" spellcheck="false"></label>`;
    }
    $('admin-body').innerHTML = String(html`${controls}<div id="admin-list"></div>`);
    load();
  }

  main.addEventListener('click', (event) => {
    const tabButton = event.target.closest('[data-admin-tab]');
    const filter = event.target.closest('[data-report-status]');
    if (tabButton && tabButton.dataset.adminTab !== tab) {
      tab = tabButton.dataset.adminTab;
      showTab();
    } else if (filter && filter.dataset.reportStatus !== reportStatus) {
      reportStatus = filter.dataset.reportStatus;
      showTab();
    }
  });
  main.addEventListener('input', (event) => {
    if (event.target.id !== 'admin-q') return;
    playerQuery = event.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => load({ quiet: true }), 250);
  });

  // Numbers stay fresh while the overview or group list is open.
  const ticker = setInterval(() => {
    if (!document.hidden && (tab === 'overview' || tab === 'groups')) load({ quiet: true });
  }, 20_000);
  const off = on('notify', (note) => {
    if (note.kind !== 'report') return;
    openReports = (openReports || 0) + 1;
    if (tab === 'reports' || tab === 'overview') load({ quiet: true });
    else patch($('admin-tabs'), tabsHtml());
  });

  page = { reload: (options) => load(options) };
  showTab();
  return () => {
    alive = false;
    clearInterval(ticker);
    clearTimeout(searchTimer);
    off();
    page = null;
  };
}

// ---- Actions -----------------------------------------------------------------------------

const post = (path, body) => api(path, { method: 'POST', body });

registerActions({
  'admin-reload': () => page?.reload(),
  async 'admin-ban'(el) {
    const name = el.dataset.name;
    const note = await askText({
      title: `Ban ${name}?`,
      body: 'They’re signed out straight away and removed from their groups. A Discord-linked account can’t sign in again; a guest could still make a new guest account.',
      label: 'Reason, for the log',
      placeholder: 'e.g. Harassment in group chat',
      confirm: 'Ban',
      danger: true,
    });
    if (note === null) return;
    await post(`/admin/users/${el.dataset.user}/ban`, { note });
    toast({ title: `${name} is banned`, kind: 'success' });
    page?.reload({ quiet: true });
  },
  async 'admin-unban'(el) {
    await busy(el, () => post(`/admin/users/${el.dataset.user}/unban`));
    toast({ title: `${el.dataset.name} is unbanned`, body: 'They can sign in again.', kind: 'success' });
    page?.reload({ quiet: true });
  },
  async 'admin-close-group'(el) {
    const ok = await confirmDialog({
      title: 'Close this group?',
      body: `“${el.dataset.name}” ends for everyone in it, they’re told a moderator closed it, and its Discord channel is deleted.`,
      confirm: 'Close group',
      danger: true,
    });
    if (!ok) return;
    await post(`/admin/groups/${el.dataset.group}/close`);
    toast({ title: 'Group closed', kind: 'success' });
    page?.reload({ quiet: true });
  },
  async 'admin-resolve'(el) {
    const note = await askText({ title: 'Mark this report resolved?', label: 'What you did, for the log', placeholder: 'e.g. Warned them, banned them, nothing needed', confirm: 'Mark resolved' });
    if (note === null) return;
    await post(`/admin/reports/${el.dataset.report}/resolve`, { note });
    toast({ title: 'Report resolved', kind: 'success' });
    page?.reload({ quiet: true });
  },
  async 'admin-reopen'(el) {
    await busy(el, () => post(`/admin/reports/${el.dataset.report}/resolve`, { status: 'open' }));
    page?.reload({ quiet: true });
  },
  async 'admin-discord-check'(el) {
    await busy(el, () => post('/admin/discord/check'));
    page?.reload({ quiet: true });
  },
  async 'admin-webhook-test'(el) {
    await busy(el, () => post('/admin/webhook/test'));
    toast({ title: 'Test sent', body: 'Check your Discord reports channel.', kind: 'success' });
    page?.reload({ quiet: true });
  },
});
