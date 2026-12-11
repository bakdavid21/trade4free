import { Bar, SymbolInfo, Timeframe, tfMs } from '../types';
import { beat, store } from '../util';

export interface SubHandlers {
  onHistory(bars: Bar[], info: SymbolInfo): void;
  onBar(bar: Bar, isNew: boolean): void;
  onError(msg: string): void;
}
export interface Subscription {
  unsubscribe(): void;
  /** Older bars than the ones already delivered (empty when exhausted). */
  loadMore(): Promise<Bar[]>;
  /** The candles of a time span, wherever it lies; null when it could not be fetched. Not offered by every feed. */
  range?(fromMs: number, toMs: number): Promise<Bar[] | null>;
}
export interface Quote { symbol: string; last: number; prevClose: number; tick?: number }
export interface Feed {
  id: 'demo' | 'ninja';
  search(q: string): Promise<SymbolInfo[]>;
  subscribe(symbol: string, tf: Timeframe, h: SubHandlers): Subscription;
  quotes(symbol: string, cb: (q: Quote) => void): () => void;
}

// ---------------------------------------------------------------------
// Trading: accounts, positions, working orders.
export interface TPos { symbol: string; qty: number; avg: number; pnl: number; tick: number; pv: number }
export interface TOrder { id: number; symbol: string; side: 'buy' | 'sell'; type: 'market' | 'limit' | 'stop' | 'stoplimit' | 'other'; qty: number; filled: number; limit: number; stop: number; state: string; name: string; tick: number; pv: number }
export interface TAccount { name: string; connected: boolean; cash: number; netliq: number; realized: number; unrealized: number; positions: TPos[]; orders: TOrder[] }
export interface TConn { name: string; status: string; price: string }
export interface OrderReq { account: string; symbol: string; side: 'buy' | 'sell'; type: 'market' | 'limit' | 'stop'; qty: number; price?: number; sl?: number; tp?: number }
/** One fill. */
export interface Exec { id: string; account: string; symbol: string; t: number; side: 'buy' | 'sell'; qty: number; price: number; comm: number; name: string; tick: number; pv: number }
export interface Broker {
  onExec: (e: Exec) => void;
  /** Fills of the last N days. */
  history(days: number): Promise<Exec[]>;
  id: 'paper' | 'ninja' | 'backtest';
  accounts: TAccount[];
  ready: boolean;
  onChange: () => void;
  onNotice: (level: string, message: string) => void;
  order(o: OrderReq): Promise<string | null>;
  modify(id: number, price: number, qty?: number): void;
  cancel(id: number): void;
  flatten(account: string, symbol: string): void;
  cancelAll(account: string, symbol: string): void;
}

// =====================================================================
// Demo feed: deterministic simulated prices so the app works offline.
// =====================================================================
interface DemoSym { root: string; description: string; exchange: string; base: number; tick: number; pv: number; vol: number }
const DEMO: DemoSym[] = [
  { root: 'ES', description: 'E-mini S&P 500', exchange: 'CME', base: 6850, tick: 0.25, pv: 50, vol: 0.55 },
  { root: 'NQ', description: 'E-mini Nasdaq-100', exchange: 'CME', base: 25200, tick: 0.25, pv: 20, vol: 0.75 },
  { root: 'MES', description: 'Micro E-mini S&P 500', exchange: 'CME', base: 6850, tick: 0.25, pv: 5, vol: 0.55 },
  { root: 'MNQ', description: 'Micro E-mini Nasdaq-100', exchange: 'CME', base: 25200, tick: 0.25, pv: 2, vol: 0.75 },
  { root: 'YM', description: 'E-mini Dow', exchange: 'CBOT', base: 47800, tick: 1, pv: 5, vol: 0.5 },
  { root: 'RTY', description: 'E-mini Russell 2000', exchange: 'CME', base: 2480, tick: 0.1, pv: 50, vol: 0.8 },
  { root: 'CL', description: 'Crude Oil', exchange: 'NYMEX', base: 61.4, tick: 0.01, pv: 1000, vol: 1.2 },
  { root: 'MCL', description: 'Micro Crude Oil', exchange: 'NYMEX', base: 61.4, tick: 0.01, pv: 100, vol: 1.2 },
  { root: 'GC', description: 'Gold', exchange: 'COMEX', base: 4180, tick: 0.1, pv: 100, vol: 0.6 },
  { root: 'MGC', description: 'Micro Gold', exchange: 'COMEX', base: 4180, tick: 0.1, pv: 10, vol: 0.6 },
  { root: 'SI', description: 'Silver', exchange: 'COMEX', base: 52.3, tick: 0.005, pv: 5000, vol: 1.1 },
  { root: 'HG', description: 'Copper', exchange: 'COMEX', base: 5.12, tick: 0.0005, pv: 25000, vol: 0.9 },
  { root: 'NG', description: 'Natural Gas', exchange: 'NYMEX', base: 4.35, tick: 0.001, pv: 10000, vol: 1.8 },
  { root: '6E', description: 'Euro FX', exchange: 'CME', base: 1.1642, tick: 0.00005, pv: 125000, vol: 0.25 },
  { root: '6J', description: 'Japanese Yen', exchange: 'CME', base: 0.006512, tick: 0.0000005, pv: 12500000, vol: 0.35 },
  { root: '6B', description: 'British Pound', exchange: 'CME', base: 1.3284, tick: 0.0001, pv: 62500, vol: 0.3 },
  { root: 'ZB', description: '30-Year T-Bond', exchange: 'CBOT', base: 117.5, tick: 0.03125, pv: 1000, vol: 0.35 },
  { root: 'ZN', description: '10-Year T-Note', exchange: 'CBOT', base: 112.8, tick: 0.015625, pv: 1000, vol: 0.2 },
  { root: 'MBT', description: 'Micro Bitcoin', exchange: 'CME', base: 96400, tick: 5, pv: 0.1, vol: 1.6 },
];

