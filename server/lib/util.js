import crypto from 'node:crypto';

// No look-alike characters (0/O, 1/l/I) so IDs survive being read out loud.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';

export function randomId(length = 10) {
  const bytes = crypto.randomBytes(length);
  let id = '';
  for (let i = 0; i < length; i++) id += ALPHABET[bytes[i] % ALPHABET.length];
  return id;
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('base64url');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Encrypts values at rest (used for Discord OAuth tokens) with a key derived from SESSION_SECRET.
export function createSealer(secret) {
  // Keeps the app's original name on purpose: changing it would make every saved Discord login unreadable.
  const key = crypto.createHash('sha256').update(`rally-token-key:${secret}`).digest();
  return {
    seal(value) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
    },
    open(sealed) {
      try {
        const [iv, tag, data] = String(sealed).split('.').map((part) => Buffer.from(part, 'base64url'));
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
      } catch {
        return null;
      }
    },
  };
}
