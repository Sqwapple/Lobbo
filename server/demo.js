// Sample players and groups for local demos (`npm run demo`). Never enable this in production.
import { newGroupRecord } from './groups.js';
import { GAME_MAP } from './catalog.js';
import { randomId } from './lib/util.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const PLAYERS = [
  ['demo-nova', 'NovaStrike', { region: 'eu-west', platforms: ['pc'], commends: { teammate: 12, comms: 7, skilled: 5 } }],
  ['demo-pixel', 'PixelPaladin', { region: 'na-east', platforms: ['pc', 'ps'], commends: { friendly: 9, leader: 4 } }],
  ['demo-quiet', 'QuietStorm77', { region: 'na-west', platforms: ['ps'], commends: { skilled: 6 } }],
  ['demo-jess', 'RaidMomJess', { region: 'na-east', platforms: ['pc'], commends: { leader: 15, teammate: 11, comms: 8 } }],
  ['demo-salty', 'SaltySeaDog', { region: 'uk', platforms: ['series'], commends: { friendly: 4 } }],
  ['demo-kestrel', 'Kestrel', { region: 'eu-central', platforms: ['pc'], languages: ['de', 'en'], commends: { comms: 3 } }],
  ['demo-bolt', 'BoltAction', { region: 'na-central', platforms: ['series', 'pc'] }],
  ['demo-moss', 'MossyCobble', { region: 'oce', platforms: ['switch', 'pc'], commends: { friendly: 6, teammate: 2 } }],
  ['demo-taco', 'TurboTaco', { region: 'na-west', platforms: ['ps'], commends: { skilled: 8 } }],
  ['demo-nia', 'NightOwlNia', { region: 'uk', platforms: ['pc'], commends: { comms: 5, friendly: 5 } }],
  ['demo-gecko', 'GG Gecko', { region: 'eu-west', platforms: ['pc'] }],
  ['demo-frost', 'Frostbyte', { region: 'eu-north', platforms: ['pc'], commends: { skilled: 10, teammate: 3 } }],
  ['demo-koala', 'CaptainKoala', { region: 'oce', platforms: ['mobile', 'switch'] }],
  ['demo-velvet', 'VelvetThunder', { region: 'na-east', platforms: ['pc'], commends: { leader: 2 } }],
  ['demo-ember', 'EmberFox', { region: 'eu-west', platforms: ['pc'], languages: ['fr', 'en'] }],
  ['demo-orbit', 'OrbitalDrop', { region: 'na-central', platforms: ['ps'], commends: { teammate: 4 } }],
  ['demo-sunny', 'SunnySideUp', { region: 'uk', platforms: ['series'] }],
  ['demo-rook', 'RookieRook', { region: 'eu-west', platforms: ['pc'] }],
];