function hash(n: number, seed: number): number {
  let x = (n ^ seed) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function noise(x: number, seed: number): number {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return (hash(i, seed) * (1 - u) + hash(i + 1, seed) * u) * 2 - 1;
}
const OCT = [20e3, 60e3, 240e3, 900e3, 3600e3, 4 * 3600e3, 16 * 3600e3, 3 * 86400e3, 12 * 86400e3, 48 * 86400e3, 190 * 86400e3, 730 * 86400e3]
  .map((period) => ({ period, amp: 0.00033 * Math.sqrt(period / 60000) }));

function seedOf(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h | 0; }

const ALIAS: Record<string, string> = { MES: 'ES', MNQ: 'NQ', MCL: 'CL', MGC: 'GC', MYM: 'YM', M2K: 'RTY' };
const demoSeed = (root: string) => seedOf(ALIAS[root] || root);
function demoPrice(t: number, s: DemoSym, seed: number): number {
  let sum = 0;
  for (let k = 0; k < OCT.length; k++) sum += OCT[k].amp * noise(t / OCT[k].period, seed + k * 7919);
  return s.base * Math.exp(sum * s.vol);
}
function demoBar(t0: number, dur: number, end: number, s: DemoSym, seed: number): Bar {
  const rnd = (p: number) => Math.round(p / s.tick) * s.tick;
  const span = end - t0;
  const k = Math.max(4, Math.min(28, Math.round(span / 4000)));
  let o = demoPrice(t0, s, seed), c = demoPrice(end, s, seed), h = Math.max(o, c), l = Math.min(o, c);
  for (let i = 1; i < k; i++) { const p = demoPrice(t0 + (span * i) / k, s, seed); if (p > h) h = p; if (p < l) l = p; }
  const act = 0.4 + hash(Math.floor(t0 / 1000), seed ^ 0x5bd1e995) * 1.2 + (Math.abs(c - o) / o) * 900;
  const v = Math.max(1, Math.round((span / 60000) * 1400 * act * (0.6 + 0.4 * Math.sin(t0 / 13750000) ** 2)));
  return { t: t0, o: rnd(o), h: rnd(h), l: rnd(l), c: rnd(c), v };
}
function demoDur(tf: Timeframe): number {
  const ms = tfMs(tf);
  if (ms) return ms;
  // tick / volume / range charts are approximated with short time bars in demo mode
  return Math.max(1000, Math.round((tf.n / (tf.unit === 'range' ? 0.02 : tf.unit === 'volume' ? 25 : 5)) * 1000));
}
function frontMonth(): string {
  const d = new Date();
  let y = d.getUTCFullYear();
  let m = [3, 6, 9, 12].find((q) => d.getUTCMonth() + 1 < q || (d.getUTCMonth() + 1 === q && d.getUTCDate() < 10));
  if (!m) { m = 3; y++; }
  return `${m < 10 ? '0' + m : m}-${String(y % 100).padStart(2, '0')}`;
}
function demoFind(symbol: string): DemoSym {
  const root = symbol.trim().split(' ')[0].toUpperCase();
  return DEMO.find((s) => s.root === root) || { root, description: root + ' (simulated)', exchange: 'DEMO', base: 20 + (Math.abs(seedOf(root)) % 4000) / 10, tick: 0.01, pv: 1, vol: 0.9 };
}
function demoInfo(s: DemoSym): SymbolInfo {
  return { symbol: s.exchange === 'DEMO' ? s.root : `${s.root} ${frontMonth()}`, description: s.description, exchange: s.exchange, type: 'future', tickSize: s.tick, pointValue: s.pv };
}

export class DemoFeed implements Feed {
  id = 'demo' as const;
  async search(q: string): Promise<SymbolInfo[]> {
    const u = q.trim().toUpperCase();
    const list = DEMO.filter((s) => !u || s.root.startsWith(u) || s.description.toUpperCase().includes(u)).map(demoInfo);
    if (u && !list.some((s) => s.symbol.split(' ')[0] === u) && /^[A-Z0-9.]{1,8}$/.test(u)) list.push(demoInfo(demoFind(u)));
    return list;
  }
  subscribe(symbol: string, tf: Timeframe, h: SubHandlers): Subscription {
    const s = demoFind(symbol), seed = demoSeed(s.root), dur = demoDur(tf);
    const off = tf.unit === 'week' ? 4 * 86400000 : 0; // weeks start on Monday
    const align = (t: number) => Math.floor((t - off) / dur) * dur + off;
    const N = 1500;
    const range = (from: number, n: number, now: number) => {
      const out: Bar[] = [];
      for (let i = 0; i < n; i++) { const t0 = from + i * dur; out.push(demoBar(t0, dur, Math.min(t0 + dur, now), s, seed)); }
      return out;
    };
    const now = Date.now();
    let earliest = align(now) - (N - 1) * dur;
    let last = align(now);
    let dead = false;
    setTimeout(() => { if (!dead) h.onHistory(range(earliest, N, now), demoInfo(s)); }, 60);
    const timer = setInterval(() => {
      const t = Date.now(), cur = align(t);
      if (cur > last) { h.onBar(demoBar(last, dur, last + dur, s, seed), false); last = cur; h.onBar(demoBar(cur, dur, t, s, seed), true); }
      else h.onBar(demoBar(cur, dur, t, s, seed), false);
    }, 350);
    return {
      unsubscribe() { dead = true; clearInterval(timer); },
      async loadMore() {
        if (dead) return [];
        const from = earliest - N * dur;
        if (from < Date.UTC(1995, 0, 1)) return [];
        const bars = range(from, N, Date.now());
        earliest = from;
        return bars;
      },
    };
  }
  quotes(symbol: string, cb: (q: Quote) => void): () => void {
    const s = demoFind(symbol), seed = demoSeed(s.root);
    const rnd = (p: number) => Math.round(p / s.tick) * s.tick;
    const fire = () => { const t = Date.now(); cb({ symbol, last: rnd(demoPrice(t, s, seed)), prevClose: rnd(demoPrice(Math.floor(t / 86400000) * 86400000, s, seed)), tick: s.tick }); };
    const timer = setInterval(fire, 1000);
    setTimeout(fire, 30);
    return () => clearInterval(timer);
  }
}

// =====================================================================
// NinjaTrader feed: talks to the Trade4FreeBridge add-on over WebSocket.
// =====================================================================
interface NSub { cur?: Bar; timer?: any; id: number; symbol: string; tf: Timeframe; h: SubHandlers; n: number; earliestRaw: number; span: number; empty: number; more: Map<number, (b: Bar[]) => void>; ranges: Map<number, (b: Bar[] | null) => void>; dead: boolean }

const HOST = location.hostname;
/** True when this page was opened from another device (a phone) through the bridge, not on the NinjaTrader computer. */
export const PHONE = !(HOST === '' || HOST === 'localhost' || HOST === '127.0.0.1' || HOST === '[::1]' || HOST.endsWith('.localhost'));
/** The pairing key arrives once in the link (#k=...), is kept on the device and taken out of the address bar. */
function pairingKey(): string {
  const m = /[#&]k=([\w-]+)/.exec(location.hash);
  if (m) { store.set('phoneKey', m[1]); try { history.replaceState(null, '', location.pathname + location.search); } catch { /* keep the hash */ } }
  return store.get('phoneKey', '');
}
export const PHONE_KEY = PHONE ? pairingKey() : '';
export const BRIDGE_URL = PHONE ? `ws://${location.host}/` : 'ws://127.0.0.1:47800/';
/** Phone access settings, as the bridge reports them to the app on the NinjaTrader computer. */
export interface RemoteInfo { on: boolean; trade: boolean; tsOnly?: boolean; key: string; port: number; phones: number; host: string; ips: string[] }

/** Copy trading as the bridge reports it: the leader account, its followers and whether it is running. */
export interface CopyInfo { on: boolean; leader: string; /** the leader's contracts in the group */ base: number; stops: boolean; n: number; level: string; msg: string; followers: { name: string; /** this account's contracts in the group */ qty: number; state: string }[]; accounts: string[] }

export class NinjaFeed implements Feed, Broker {
  id = 'ninja' as const;
  connected = false;
  version = '';
  onStatus: () => void = () => {};
  private ws: WebSocket | null = null;
  private subs = new Map<number, NSub>();
  private nextId = 1;
  private searches = new Map<number, (r: SymbolInfo[]) => void>();
  private qsubs = new Map<string, Set<(q: Quote) => void>>();
  /** This device may place, change and cancel orders (a phone only when that is switched on at the computer). */
  orders = true;
  remote: RemoteInfo | null = null;
  onRemote: () => void = () => {};
  onLayout: (json: string) => void = () => {};
  /** on | off | trade|on | trade|off | scope|ts | scope|all | newkey | status. The bridge only listens to the computer's own app. */
  setRemote(cmd: string) { this.send('remote|' + cmd); }
  /** Leaves the computer's chart layout with the bridge so a phone can copy it. */
  putLayout(json: string) { if (this.remote?.on) this.send('put|' + json); }
  askLayout() { this.send('get'); }
  copy: CopyInfo | null = null;
  onCopy: () => void = () => {};
  /** set|leader|leaderContracts|1|account:contracts|… | on | off | flat. Settings and switching on only work from the computer's own app. */
  copyCmd(cmd: string) { this.send('copy|' + cmd); }
  /** Manual lockouts as the bridge reports them: account name to the time it ends (this device's clock). */
  locks = new Map<string, number>();
  /** Longest lockout the bridge accepts, in minutes. */
  lockMax = 10080;
  private lockTimer = 0;
  /** When the lockout of this account ends, or 0 when it is not locked. */
  lockedUntil(account: string): number { const u = this.locks.get(account) || 0; return u > Date.now() ? u : 0; }
  /** Locks an account ('*' = every account) for some minutes; optionally closes its positions and cancels its orders. It cannot be undone. */
  lock(account: string, minutes: number, flatten: boolean) { this.send(`lock|${account.replace(/\|/g, '')}|${Math.round(minutes)}|${flatten ? 1 : 0}`); }
  private enabled = false;
  private beating = false;
  private retryAt = 0;
  private tries = 0;
  private lostAt = 0;
  /** A live connection dropped a moment ago and is being restored: keep the charts on NinjaTrader meanwhile. */
  get holding() { return this.enabled && !this.connected && Date.now() - this.lostAt < 20000; }
  // --- trading
  canTrade = false;
  conns: TConn[] = [];
  accounts: TAccount[] = [];
  onChange: () => void = () => {};
  onNotice: (level: string, message: string) => void = () => {};
  onLocks: () => void = () => {};
  private acks = new Map<number, (err: string | null) => void>();
  private hist = new Map<number, (list: Exec[]) => void>();
  onExec: (e: Exec) => void = () => {};
  history(days: number): Promise<Exec[]> {
    return new Promise((res) => {
      if (!this.ready) return res([]);
      const id = this.nextId++;
      this.hist.set(id, res);
      this.send(`execs|${id}|${days}`);
      setTimeout(() => { if (this.hist.delete(id)) res([]); }, 20000);
    });
  }
  get ready() { return this.connected && this.canTrade; }
  /** True when NinjaTrader itself is connected to a broker / data provider. */
  get online() { return this.conns.some((c) => c.status === 'Connected'); }
  order(o: OrderReq): Promise<string | null> {
    return new Promise((res) => {
      if (!this.ready) return res('NinjaTrader is not connected.');
      if (!this.orders) return res('Trading from the phone is switched off. Switch it on in trade4free on the computer (Phone button).');
      const id = this.nextId++, clean = (x: string) => x.replace(/\|/g, '');
      this.acks.set(id, res);
      const lim = o.type === 'limit' ? o.price || 0 : 0, stp = o.type === 'stop' ? o.price || 0 : 0;
      this.send(`order|${id}|${clean(o.account)}|${clean(o.symbol)}|${o.side}|${o.type}|${o.qty}|${lim}|${stp}|${o.sl || 0}|${o.tp || 0}`);
      setTimeout(() => { if (this.acks.delete(id)) res('NinjaTrader did not confirm the order. Check the Orders tab before sending it again.'); }, 8000);
    });
  }
  modify(id: number, price: number, qty = 0) {
    const o = this.accounts.flatMap((a) => a.orders).find((x) => x.id === id); if (!o) return;
    const lim = o.type === 'limit' ? price : 0, stp = o.type === 'stop' || o.type === 'stoplimit' ? price : 0;
    if (lim) o.limit = lim; if (stp) o.stop = stp;
    this.send(`modify|${id}|${qty}|${lim}|${stp}`);
  }
  cancel(id: number) { this.send(`cancel|${id}`); }
  flatten(account: string, symbol: string) { this.send(`flatten|${account.replace(/\|/g, '')}|${symbol}`); }
  cancelAll(account: string, symbol: string) { this.send(`cancelall|${account.replace(/\|/g, '')}|${symbol}`); }

  start() {
    if (this.enabled) return; this.enabled = true; this.connect();
    if (!this.beating) { this.beating = true; beat(() => { if (this.enabled && !this.ws && Date.now() >= this.retryAt) this.connect(); }, 500); }
  }
  stop() { this.enabled = false; this.lostAt = 0; this.ws?.close(); }

  private connect() {
    if (!this.enabled) return;
    let ws: WebSocket;
    // A phone proves itself with the pairing key, passed as a sub-protocol so it stays out of the address.
    try { ws = PHONE ? new WebSocket(BRIDGE_URL, ['t4f', 'k.' + (PHONE_KEY || 'none')]) : new WebSocket(BRIDGE_URL); } catch { this.retryAt = Date.now() + 3000; return; }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this.tries = 0;
      for (const s of this.subs.values()) this.sendSub(s);
      for (const sym of this.qsubs.keys()) this.send(`quote|${sym}`);
      this.send('trade|on');
      this.onStatus();
    };
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      this.ws = null;
      this.canTrade = false; this.conns = []; this.accounts = []; this.remote = null; if (this.copy) { this.copy = null; this.onCopy(); }
      for (const r of this.acks.values()) r('The connection to NinjaTrader was lost. Check the Orders tab in NinjaTrader.');
      this.acks.clear();
      if (was) this.lostAt = Date.now();
      this.retryAt = Date.now() + (this.tries++ ? 3000 : 700);
      if (was) this.onChange();
      if (was) this.onStatus();
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onmessage = (ev) => { try { this.handle(JSON.parse(ev.data)); } catch (e) { console.warn('bridge message', e); } };
  }
  private send(s: string) { if (this.ws && this.ws.readyState === 1) this.ws.send(s); }
  private sendSub(s: NSub) {
    s.n = 0; this.send(`sub|${s.id}|${s.symbol}|${s.tf.unit}|${s.tf.n}|1500`);
    clearTimeout(s.timer);
    s.timer = setTimeout(() => { if (!s.dead && !s.n) s.h.onError('NinjaTrader did not answer. Check that it is connected to your data feed.'); }, 20000);
  }

  /** Bridge timestamps are bar close times (intraday); the chart wants bar open times. */
  private conv(a: number[], tf: Timeframe): Bar {
    let t = a[0];
    if (tf.unit === 'second' || tf.unit === 'minute') t -= tfMs(tf);
    return { t, o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] };
  }

  private handle(m: any) {
    switch (m.type) {
      case 'hello': this.version = m.version || ''; this.canTrade = !!m.trade; this.orders = m.orders ?? !!m.trade; this.onStatus(); break;
      case 'remote': this.remote = m; this.onRemote(); break;
      case 'copy': this.copy = m; this.onCopy(); break;
      case 'layout': this.onLayout(m.data || ''); break;
      case 'trade': { const was = this.online; this.conns = m.conns || []; this.accounts = m.accounts || []; this.onChange(); if (was !== this.online) this.onStatus(); break; }
      case 'orderack': { const r = this.acks.get(m.reqId); if (r) { this.acks.delete(m.reqId); r(m.ok ? null : m.message || 'Order was not accepted'); } break; }
      case 'notice': this.onNotice(m.level, m.message); break;
      case 'locks': {
        // The bridge's clock decides; shift its times onto this device's clock (a phone can be a little off).
        const shift = Date.now() - (m.now || Date.now());
        this.locks = new Map((m.list || []).map((l: any) => [l.a, l.until + shift]));
        if (m.max) this.lockMax = m.max;
        clearTimeout(this.lockTimer);
        const next = Math.min(...[...this.locks.values()]);
        // Refresh the panel when the next lockout runs out.
        if (isFinite(next)) this.lockTimer = window.setTimeout(() => { for (const [a, u] of this.locks) if (u <= Date.now()) this.locks.delete(a); this.onLocks(); this.onChange(); }, Math.min(Math.max(next - Date.now() + 500, 500), 2147000000));
        this.onLocks(); this.onChange();
        break;
      }
      case 'exec': if (m.e) this.onExec(m.e); break;
      case 'execs': { const r = this.hist.get(m.reqId); if (r) { this.hist.delete(m.reqId); r(m.list || []); } break; }
      case 'hist': {
        const s = this.subs.get(m.id); if (!s || s.dead) return;
        clearTimeout(s.timer);
        const bars = (m.bars as number[][]).map((b) => this.conv(b, s.tf));
        s.n = bars.length;
        s.earliestRaw = m.bars.length ? m.bars[0][0] : Date.now();
        s.cur = bars.length ? { ...bars[bars.length - 1] } : undefined;
        s.h.onHistory(bars, m.info);
        break;
      }
      case 'bar': {
        const s = this.subs.get(m.id); if (!s || s.dead) return;
        const isNew = m.i >= s.n;
        if (isNew) s.n = m.i + 1;
        const bar = this.conv(m.b, s.tf);
        // A late candle for an earlier minute must not pull the live candle back in time.
        const timed = s.tf.unit === 'second' || s.tf.unit === 'minute';
        if (!s.cur || bar.t >= s.cur.t || (isNew && !timed)) s.cur = { ...bar };
        s.h.onBar(bar, isNew);
        break;
      }
      case 'tick': {
        // Trade ticks between NinjaTrader's (bursty) bar updates keep the last candle moving.
        const s = this.subs.get(m.id), c = s?.cur; if (!s || s.dead || !c) return;
        const timed = s.tf.unit === 'second' || s.tf.unit === 'minute', ms = timed ? tfMs(s.tf) : 0;
        if (ms && m.t >= c.t + ms) {
          const t = c.t + Math.floor((m.t - c.t) / ms) * ms;
          s.cur = { t, o: m.p, h: Math.max(m.h, m.p), l: Math.min(m.l, m.p), c: m.p, v: m.v };
          s.h.onBar({ ...s.cur }, true);
        } else {
          c.c = m.p; if (m.h > c.h) c.h = m.h; if (m.l < c.l) c.l = m.l; c.v += m.v;
          s.h.onBar({ ...c }, false);
        }
        break;
      }
      case 'more': {
        const s = this.subs.get(m.id); if (!s) return;
        const rr = s.ranges.get(m.reqId);
        if (rr) { s.ranges.delete(m.reqId); rr((m.bars as number[][]).map((b) => this.conv(b, s.tf))); return; }
        const res = s.more.get(m.reqId); if (!res) return;
        s.more.delete(m.reqId);
        const raw = (m.bars as number[][]).filter((b) => b[0] < s.earliestRaw);
        if (raw.length) { s.earliestRaw = raw[0][0]; s.empty = 0; } else { s.empty++; s.span *= 4; }
        res(raw.map((b) => this.conv(b, s.tf)));
        break;
      }
      case 'search': { const r = this.searches.get(m.reqId); if (r) { this.searches.delete(m.reqId); r(m.results || []); } break; }
      case 'quote': { const set = this.qsubs.get(m.symbol); if (set) for (const cb of set) cb({ symbol: m.symbol, last: m.last, prevClose: m.prevClose, tick: m.tick }); break; }
      case 'error': { const s = this.subs.get(m.id); if (s) clearTimeout(s.timer); if (s && !s.dead) s.h.onError(m.message || 'Bridge error'); else console.warn('bridge:', m.message); break; }
    }
  }

  search(q: string): Promise<SymbolInfo[]> {
    return new Promise((res) => {
      const id = this.nextId++;
      this.searches.set(id, res);
      this.send(`search|${id}|${q.replace(/\|/g, '')}`);
      setTimeout(() => { if (this.searches.delete(id)) res([]); }, 4000);
    });
  }

  subscribe(symbol: string, tf: Timeframe, h: SubHandlers): Subscription {
    const day = 86400000;
    const span = tf.unit === 'second' ? day : tf.unit === 'minute' ? (tf.n <= 5 ? 6 * day : tf.n <= 60 ? 40 * day : 150 * day)
      : tf.unit === 'day' ? 1500 * day : tf.unit === 'week' || tf.unit === 'month' ? 6000 * day : 2 * day;
    const s: NSub = { id: this.nextId++, symbol, tf, h, n: 0, earliestRaw: 0, span, empty: 0, more: new Map(), ranges: new Map(), dead: false };
    this.subs.set(s.id, s);
    if (this.connected) this.sendSub(s);
    return {
      unsubscribe: () => { s.dead = true; clearTimeout(s.timer); this.subs.delete(s.id); this.send(`unsub|${s.id}`); },
      loadMore: () => new Promise<Bar[]>((res) => {
        if (s.dead || !this.connected || !s.earliestRaw || s.empty >= 3) return res([]);
        const reqId = this.nextId++;
        s.more.set(reqId, res);
        this.send(`more|${s.id}|${reqId}|${Math.round(s.earliestRaw - s.span)}|${Math.round(s.earliestRaw)}`);
        setTimeout(() => { if (s.more.delete(reqId)) res([]); }, 20000);
      }),
      range: (fromMs, toMs) => new Promise<Bar[] | null>((res) => {
        if (s.dead || !this.connected) return res(null);
        const reqId = this.nextId++;
        s.ranges.set(reqId, res);
        this.send(`more|${s.id}|${reqId}|${Math.round(fromMs)}|${Math.round(toMs)}`);
        setTimeout(() => { if (s.ranges.delete(reqId)) res(null); }, 20000);
      }),
    };
  }

  quotes(symbol: string, cb: (q: Quote) => void): () => void {
    let set = this.qsubs.get(symbol);
    if (!set) { set = new Set(); this.qsubs.set(symbol, set); this.send(`quote|${symbol}`); }
    set.add(cb);
    return () => {
      set!.delete(cb);
      if (!set!.size) { this.qsubs.delete(symbol); this.send(`unquote|${symbol}`); }
    };
  }
}

