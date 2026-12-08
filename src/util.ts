export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

export const store = {
  get<T>(key: string, def: T): T {
    try { const s = localStorage.getItem('t4f.' + key); return s ? JSON.parse(s) : def; } catch { return def; }
  },
  set(key: string, v: any) {
    try { localStorage.setItem('t4f.' + key, JSON.stringify(v)); } catch { /* quota */ }
  },
};

export function debounce<T extends (...a: any[]) => void>(fn: T, ms: number): T {
  let h: any;
  return ((...a: any[]) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }) as T;
}

/**
 * Interval that keeps its pace in a background tab. Browsers slow a hidden page's own timers down (to once a minute
 * after a few minutes), which would make alarms late; a worker's timer is left alone.
 */
const beats: { fn: () => void; ms: number; next: number }[] = [];
let beatOn = false;
export function beat(fn: () => void, ms: number) {
  beats.push({ fn, ms, next: Date.now() + ms });
  if (beatOn) return;
  beatOn = true;
  const run = () => { const now = Date.now(); for (const b of beats) if (now >= b.next) { b.next = now + b.ms; try { b.fn(); } catch (e) { console.warn('beat', e); } } };
  let plain = false; const fallback = () => { if (!plain) { plain = true; setInterval(run, 250); } };
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},250)'], { type: 'text/javascript' })));
    w.onmessage = run; w.onerror = fallback;
  } catch { fallback(); }
}

// ---------- colours ----------
export function parseColor(c: string): [number, number, number, number] {
  if (!c) return [0, 0, 0, 1];
  c = c.trim();
  if (c[0] === '#') {
    let x = c.slice(1);
    if (x.length === 3 || x.length === 4) x = x.split('').map((ch) => ch + ch).join('');
    const n = parseInt(x.slice(0, 6), 16);
    const a = x.length === 8 ? parseInt(x.slice(6, 8), 16) / 255 : 1;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
  }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (m) {
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0] || 0, p[1] || 0, p[2] || 0, p.length > 3 ? p[3] : 1];
  }
  return [128, 128, 128, 1];
}
export function rgba(r: number, g: number, b: number, a = 1): string {
  return a >= 1 ? '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${+a.toFixed(3)})`;
}
/** Multiply the alpha of a css colour. */
export function withAlpha(c: string, a: number): string {
  const p = parseColor(c);
  return rgba(p[0], p[1], p[2], p[3] * a);
}
export function setAlpha(c: string, a: number): string {
  const p = parseColor(c);
  return rgba(p[0], p[1], p[2], a);
}
export function toHex(c: string): string { const p = parseColor(c); return rgba(p[0], p[1], p[2], 1); }

// ---------- numbers ----------
export function decimalsFor(tick: number): number {
  if (!tick || tick <= 0) return 2;
  let d = 0, t = tick;
  while (d < 10 && Math.abs(t - Math.round(t)) > 1e-9) { t *= 10; d++; }
  return d;
}
export function fmtNum(v: number, dec: number): string {
  if (v == null || isNaN(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
export function fmtCompact(v: number): string {
  if (v == null || isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'K';
  if (a >= 100 || Number.isInteger(v)) return v.toFixed(0);
  return v.toFixed(2);
}
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

// ---------- time zones ----------
const fmtCache = new Map<string, Intl.DateTimeFormat>();
const offCache = new Map<string, Map<number, number>>();
export const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function resolveZone(zone: string): string { return !zone || zone === 'local' ? LOCAL_TZ : zone; }

/** Offset in ms to add to a UTC timestamp to get wall clock time in the zone. */
export function tzOffset(t: number, zone: string): number {
  zone = resolveZone(zone);
  if (zone === 'UTC') return 0;
  let m = offCache.get(zone);
  if (!m) { m = new Map(); offCache.set(zone, m); }
  const key = Math.floor(t / 3600000);
  let o = m.get(key);
  if (o !== undefined) return o;
  let f = fmtCache.get(zone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    } catch { f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); }
    fmtCache.set(zone, f);
  }
  const base = key * 3600000;
  const p: any = {};
  for (const part of f.formatToParts(base)) p[part.type] = +part.value;
  o = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - base;
  m.set(key, o);
  return o;
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p2 = (n: number) => (n < 10 ? '0' + n : '' + n);

/** Full date/time label. `daily` skips the time and ignores the zone. */
export function fmtDateTime(t: number, zone: string, daily: boolean, seconds = false): string {
  const d = new Date(daily ? t : t + tzOffset(t, zone));
  let s = `${DAYS[d.getUTCDay()]} ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} '${p2(d.getUTCFullYear() % 100)}`;
  if (!daily) s += `  ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` + (seconds ? ':' + p2(d.getUTCSeconds()) : '');
  return s;
}
export function fmtClock(t: number, zone: string): string {
  const d = new Date(t + tzOffset(t, zone));
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}
export function fmtDuration(ms: number): string {
  ms = Math.abs(ms);
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m` + (s ? ` ${s}s` : '');
  return `${s}s`;
}
export function fmtCountdown(ms: number): string {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}:${p2(m)}:${p2(ss)}`;
  return `${p2(m)}:${p2(ss)}`;
}

export const TIMEZONES: [string, string][] = [
  ['local', 'Local time'], ['UTC', 'UTC'], ['America/New_York', 'New York'], ['America/Chicago', 'Chicago (CME)'],
  ['America/Denver', 'Denver'], ['America/Los_Angeles', 'Los Angeles'], ['America/Sao_Paulo', 'São Paulo'],
  ['Europe/London', 'London'], ['Europe/Berlin', 'Berlin'], ['Europe/Budapest', 'Budapest'], ['Europe/Moscow', 'Moscow'],
  ['Asia/Dubai', 'Dubai'], ['Asia/Kolkata', 'Kolkata'], ['Asia/Singapore', 'Singapore'], ['Asia/Hong_Kong', 'Hong Kong'],
  ['Asia/Tokyo', 'Tokyo'], ['Australia/Sydney', 'Sydney'],
];

/** Futures trading day index: sessions roll at 18:00 New York. */
export function tradingDay(t: number): number {
  return Math.floor((t + tzOffset(t, 'America/New_York') + 6 * 3600000) / 86400000);
}

export function download(name: string, data: Blob | string, mime = 'application/json') {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