const GROUPS = [
  { host: 'demo-nova', members: ['demo-gecko', 'demo-rook'], gameId: 'counter-strike-2', activity: 'Premier', size: 5, joinMode: 'approval', mic: true, region: 'eu-west', language: 'en', skill: 'experienced', tags: ['Competitive', 'Ranked'], platforms: ['pc'], ago: 6,
    description: 'Premier push tonight, we’re around 15k. Need 2 who call out and don’t tilt after one bad half.' },
  { host: 'demo-jess', members: ['demo-pixel', 'demo-velvet', 'demo-orbit'], gameId: 'destiny-2', activity: 'Raid', size: 6, joinMode: 'approval', mic: true, region: 'na-east', language: 'en', skill: 'any', tags: ['Teaching', 'Beginner friendly'], platforms: ['series', 'pc', 'ps'], startIn: 120, ago: 40,
    description: 'Teaching run, first-timers welcome! I’ll explain every encounter. Just bring a mic and some patience.',
    chat: [['demo-jess', 'Welcome! Quick loadout check at the start time.'], ['demo-pixel', 'I can run Well of Radiance if we need it'], ['demo-velvet', 'first raid ever, a bit nervous haha'], ['demo-jess', 'You’ll be fine, that’s what this run is for 😄']] },
  { host: 'demo-salty', members: [], gameId: 'sea-of-thieves', activity: 'Galleon crew', size: 4, joinMode: 'open', mic: false, region: 'uk', language: 'en', skill: 'casual', tags: ['Chill', 'Funny'], platforms: ['series', 'one', 'pc'], ago: 3,
    description: 'Chill gold hoarding, maybe a fort if we spot one. Shanties encouraged.' },
  { host: 'demo-taco', members: ['demo-quiet', 'demo-bolt'], gameId: 'helldivers-2', activity: 'Super Helldive', size: 4, joinMode: 'open', mic: true, region: 'na-west', language: 'en', skill: 'experienced', tags: ['Grinding'], platforms: ['series', 'pc', 'ps'], ago: 9,
    description: 'Need 1 for D10 on the bot front. Bring anti-tank please.' },
  { host: 'demo-frost', members: [], gameId: 'rocket-league', activity: 'Ranked 2v2', size: 2, joinMode: 'open', mic: false, region: 'eu-north', language: 'any', skill: 'pro', tags: ['Competitive', 'Ranked'], platforms: ['pc', 'ps', 'switch'], ago: 2,
    description: 'C2 looking for a consistent 2s partner. Rotate properly and we’re good.' },
  { host: 'demo-nia', members: ['demo-sunny'], gameId: 'fortnite', activity: 'Zero Build Squads', size: 4, joinMode: 'open', mic: true, region: 'uk', language: 'en', skill: 'casual', tags: ['Chill', 'Late night'], platforms: ['series', 'pc', 'ps'], ago: 14,
    description: 'Late night zero build. No sweats, just vibes.' },
  { host: 'demo-moss', members: ['demo-koala', 'demo-rook'], gameId: 'minecraft', activity: 'Survival world', size: 6, joinMode: 'approval', mic: false, region: 'oce', language: 'en', skill: 'any', tags: ['Chill', 'Completionist'], platforms: ['pc', 'switch', 'mobile'], startIn: 60 * 20, ago: 120,
    description: 'Long-term survival world on a Realm. Building a mega base, need a redstone nerd and a farmer.' },
  { host: 'demo-quiet', members: ['demo-orbit', 'demo-bolt'], gameId: 'call-of-duty', activity: 'Warzone Quads', size: 4, joinMode: 'open', mic: true, region: 'na-west', language: 'en', skill: 'experienced', tags: ['Competitive'], platforms: ['series', 'pc', 'ps'], ago: 4,
    description: 'Need a 4th who plays for the win, not just kills.' },
  { host: 'demo-kestrel', members: [], gameId: 'elden-ring-nightreign', activity: 'Expedition', size: 3, joinMode: 'open', mic: true, region: 'eu-central', language: 'de', skill: 'casual', tags: ['Learning'], platforms: ['pc', 'ps'], ago: 11,
    description: 'Neu im Spiel, suche entspannte Mitspieler. Englisch geht auch.' },
  { host: 'demo-velvet', members: ['demo-pixel'], gameId: 'valorant', activity: 'Competitive', size: 5, joinMode: 'approval', mic: true, region: 'na-east', language: 'en', skill: 'experienced', tags: ['Ranked', 'No toxicity'], platforms: ['pc'], startIn: 45, ago: 25,
    description: 'Plat/Diamond stack, need a controller and an initiator. Chill comms, no flaming.' },
  { host: 'demo-pixel', members: ['demo-taco'], gameId: 'apex-legends', activity: 'Ranked', size: 3, joinMode: 'open', mic: true, region: 'na-east', language: 'en', skill: 'experienced', tags: ['Ranked', 'Strategy'], platforms: ['series', 'pc', 'ps'], adult: true, ago: 7,
    description: 'Plat 1 to Diamond push. Need a support main. 18+ only, we swear a lot.' },
  { host: 'demo-ember', members: ['demo-kestrel'], gameId: 'lethal-company', activity: 'Moon runs', size: 4, joinMode: 'open', mic: true, region: 'eu-west', language: 'any', skill: 'any', tags: ['Chill', 'Funny'], platforms: ['pc'], startIn: 180, ago: 60,
    description: 'Mostly screaming, occasionally hitting quota. New players very welcome.' },
  { host: 'demo-orbit', members: ['demo-koala'], gameId: 'diablo-iv', activity: 'The Pit', size: 4, joinMode: 'open', mic: false, region: 'any', language: 'en', skill: 'experienced', tags: ['Grinding'], platforms: ['series', 'pc', 'ps'], ago: 18,
    description: 'Pushing Pit tiers for glyph levels. Any build welcome.' },
  { host: 'demo-rook', members: ['demo-salty', 'demo-moss', 'demo-sunny', 'demo-ember'], gameId: 'marvel-rivals', activity: 'Competitive', size: 6, joinMode: 'open', mic: true, region: 'eu-west', language: 'en', skill: 'casual', tags: ['Chill'], platforms: ['series', 'pc', 'ps'], ago: 5,
    description: 'Need a strategist. We play for fun but we do try to win.' },
];