// =====================================================================
export type FeedMode = 'auto' | 'ninja' | 'demo';

export class FeedManager {
  demo = new DemoFeed();
  ninja = new NinjaFeed();
  mode: FeedMode = 'auto';
  onChange: () => void = () => {};
  private last: Feed;

  constructor(mode: FeedMode) {
    this.mode = mode;
    this.last = this.active;
    this.ninja.onStatus = () => this.check();
    beat(() => { if (this.active !== this.last) this.check(); }, 1000);
    if (mode !== 'demo') this.ninja.start();
  }
  get active(): Feed {
    if (this.mode === 'demo') return this.demo;
    if (this.mode === 'ninja') return this.ninja;
    return this.ninja.connected || this.ninja.holding ? this.ninja : this.demo;
  }
  get isDemo() { return this.active.id === 'demo'; }
  setMode(m: FeedMode) {
    this.mode = m;
    if (m === 'demo') this.ninja.stop(); else this.ninja.start();
    this.check(true);
  }
  private check(force = false) {
    const a = this.active;
    const changed = a !== this.last;
    this.last = a;
    this.onChange();
    if (changed || force) this.onSwitch();
  }
  onSwitch: () => void = () => {};
}

// =====================================================================
// Paper broker: simulated account that fills against the demo prices.
// =====================================================================
export const demoSymbolInfo = (symbol: string): SymbolInfo => demoInfo(demoFind(symbol));
export function demoLast(symbol: string): number {
  const s = demoFind(symbol);
  return Math.round(demoPrice(Date.now(), s, demoSeed(s.root)) / s.tick) * s.tick;
}

