// Auto-mod: turns away slurs in everything players write for others to see (names, bios, group
// posts, join notes and chat), using the list in blocked-words.txt. Each blocked try is logged for
// the admin panel, and a player who keeps trying is muted for a day.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './lib/http.js';
import { withinLimit } from './lib/ratelimit.js';
import * as modlog from './modlog.js';

const LIST_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'blocked-words.txt');
const HOUR = 3600_000;
const STRIKES = 5; // blocked tries within an hour that get a player muted
const MUTE_HOURS = 24;

// Request fields that hold text other players see. Muted players can't fill these in.
const TEXT_FIELDS = ['gamertag', 'bio', 'discordHandle', 'activity', 'description', 'gameName', 'note', 'text'];

// Characters people swap in to get past filters: lookalike letters from other alphabets,
// then numbers and symbols.
const LOOKALIKES = {
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ё: 'e', г: 'r', һ: 'h', н: 'h', і: 'i', ї: 'i', ј: 'j', к: 'k', ӏ: 'l',
  м: 'm', о: 'o', р: 'p', ԛ: 'q', ѕ: 's', т: 't', у: 'y', х: 'x', ԝ: 'w', ɡ: 'g', ı: 'i',
  α: 'a', β: 'b', γ: 'y', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g',
  '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't', '€': 'e',
};

// Lower case and plain letters: "R4CC00N" and full-width or accented look-alikes all become the same
// letters. Anything that isn't a-z afterwards separates words.
export function normalize(text) {
  return [...String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()].map((ch) => LOOKALIKES[ch] ?? ch).join('');
}

// Each letter may be repeated (raaaccoon), and i and l stand in for each other, since 1 and | could be either.
const SIMILAR = { i: '[il]', l: '[il]' };
const lettersPattern = (word) => word.replace(/(.)\1*/g, (run, ch) => `${SIMILAR[ch] || ch}${run.length > 1 ? `{${run.length},}` : '+'}`);

function loadList() {
  let text = '';
  try {
    text = fs.readFileSync(LIST_FILE, 'utf8');
  } catch (err) {
    console.warn(`[automod] Couldn't read ${LIST_FILE} (${err.message}), so nothing is being blocked.`);
  }
  const rules = [];
  const allowed = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const mark = line[0] === '=' || line[0] === '!' ? line[0] : '';
    const word = normalize(mark ? line.slice(1) : line).replace(/[^a-z]/g, '');
    if (!word) continue;
    if (mark === '!') allowed.add(word);
    else if (mark === '=') rules.push({ word, whole: true, regex: new RegExp(`^${lettersPattern(word)}(?:e?s)?$`) });
    else rules.push({ word, whole: false, regex: new RegExp(lettersPattern(word)) });
  }
  return { rules, allowed };
}

const { rules, allowed } = loadList();

// The list as loaded, for the tests.
export const blockList = () => ({ entries: rules.map(({ word, whole }) => ({ word, whole })), allowed: [...allowed] });

// The list entry `text` falls foul of, or null if it's fine.
export function blockedWord(text) {
  const words = normalize(text).split(/[^a-z]+/).filter((word) => word && !allowed.has(word));
  // Letters spelled out one at a time ("w o r d", "w.o.r.d") count as a word too.
  const spelled = (words.join(' ').match(/\b[a-z](?: [a-z]\b)+/g) || []).map((run) => run.replace(/ /g, ''));
  // Run together, so splitting a word up ("wo rd") or hiding it in another ("xXwordXx") can't sneak
  // an anywhere entry past.
  const joined = words.join('');
  const rule = rules.find((r) => (r.whole ? words.some((w) => r.regex.test(w)) || spelled.some((w) => r.regex.test(w)) : r.regex.test(joined)));
  return rule ? rule.word : null;
}

// "raccoon" would show as "r*****n" in logs, so the admin panel shows which entry matched without repeating it.
const mask = (word) => `${word[0]}${'*'.repeat(Math.max(word.length - 2, 1))}${word.length > 2 ? word.at(-1) : ''}`;

export function createAutomod({ store }) {
  const nameOf = (user) => user.gamertag || user.discord?.username || 'a player';

  // A blocked try (see validate.js). Logged for the admin panel; the fifth within an hour mutes the player.
  function strike(ctx, { field, word }) {
    const user = ctx.user;
    console.warn(`[automod] Blocked ${field.toLowerCase()} from ${user ? nameOf(user) : 'someone signing up'} (matched "${mask(word)}").`);
    if (!user || withinLimit(`automod:${user.id}`, STRIKES - 1, HOUR) || user.mutedUntil > Date.now()) return;
    user.mutedUntil = Date.now() + MUTE_HOURS * HOUR;
    store.save();
    console.warn(`[automod] Muted ${nameOf(user)} for ${MUTE_HOURS} hours after ${STRIKES} blocked tries in an hour.`);
    modlog.postAutoMute(user, MUTE_HOURS);
  }

  // Muted players can't write anything others would see, but can still play, leave groups and report.
  function checkMuted(ctx) {
    const until = ctx.user?.mutedUntil;
    if (!until || until <= Date.now() || ctx.path.startsWith('/api/admin/') || ctx.path === '/api/reports') return;
    if (TEXT_FIELDS.some((key) => typeof ctx.body[key] === 'string' && ctx.body[key].trim())) {
      const hours = Math.ceil((until - Date.now()) / HOUR);
      throw new HttpError(403, `You’re muted for ${hours === 1 ? 'about an hour' : `another ${hours} hours`}, because auto-mod blocked several of your messages.`);
    }
  }

  return { strike, checkMuted };
}