function removeDemoGroups(store, now) {
  const all = store.data.groups;
  for (const [id, group] of Object.entries(all)) {
    if (!group.demo) continue;
    if (group.discord?.channelId || group.discord?.orphanId) {
      // Keep it (closed) until the sweeper has deleted its Discord channel.
      group.discord.orphanId ??= group.discord.channelId;
      Object.assign(group.discord, { status: 'deleted', channelId: null, url: null });
      group.closedAt ??= now;
      continue;
    }
    delete all[id];
  }
}

// A normal start after a demo run: sample players and groups shouldn't look real.
export function clearDemoData(store) {
  removeDemoGroups(store, Date.now());
  for (const [id, user] of Object.entries(store.data.users)) if (user.demo) delete store.data.users[id];
  store.save();
}

export function seedDemo({ store, groups }) {
  const { users, groups: all } = store.data;
  const now = Date.now();

  removeDemoGroups(store, now);

  PLAYERS.forEach(([id, gamertag, extra], i) => {
    users[id] = {
      id,
      createdAt: now - (30 + i * 9) * DAY,
      gamertag,
      discord: null,
      discordHandle: gamertag.toLowerCase().replace(/[^a-z0-9_.]/g, ''),
      platforms: ['pc'],
      region: 'any',
      languages: ['en'],
      mic: true,
      adult: true,
      bio: '',
      autoShare: true,
      blocked: [],
      commends: {},
      demo: true,
      ...extra,
    };
  });

  for (const spec of GROUPS) {
    const createdAt = now - spec.ago * MINUTE;
    const at = (offset) => Math.min(now - 1000, createdAt + offset);
    const group = newGroupRecord({
      demo: true,
      hostId: spec.host,
      gameId: spec.gameId,
      gameName: GAME_MAP[spec.gameId].name,
      activity: spec.activity,
      size: spec.size,
      description: spec.description,
      joinMode: spec.joinMode,
      mic: spec.mic,
      region: spec.region,
      language: spec.language,
      skill: spec.skill,
      tags: spec.tags,
      platforms: spec.platforms,
      adult: Boolean(spec.adult),
      startAt: spec.startIn ? now + spec.startIn * MINUTE : null,
      createdAt,
      updatedAt: createdAt,
    });
    group.memberIds = [spec.host, ...spec.members];
    group.chat.push({ id: randomId(10), at: createdAt, kind: 'system', text: `${users[spec.host].gamertag} created the group.` });
    spec.members.forEach((id, i) => {
      group.chat.push({ id: randomId(10), at: at((i + 1) * 40_000), kind: 'system', text: `${users[id].gamertag} joined the group.` });
    });
    (spec.chat || []).forEach(([userId, text], i) => {
      group.chat.push({ id: randomId(10), at: at((spec.members.length + i + 1) * MINUTE), kind: 'user', userId, text });
    });
    for (const id of group.memberIds) group.contacts[id] = { gamertag: users[id].gamertag, discord: users[id].discordHandle };
    all[group.id] = group;
  }

  // Demo hosts accept join requests after a moment so the whole flow can be tried alone.
  groups.hooks.onRequest = (group, user) => {
    if (!group.demo || !users[group.hostId]?.demo) return;
    setTimeout(() => {
      if (group.closedAt || group.memberIds.length >= group.size || !group.pending.some((p) => p.userId === user.id)) return;
      try {
        groups.accept(group, users[group.hostId], user.id);
      } catch (err) {
        console.warn(`[demo] auto-accept failed: ${err.message}`);
      }
    }, 2500);
  };

  store.save();
}
