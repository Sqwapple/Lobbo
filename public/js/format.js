const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

export const isNow = (startAt) => !startAt || startAt - Date.now() <= MINUTE;

// "Now", "in 25 min", "in 2h 10m", "Sat 8:00 PM" — always in the viewer's own time zone.
export function startText(startAt) {
  if (isNow(startAt)) return 'Now';
  const diff = startAt - Date.now();
  if (diff < HOUR) return `in ${Math.max(1, Math.round(diff / MINUTE))} min`;
  if (diff < 12 * HOUR) {
    const hours = Math.floor(diff / HOUR);
    const minutes = Math.round((diff % HOUR) / MINUTE);
    return minutes ? `in ${hours}h ${minutes}m` : `in ${hours}h`;
  }
  return diff < 6 * DAY ? dayFormat.format(startAt) : dateFormat.format(startAt);
}

export function whenLong(startAt) {
  if (isNow(startAt)) return 'Playing now';
  return `${dateFormat.format(startAt)} (${startText(startAt)})`;
}

export function ago(ts) {
  const diff = Date.now() - ts;
  if (diff < 45_000) return 'just now';
  if (diff < HOUR) return `${Math.round(diff / MINUTE)} min ago`;
  if (diff < DAY) return `${Math.round(diff / HOUR)} h ago`;
  return `${Math.round(diff / DAY)} d ago`;
}

export const clock = (ts) => clockFormat.format(ts);
export const monthYear = (ts) => monthFormat.format(ts);

export function timeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local time';
  } catch {
    return 'your local time';
  }
}

// Value for <input type="datetime-local">, in local time.
export function toLocalInput(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