export class PaperBroker implements Broker {
  id = 'paper' as const;
  ready = true;
  accounts: TAccount[] = [{ name: 'Paper', connected: true, cash: 50000, netliq: 50000, realized: 0, unrealized: 0, positions: [], orders: [] }];
  onChange: () => void = () => {};
  onNotice: (level: string, message: string) => void = () => {};
  onExec: (e: Exec) => void = () => {};
  private execs: Exec[] = [];
  async history() { return this.execs.slice(); }
  private nextId = 1;
  private brackets = new Map<number, { sl: number; tp: number }>();
  private oco = new Map<number, number>();
  private timer: any = null;
  private get a() { return this.accounts[0]; }

  private watch() { if (!this.timer) this.timer = setInterval(() => this.tick(), 500); }
  private tick() {
    const a = this.a;
    if (!a.positions.length && !a.orders.length) { clearInterval(this.timer); this.timer = null; return; }
    for (const o of [...a.orders]) {
      if (!a.orders.includes(o)) continue;
      const last = demoLast(o.symbol);
      if (o.type === 'limit' && (o.side === 'buy' ? last <= o.limit : last >= o.limit)) this.fill(o, o.limit);
      else if (o.type === 'stop' && (o.side === 'buy' ? last >= o.stop : last <= o.stop)) this.fill(o, last);
    }
    this.mark(); this.onChange();
  }
  private mark() {
    const a = this.a; let u = 0;
    for (const p of a.positions) { p.pnl = Math.round((demoLast(p.symbol) - p.avg) * p.qty * p.pv * 100) / 100; u += p.pnl; }
    a.unrealized = u; a.netliq = a.cash + u;
  }
  private fill(o: TOrder, price: number) {
    const a = this.a, signed = o.side === 'buy' ? o.qty : -o.qty;
    a.orders = a.orders.filter((x) => x !== o);
    let p = a.positions.find((x) => x.symbol === o.symbol);
    if (!p) { p = { symbol: o.symbol, qty: 0, avg: 0, pnl: 0, tick: o.tick, pv: o.pv }; a.positions.push(p); }
    if (p.qty === 0 || Math.sign(p.qty) === Math.sign(signed)) { p.avg = (p.avg * Math.abs(p.qty) + price * o.qty) / (Math.abs(p.qty) + o.qty); p.qty += signed; }
    else {
      const closing = Math.min(Math.abs(p.qty), o.qty), pl = (price - p.avg) * closing * Math.sign(p.qty) * p.pv;
      a.realized += pl; a.cash += pl; p.qty += signed;
      if (p.qty !== 0 && Math.sign(p.qty) === Math.sign(signed)) p.avg = price;
    }
    if (p.qty === 0) a.positions = a.positions.filter((x) => x !== p);
    this.onNotice('fill', `Filled: ${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${o.symbol} @ ${price}`);
    const ex: Exec = { id: 'P' + Date.now().toString(36) + '-' + o.id, account: a.name, symbol: o.symbol, t: Date.now(), side: o.side, qty: o.qty, price, comm: 0, name: o.name, tick: o.tick, pv: o.pv };
    this.execs.push(ex); this.onExec(ex);
    const partner = this.oco.get(o.id);
    if (partner != null) { this.oco.delete(o.id); this.oco.delete(partner); a.orders = a.orders.filter((x) => x.id !== partner); }
    const br = this.brackets.get(o.id);
    if (br) {
      this.brackets.delete(o.id);
      const exit = o.side === 'buy' ? 'sell' : 'buy', mk = (type: 'limit' | 'stop', price: number, name: string): TOrder => ({ id: this.nextId++, symbol: o.symbol, side: exit, type, qty: o.qty, filled: 0, limit: type === 'limit' ? price : 0, stop: type === 'stop' ? price : 0, state: 'Working', name, tick: o.tick, pv: o.pv });
      const s = br.sl > 0 ? mk('stop', br.sl, 'Stop loss') : null, t = br.tp > 0 ? mk('limit', br.tp, 'Take profit') : null;
      if (s) a.orders.push(s); if (t) a.orders.push(t);
      if (s && t) { this.oco.set(s.id, t.id); this.oco.set(t.id, s.id); }
    }
  }
  async order(r: OrderReq): Promise<string | null> {
    const info = demoSymbolInfo(r.symbol);
    if (!(r.qty >= 1) || r.qty > 500) return 'Quantity must be between 1 and 500.';
    const o: TOrder = { id: this.nextId++, symbol: info.symbol, side: r.side, type: r.type, qty: Math.round(r.qty), filled: 0, limit: r.type === 'limit' ? r.price || 0 : 0, stop: r.type === 'stop' ? r.price || 0 : 0, state: 'Working', name: 'Entry', tick: info.tickSize, pv: info.pointValue };
    if (r.type !== 'market' && !(r.price! > 0)) return 'A price is required.';
    if (r.sl || r.tp) this.brackets.set(o.id, { sl: r.sl || 0, tp: r.tp || 0 });
    this.a.orders.push(o);
    if (r.type === 'market') this.fill(o, demoLast(o.symbol));
    this.mark(); this.watch(); this.onChange();
    return null;
  }
  modify(id: number, price: number, qty = 0) {
    const o = this.a.orders.find((x) => x.id === id); if (!o) return;
    if (o.type === 'limit') o.limit = price; else o.stop = price;
    if (qty > 0) o.qty = qty;
    this.onChange();
  }
  cancel(id: number) { this.a.orders = this.a.orders.filter((x) => x.id !== id); this.brackets.delete(id); this.oco.delete(id); this.onChange(); }
  cancelAll(_account: string, symbol: string) { for (const o of [...this.a.orders]) if (symbol === '*' || o.symbol === symbol) this.cancel(o.id); }
  flatten(account: string, symbol: string) {
    this.cancelAll(account, symbol);
    for (const p of [...this.a.positions]) if (symbol === '*' || p.symbol === symbol)
      this.fill({ id: this.nextId++, symbol: p.symbol, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty), filled: 0, limit: 0, stop: 0, state: 'Working', name: 'Close', tick: p.tick, pv: p.pv }, demoLast(p.symbol));
    this.mark(); this.onChange();
  }
}
