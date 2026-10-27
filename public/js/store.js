// App state plus the live connection that keeps it current.
import { api } from './api.js';

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
}

export function emit(event, payload) {
  for (const fn of [...(listeners.get(event) || [])]) {
    try {
      fn(payload);
    } catch (err) {
      console.error(err);
    }
  }
}

export const state = {
  me: null,
  config: {},
  catalog: { games: [], platforms: [], regions: [], languages: [], skills: [], tags: [], commends: [], reportReasons: [] },
  games: new Map(),
  groups: new Map(), // every group on the board (public view)
  details: new Map(), // groups I host, joined, asked to join or was invited to (private view)
  stats: { online: 0, openGroups: 0, openSlots: 0, partiesToday: 0 },
  connection: 'connecting',
  everConnected: false,
  ready: false,
};

const PARTICIPANT = ['host', 'member', 'pending', 'invited', 'alumni'];

export async function bootstrap() {
  const data = await api('/bootstrap');
  state.config = data.config;
  state.catalog = data.catalog;
  state.games = new Map(data.catalog.games.map((game) => [game.id, game]));
  setMe(data.me, { silent: true });
}

// 'auth' fires when a different person is signed in (or out): views re-render from scratch.
export function setMe(me, { silent = false } = {}) {
  const switched = (state.me?.id || null) !== (me?.id || null);
  state.me = me;
  if (switched) state.details = new Map();
  if (silent) return;
  emit('me');
  if (switched) emit('auth');
}

// Stores a group detail from the API or the live feed, keeping chat we already loaded.
export function mergeDetail(detail) {
  const previous = state.details.get(detail.id);
  const merged = {
    ...detail,
    chat: detail.chat ?? previous?.chat ?? null,
    people: { ...(previous?.people || {}), ...(detail.people || {}) },
  };
  if (PARTICIPANT.includes(detail.role)) state.details.set(detail.id, merged);
  else state.details.delete(detail.id);
  emit('details');
  emit(`group:${detail.id}`);
  return merged;
}

let source = null;
let retryTimer = null;

export function connect() {
  clearTimeout(retryTimer);
  source?.close();
  state.connection = 'connecting';
  emit('connection');

  const events = new EventSource('/api/events');
  source = events;
  const current = () => source === events;

  events.onopen = () => {
    if (!current()) return;
    state.connection = 'online';
    state.everConnected = true;
    emit('connection');
  };
  events.onerror = () => {
    if (!current()) return;
    if (events.readyState === EventSource.CLOSED) {
      state.connection = 'offline';
      retryTimer = setTimeout(connect, 5000);
    } else {
      state.connection = 'connecting';
    }
    emit('connection');
  };

  const listen = (name, fn) =>
    events.addEventListener(name, (event) => {
      if (!current()) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      fn(data);
    });

  listen('snapshot', (data) => {
    if ((data.me?.id || null) !== (state.me?.id || null)) {
      setMe(data.me); // session expired or changed in another tab; 'auth' reconnects
      return;
    }
    if (data.me) state.me = data.me;
    state.groups = new Map(data.groups.map((g) => [g.id, g]));
    const previous = state.details;
    state.details = new Map();
    for (const detail of data.details) {
      const old = previous.get(detail.id);
      state.details.set(detail.id, { ...detail, chat: old?.chat ?? null, people: { ...(old?.people || {}), ...(detail.people || {}) } });
    }
    state.stats = data.stats;
    state.ready = true;
    for (const event of ['me', 'groups', 'details', 'stats', 'snapshot']) emit(event);
  });

  listen('group', (group) => {
    state.groups.set(group.id, group);
    emit('groups');
    emit(`group:${group.id}`);
  });

  listen('group:remove', ({ id }) => {
    state.groups.delete(id);
    emit('groups');
    emit(`group:${id}`);
  });

  listen('detail', (detail) => mergeDetail(detail));

  listen('detail:remove', ({ id }) => {
    state.details.delete(id);
    emit('details');
    emit(`group:${id}`);
  });

  listen('chat', ({ groupId, message, person }) => {
    const detail = state.details.get(groupId);
    if (detail) {
      if (person) detail.people = { ...detail.people, [person.id]: person };
      if (detail.chat && !detail.chat.some((m) => m.id === message.id)) detail.chat.push(message);
    }
    emit(`chat:${groupId}`, message);
  });

  listen('notify', (note) => emit('notify', note));

  listen('stats', (stats) => {
    state.stats = stats;
    emit('stats');
  });

  listen('me', (me) => {
    if (me.id !== state.me?.id) return;
    state.me = me;
    emit('me');
  });
}
