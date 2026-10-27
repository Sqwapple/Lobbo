// Keeps the latest warnings and errors in memory so the admin panel can show them
// without anyone digging through the host's logs.
import { inspect } from 'node:util';

const MAX = 100;
const entries = [];
let installed = false;

export function captureConsole() {
  if (installed) return;
  installed = true;
  for (const level of ['warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      const text = args
        .map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.stack || arg.message : inspect(arg, { depth: 2, breakLength: Infinity })))
        .join(' ');
      entries.push({ at: Date.now(), level, text: text.slice(0, 1000) });
      if (entries.length > MAX) entries.shift();
      original(...args);
    };
  }
}

// Newest first.
export const recentLogs = () => [...entries].reverse();
