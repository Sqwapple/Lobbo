// Input validation. Every value from the client passes through one of these.
import { HttpError } from './lib/http.js';
import { blockedWord } from './automod.js';

// Control characters, zero-width spaces and bidi overrides (used to spoof text).
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;

// Text other players will see goes through auto-mod. Pass `moderated: false` for text that's
// only for moderators (reports, admin notes) or never shown (searches).
export function text(value, { field, max, required = false, multiline = false, moderated = true }) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text.`);
  let clean = value.normalize('NFC').replace(INVISIBLE, '');
  clean = multiline
    ? clean.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n')
    : clean.replace(/\s+/g, ' ');
  clean = clean.trim();
  if (required && !clean) throw new HttpError(400, `${field} is required.`);
  if ([...clean].length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer.`);
  const word = moderated && clean ? blockedWord(clean) : null;
  // `blocked` lets the app count it against the player (see automod.js).
  if (word) throw Object.assign(new HttpError(400, `${field} has a word that isn’t allowed here. Please change it.`), { blocked: { field, word } });
  return clean;
}

export function oneOf(value, allowed, field) {
  if (!allowed.includes(value)) throw new HttpError(400, `Choose a valid ${field}.`);
  return value;
}

export function someOf(values, allowed, field, max = Infinity) {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) throw new HttpError(400, `Invalid ${field}.`);
  const picked = [...new Set(values)];
  if (picked.some((value) => !allowed.includes(value))) throw new HttpError(400, `Invalid ${field}.`);
  if (picked.length > max) throw new HttpError(400, `Pick up to ${max} ${field}.`);
  return picked;
}

export function integer(value, { field, min, max }) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new HttpError(400, `${field} must be between ${min} and ${max}.`);
  }
  return number;
}

export const flag = (value) => value === true || value === 'true' || value === 1;

// The name a player goes by (stored as `gamertag` from the app's Xbox-only days).
export function gamertag(value) {
  const tag = text(value, { field: 'Player name', max: 20, required: true });
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.\-#]*$/u.test(tag)) {
    throw new HttpError(400, 'Player names can use letters, numbers, spaces and . _ - #');
  }
  return tag;
}

export function discordHandle(value) {
  const handle = text(value, { field: 'Discord username', max: 37 }).replace(/^@/, '');
  if (handle && !/^[\p{L}\p{N}_.]{2,32}(#\d{4})?$/u.test(handle)) {
    throw new HttpError(400, 'That doesn’t look like a Discord username.');
  }
  return handle;
}
