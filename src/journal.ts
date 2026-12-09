// Trade journal: every fill reported by the broker becomes a trade automatically.
// The user only adds what a machine cannot know: setup, mistakes, rating, notes.
import type { App } from './app';
import type { Broker, Exec } from './data/feeds';
import type { TradeMark } from './chart/chart';
import { h, toast, promptText } from './ui/dom';
import { icon } from './ui/icons';
import { store, debounce, fmtNum, decimalsFor, tzOffset, fmtDuration, fmtDateTime, download, MONTHS } from './util';

export interface Fill { t: number; price: number; qty: number; buy: boolean }
export interface Trade {
  id: string; account: string; symbol: string; side: 1 | -1; qty: number; openT: number; closeT: number; open: boolean;
  entry: number; exit: number; pnl: number; comm: number; net: number; fills: Fill[]; tick: number; pv: number;
}
interface Meta { setup?: string; tags?: string[]; rating?: number; notes?: string; stop?: number; mae?: number; mfe?: number }
interface JCfg { account: string; range: 'today' | 'week' | 'month' | '3m' | 'all'; marks: boolean; by: string }
interface JData { execs: Exec[]; meta: Record<string, Meta>; days: Record<string, string>; setups: string[]; mistakes: string[]; cfg: JCfg }

const NY = 'America/New_York';
const SESSIONS: [string, number, number][] = [['Asia', 20 * 60, 24 * 60], ['London', 2 * 60, 5 * 60], ['NY AM', 9 * 60 + 30, 11 * 60], ['NY lunch', 12 * 60, 13 * 60], ['NY PM', 14 * 60, 16 * 60]];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const money = (v: number) => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pl = (v: number) => (v > 0 ? '+' : '') + money(v);
const cls = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const nyDate = (t: number) => new Date(t + tzOffset(t, NY));
const dayKey = (t: number) => nyDate(t).toISOString().slice(0, 10);
const nyMinutes = (t: number) => { const d = nyDate(t); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const sessionOf = (t: number) => { const m = nyMinutes(t); for (const [n, a, b] of SESSIONS) if (m >= a && m < b) return n; return 'Outside sessions'; };
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
const avg = (a: number[]) => (a.length ? sum(a) / a.length : 0);

/** Groups fills into round-trip trades (flat to flat) per account and contract. */
export function buildTrades(execs: Exec[]): Trade[] {
  const groups = new Map<string, Exec[]>();
  for (const e of execs) { const k = e.account + '|' + e.symbol; let g = groups.get(k); if (!g) groups.set(k, (g = [])); g.push(e); }
  const out: Trade[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
    let cur: (Trade & { inQ: number; outQ: number }) | null = null, pos = 0;
    for (const e of g) {
      let q = e.qty; const dir = e.side === 'buy' ? 1 : -1;
      while (q > 0) {
        if (!cur) cur = { id: `${e.account}|${e.symbol}|${e.id}${q < e.qty ? ':r' : ''}`, account: e.account, symbol: e.symbol, side: dir as 1 | -1, qty: 0, openT: e.t, closeT: 0, open: true, entry: 0, exit: 0, pnl: 0, comm: 0, net: 0, fills: [], tick: e.tick, pv: e.pv, inQ: 0, outQ: 0 };
        const c: number = dir === cur.side ? q : Math.min(q, pos);
        cur.comm += (e.comm || 0) * (c / e.qty);
        cur.fills.push({ t: e.t, price: e.price, qty: c, buy: dir > 0 });
        if (dir === cur.side) { cur.entry = (cur.entry * cur.inQ + e.price * c) / (cur.inQ + c); cur.inQ += c; pos += c; cur.qty = Math.max(cur.qty, pos); }
        else {
          cur.pnl += (e.price - cur.entry) * cur.side * c * e.pv; cur.exit = (cur.exit * cur.outQ + e.price * c) / (cur.outQ + c); cur.outQ += c; pos -= c; cur.closeT = e.t;
          if (pos === 0) { cur.open = false; cur.net = cur.pnl - cur.comm; out.push(cur); cur = null; }
        }
        q -= c;
      }
    }
    if (cur) { cur.net = cur.pnl - cur.comm; out.push(cur); }
  }
  return out.sort((a, b) => (a.closeT || a.openT) - (b.closeT || b.openT));
}

interface Stats { n: number; net: number; wins: number; losses: number; winRate: number; pf: number; expectancy: number; avgWin: number; avgLoss: number; avgR: number | null; maxDD: number; best: number; worst: number; holdWin: number; holdLoss: number; comm: number }
function stats(list: Trade[], meta: (t: Trade) => Meta): Stats {
  const w = list.filter((t) => t.net > 0), l = list.filter((t) => t.net < 0), gw = sum(w.map((t) => t.net)), gl = -sum(l.map((t) => t.net));
  let eq = 0, peak = 0, dd = 0;
  for (const t of list) { eq += t.net; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq; }
  const rs = list.map((t) => rOf(t, meta(t))).filter((r): r is number => r != null);
  return { n: list.length, net: gw - gl, wins: w.length, losses: l.length, winRate: list.length ? w.length / list.length : 0, pf: gl ? gw / gl : gw ? Infinity : 0, expectancy: avg(list.map((t) => t.net)), avgWin: avg(w.map((t) => t.net)), avgLoss: avg(l.map((t) => t.net)),
    avgR: rs.length ? avg(rs) : null, maxDD: dd, best: Math.max(0, ...list.map((t) => t.net)), worst: Math.min(0, ...list.map((t) => t.net)), holdWin: avg(w.map((t) => t.closeT - t.openT)), holdLoss: avg(l.map((t) => t.closeT - t.openT)), comm: sum(list.map((t) => t.comm)) };
}
function rOf(t: Trade, m: Meta): number | null {
  if (m.stop == null || t.open) return null;
  const risk = Math.abs(t.entry - m.stop) * t.qty * t.pv;
  return risk > 0 ? t.net / risk : null;
}

export class Journal {
  private d: JData;
  private index = new Map<string, Exec>();
  private ver = 0; private tradesVer = -1; private tradesCache: Trade[] = [];
  private marksCache = new Map<string, TradeMark[]>();
  private el: HTMLElement | null = null;
  private sel: string | null = null; private day: string | null = null; private month = new Date();
  private syncing = false;
  private save = debounce(() => store.set('journal', this.d), 500);
  private rerender = debounce(() => { if (this.el) this.render(); }, 250);

  constructor(private app: App) {
    const def: JData = { execs: [], meta: {}, days: {}, setups: ['FVG entry', 'IFVG entry', 'Liquidity sweep', 'Breakout', 'Trend pullback', 'Reversal'], mistakes: ['FOMO', 'Revenge trade', 'Moved stop', 'Exited too early', 'Oversized', 'No plan', 'Chased entry'], cfg: { account: '', range: 'month', marks: true, by: 'Session' } };
    const saved = store.get<Partial<JData>>('journal', {});
    this.d = { ...def, ...saved, cfg: { ...def.cfg, ...(saved.cfg || {}) } };
    for (const e of this.d.execs) this.index.set(e.account + '|' + e.id, e);
    for (const b of [app.trade.paper, app.trade.bt, app.feeds.ninja] as Broker[]) b.onExec = (e) => { this.add([e]); };
    window.addEventListener('beforeunload', () => store.set('journal', this.d));
  }

  // ------------------------------------------------------------------ data
  get data() { return this.d; }
  /** Used by the backup import, just before the page reloads. */
  replace(d: any) { if (d && Array.isArray(d.execs)) { this.d = d; store.set('journal', d); } }
  private add(list: Exec[]) {
    let changed = false;
    for (const e of list) {
      if (!e || !e.id || !(e.qty > 0)) continue;
      const k = e.account + '|' + e.id, old = this.index.get(k);
      if (old) { if (old.price !== e.price || old.qty !== e.qty || old.comm !== e.comm) { Object.assign(old, e); changed = true; } }
      else { this.index.set(k, e); this.d.execs.push(e); changed = true; }
    }
    if (changed) { this.ver++; this.marksCache.clear(); this.save(); this.rerender(); this.app.renderAll(); }
    return changed;
  }
  /** Pulls the fill history from the broker (NinjaTrader keeps it in its database). */
  async sync(quiet = true) {
    if (this.syncing) return; this.syncing = true;
    try {
      const b = this.app.trade.broker, before = this.d.execs.length;
      const list = b.ready ? await b.history(180) : [];
      this.add(list);
      if (!quiet) toast(b.ready ? `Journal synced: ${this.d.execs.length - before} new fills, ${this.d.execs.length} in total` : 'NinjaTrader is not connected; showing the trades already saved.');
    } finally { this.syncing = false; }
  }
  private btVer = -1; private btNames = new Set<string>();
  /** Backtest accounts are told apart by their fills (ids start with BT), so renaming the account does not mix them up. */
  isBt(account: string): boolean {
    if (this.btVer !== this.ver) { this.btNames = new Set(this.d.execs.filter((e) => e.id.startsWith('BT')).map((e) => e.account)); this.btVer = this.ver; }
    return this.btNames.has(account) || account === this.app.trade.bt.cfg.name;
  }
  /** How many fills an account has recorded. */
  count(account: string) { return this.d.execs.filter((e) => e.account === account).length; }
  /** Deletes every recorded fill and note of one account (used when a backtest account is reset). */
  removeAccount(account: string) {
    const before = this.d.execs.length;
    this.d.execs = this.d.execs.filter((e) => e.account !== account);
    for (const k of [...this.index.keys()]) if (k.startsWith(account + '|')) this.index.delete(k);
    for (const k of Object.keys(this.d.meta)) if (k.startsWith(account + '|')) delete this.d.meta[k];
    if (this.d.execs.length !== before) { this.ver++; this.marksCache.clear(); this.save(); this.rerender(); this.app.renderAll(); }
  }
  get trades(): Trade[] { if (this.tradesVer !== this.ver) { this.tradesCache = buildTrades(this.d.execs); this.tradesVer = this.ver; } return this.tradesCache; }
  private meta(t: Trade | string): Meta { const id = typeof t === 'string' ? t : t.id; return this.d.meta[id] || (this.d.meta[id] = {}); }
  private peek = (t: Trade): Meta => this.d.meta[t.id] || {};

  /** Called on every account update: records the initial stop and the best / worst open profit of running trades. */
  track() {
    const b = this.app.trade.broker; if (!b.ready) return;
    let changed = false;
    for (const a of b.accounts) for (const p of a.positions) {
      const t = this.trades.find((x) => x.open && x.account === a.name && x.symbol === p.symbol); if (!t) continue;
      const m = this.meta(t);
      if (m.mfe == null || p.pnl > m.mfe) { m.mfe = Math.max(0, p.pnl); changed = true; }
      if (m.mae == null || p.pnl < m.mae) { m.mae = Math.min(0, p.pnl); changed = true; }
      if (m.stop == null) { const o = a.orders.find((x) => x.symbol === p.symbol && (x.type === 'stop' || x.type === 'stoplimit') && (x.side === 'buy') !== (p.qty > 0)); if (o && o.stop > 0) { m.stop = o.stop; changed = true; } }
    }
    if (changed) this.save();
  }

  /** Fills of the journal drawn on a chart of this contract. */
  marks(symbol: string | undefined): TradeMark[] {
    if (!this.d.cfg.marks || !symbol) return [];
    // A replay shows the backtest trades, a live chart the real ones; a chosen account overrides both.
    const bt = this.app.trade.replaying, key = symbol + (bt ? '|bt' : '');
    let m = this.marksCache.get(key);
    if (!m) {
      m = [];
      const acct = this.d.cfg.account;
      for (const t of this.trades) {
        if (t.symbol !== symbol || (acct ? t.account !== acct : this.isBt(t.account) !== bt)) continue;
        t.fills.forEach((f, k) => m!.push({ t: f.t, price: f.price, buy: f.buy, link: k === 0 && !t.open ? { t: t.closeT, price: t.exit, win: t.net >= 0 } : undefined }));
      }
      this.marksCache.set(key, m);
    }
    return m;
  }

  // ------------------------------------------------------------------ view
  get isOpen() { return !!this.el; }
  toggle() { if (this.el) this.close(); else this.open(); }
  open() {
    if (this.el) return;
    // Opened during a replay: show the backtest account. Opened on live charts: never leave it on a backtest account.
    const cfg = this.d.cfg, btName = this.app.trade.bt.cfg.name;
    if (this.app.trade.replaying) {
      if (cfg.account !== btName) { cfg.account = btName; this.marksCache.clear(); }
      // The calendar opens on the month of the latest backtest trade, which is rarely the current month.
      const mine = this.trades.filter((t) => t.account === btName); if (mine.length) this.month = new Date(mine[mine.length - 1].closeT || mine[mine.length - 1].openT);
    }
    else if (cfg.account && this.isBt(cfg.account)) { cfg.account = ''; this.marksCache.clear(); }
    this.el = h('div', { class: 'journal' });
    document.body.append(this.el);
    document.addEventListener('keydown', this.onKey, true);
    this.render();
    this.sync();
  }
  close() { if (!this.el) return; this.el.remove(); this.el = null; document.removeEventListener('keydown', this.onKey, true); store.set('journal', this.d); }
  private onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.dlg-back, .popup')) { e.stopPropagation(); this.close(); } };

  private accounts(): string[] { return [...new Set(this.d.execs.map((e) => e.account))].sort(); }
  private inRange(t: Trade): boolean {
    const when = t.closeT || t.openT, now = Date.now(), r = this.d.cfg.range;
    if (this.day) return dayKey(when) === this.day;
    if (this.isBt(this.d.cfg.account)) return true; // backtest trades carry the dates of the replay, not of today
    if (r === 'today') return dayKey(when) === dayKey(now);
    if (r === 'week') return when > now - 7 * 86400000;
    if (r === 'month') { const a = nyDate(when), b = nyDate(now); return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth(); }
    if (r === '3m') return when > now - 92 * 86400000;
    return true;
  }
  private fmtT(t: number) { return fmtDateTime(t, this.app.cell?.cfg.settings.timezone || 'local', false); }
  private fmtP(v: number, t: Trade) { return fmtNum(v, decimalsFor(t.tick)); }

  private render() {
    const el = this.el; if (!el) return;
    const cfg = this.d.cfg, scroll = el.querySelector('.jr-left')?.scrollTop || 0;
    const btAcct = !!cfg.account && this.isBt(cfg.account);
    const acctAll = this.trades.filter((t) => (cfg.account ? t.account === cfg.account : !this.isBt(t.account)));
    const closedAll = acctAll.filter((t) => !t.open);
    const list = closedAll.filter((t) => this.inRange(t));
    const st = stats(list, this.peek);
    const setCfg = (patch: Partial<JCfg>) => { Object.assign(cfg, patch); this.day = null; this.marksCache.clear(); this.save(); this.render(); this.app.renderAll(); };
    const ranges: [JCfg['range'], string][] = [['today', 'Today'], ['week', '7 days'], ['month', 'This month'], ['3m', '3 months'], ['all', 'All']];

    const head = h('div', { class: 'jr-head' },
      h('b', { class: 'jr-title' }, 'Journal'),
      h('select', { class: 'inp mini', title: 'Account', onchange: (e: any) => setCfg({ account: e.target.value }) }, h('option', { value: '', selected: !cfg.account }, 'All accounts'), this.accounts().map((a) => h('option', { value: a, selected: cfg.account === a }, a + (this.isBt(a) ? ' (backtest)' : '')))),
      btAcct ? h('div', { class: 'jr-ranges' }, h('span', { class: 'muted' }, 'All trades of this backtest account'), this.day ? h('button', { class: 'tr-tab on', title: 'Clear the day filter', onclick: () => { this.day = null; this.render(); } }, this.day + ' ×') : null) : h('div', { class: 'jr-ranges' }, ranges.map(([id, label]) => h('button', { class: 'tr-tab' + (!this.day && cfg.range === id ? ' on' : ''), onclick: () => setCfg({ range: id }) }, label)),
        this.day ? h('button', { class: 'tr-tab on', title: 'Clear the day filter', onclick: () => { this.day = null; this.render(); } }, this.day + ' ×') : null),
      h('div', { class: 'grow' }),
      h('label', { class: 'tr-chk', title: 'Mark entries and exits on the charts' }, h('input', { type: 'checkbox', checked: cfg.marks, onchange: (e: any) => setCfg({ marks: e.target.checked }) }), 'Trades on chart'),
      h('button', { class: 'btn small', title: 'Read the fills again from NinjaTrader', onclick: () => this.sync(false) }, 'Sync'),
      h('button', { class: 'btn small', onclick: () => this.exportCsv(list) }, 'Export CSV'),
      h('button', { class: 'ibtn', title: 'Close (Esc)', html: icon('x'), onclick: () => this.close() }));

    const card = (label: string, value: string, c = '', sub = '') => h('div', { class: 'jr-card' }, h('span', null, label), h('b', { class: c }, value), sub ? h('i', null, sub) : null);
    const cards = h('div', { class: 'jr-cards' },
      card('Net P/L', pl(st.net), cls(st.net), st.comm ? `after ${money(st.comm)} fees` : ''),
      card('Win rate', st.n ? (st.winRate * 100).toFixed(0) + '%' : '—', '', `${st.wins} W / ${st.losses} L`),
      card('Profit factor', st.n ? (isFinite(st.pf) ? st.pf.toFixed(2) : '∞') : '—', st.pf >= 1 ? 'up' : st.n ? 'down' : ''),
      card('Expectancy', st.n ? pl(st.expectancy) : '—', cls(st.expectancy), 'per trade'),
      card('Avg win / loss', st.n ? `${money(st.avgWin)} / ${money(Math.abs(st.avgLoss))}` : '—', '', st.avgLoss ? `ratio ${(st.avgWin / Math.abs(st.avgLoss)).toFixed(2)}` : ''),
      card('Average R', st.avgR == null ? '—' : (st.avgR > 0 ? '+' : '') + st.avgR.toFixed(2) + 'R', st.avgR == null ? '' : cls(st.avgR), st.avgR == null ? 'needs a stop order' : ''),
      card('Max drawdown', st.n ? money(st.maxDD) : '—', st.maxDD ? 'down' : ''),
      card('Trades', String(st.n), '', acctAll.some((t) => t.open) ? `${acctAll.filter((t) => t.open).length} open` : ''));

    const left = h('div', { class: 'jr-left' }, cards,
      h('div', { class: 'jr-row' }, h('div', { class: 'jr-box' }, h('div', { class: 'jr-h' }, 'Equity curve'), this.equity(list)), h('div', { class: 'jr-box' }, this.calendar(closedAll))),
      h('div', { class: 'jr-row' }, h('div', { class: 'jr-box' }, h('div', { class: 'jr-h' }, 'What the numbers say'), this.insights(list)), h('div', { class: 'jr-box' }, this.breakdown(list))),
      this.dayNote(),
      this.table(list, acctAll.filter((t) => t.open)));
    const selTrade = this.sel ? this.trades.find((t) => t.id === this.sel) : null;
    el.replaceChildren(head, h('div', { class: 'jr-main' }, left, h('div', { class: 'jr-right' }, selTrade ? this.detail(selTrade) : h('div', { class: 'empty' }, this.d.execs.length ? 'Select a trade to add its setup, mistakes, rating and notes, or to see it on the chart.' : 'No trades yet. Every fill on your accounts is recorded here automatically, including trades placed in NinjaTrader itself.'))));
    (el.querySelector('.jr-left') as HTMLElement).scrollTop = scroll;
  }

  private equity(list: Trade[]): HTMLElement {
    const c = h('canvas', { class: 'jr-eq' });
    requestAnimationFrame(() => {
      const w = c.clientWidth, ht = c.clientHeight, dpr = devicePixelRatio || 1; if (!w) return;
      c.width = w * dpr; c.height = ht * dpr;
      const g = c.getContext('2d')!; g.scale(dpr, dpr);
      const css = getComputedStyle(document.body), muted = css.getPropertyValue('--muted'), line = css.getPropertyValue('--line2');
      const pts = [0]; for (const t of list) pts.push(pts[pts.length - 1] + t.net);
      if (pts.length < 2) { g.fillStyle = muted; g.font = '12px sans-serif'; g.fillText('No closed trades in this period', 10, 20); return; }
      const lo = Math.min(...pts), hi = Math.max(...pts), pad = 8, r = hi - lo || 1;
      const x = (i: number) => pad + (i / (pts.length - 1)) * (w - 2 * pad - 60), y = (v: number) => pad + (1 - (v - lo) / r) * (ht - 2 * pad);
      g.strokeStyle = line; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(pad, y(0)); g.lineTo(w - pad - 60, y(0)); g.stroke(); g.setLineDash([]);
      const up = pts[pts.length - 1] >= 0, col = up ? '#2ebd85' : '#f6465d';
      g.beginPath(); pts.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
      g.strokeStyle = col; g.lineWidth = 2; g.stroke();
      g.lineTo(x(pts.length - 1), y(0)); g.lineTo(x(0), y(0)); g.closePath(); g.fillStyle = up ? 'rgba(46,189,133,0.12)' : 'rgba(246,70,93,0.12)'; g.fill();
      g.fillStyle = muted; g.font = '11px sans-serif'; g.textBaseline = 'middle';
      g.fillText(money(hi), w - pad - 54, y(hi) + 4); if (lo !== hi) g.fillText(money(lo), w - pad - 54, y(lo) - 4);
    });
    return c;
  }

  private calendar(closed: Trade[]): HTMLElement {
    const y = this.month.getFullYear(), m = this.month.getMonth(), byDay = new Map<string, { net: number; n: number }>();
    for (const t of closed) { const k = dayKey(t.closeT); const d = byDay.get(k) || { net: 0, n: 0 }; d.net += t.net; d.n++; byDay.set(k, d); }
    const first = new Date(Date.UTC(y, m, 1)), days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), lead = (first.getUTCDay() + 6) % 7;
    const max = Math.max(1, ...[...byDay.entries()].filter(([k]) => k.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`)).map(([, d]) => Math.abs(d.net)));
    const cells: HTMLElement[] = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => h('div', { class: 'jr-dow' }, d));
    for (let i = 0; i < lead; i++) cells.push(h('div'));
    let monthNet = 0;
    for (let d = 1; d <= days; d++) {
      const k = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, v = byDay.get(k);
      if (v) monthNet += v.net;
      const a = v ? 0.12 + 0.5 * (Math.abs(v.net) / max) : 0;
      cells.push(h('button', { class: 'jr-day' + (this.day === k ? ' on' : '') + (this.d.days[k] ? ' noted' : ''), style: v ? { background: v.net >= 0 ? `rgba(46,189,133,${a})` : `rgba(246,70,93,${a})` } : {}, title: v ? `${v.n} trade${v.n > 1 ? 's' : ''}, ${pl(v.net)}` : 'No trades', onclick: () => { this.day = this.day === k ? null : k; this.render(); } },
        h('span', null, String(d)), v ? h('b', null, (v.net >= 0 ? '+' : '−') + Math.abs(Math.round(v.net)).toLocaleString('en-US')) : null, v ? h('i', null, v.n + (v.n > 1 ? ' trades' : ' trade')) : null));
    }
    const nav = (d: number) => () => { this.month = new Date(y, m + d, 1); this.render(); };
    return h('div', null, h('div', { class: 'jr-h jr-calhead' }, h('button', { class: 'ibtn', onclick: nav(-1) }, '‹'), h('span', null, `${MONTHS[m]} ${y}`), h('button', { class: 'ibtn', onclick: nav(1) }, '›'), h('div', { class: 'grow' }), h('b', { class: cls(monthNet) }, pl(monthNet))), h('div', { class: 'jr-cal' }, cells));
  }

  private groupBy(list: Trade[], by: string): Map<string, Trade[]> {
    const g = new Map<string, Trade[]>(), put = (k: string, t: Trade) => { let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(t); };
    for (const t of list) {
      if (by === 'Session') put(sessionOf(t.openT), t);
      else if (by === 'Hour') { const hr = Math.floor(nyMinutes(t.openT) / 60); put(`${String(hr).padStart(2, '0')}:00 NY`, t); }
      else if (by === 'Weekday') put(WEEKDAYS[nyDate(t.openT).getUTCDay()], t);
      else if (by === 'Setup') put(this.peek(t).setup || 'No setup', t);
      else if (by === 'Mistake') { const tags = this.peek(t).tags || []; if (!tags.length) put('No mistake tagged', t); for (const x of tags) put(x, t); }
      else if (by === 'Symbol') put(t.symbol.split(' ')[0], t);
      else put(t.side > 0 ? 'Long' : 'Short', t);
    }
    return g;
  }
  private breakdown(list: Trade[]): HTMLElement {
    const by = this.d.cfg.by, g = this.groupBy(list, by);
    const rows = [...g.entries()].map(([k, a]) => ({ k, net: sum(a.map((t) => t.net)), n: a.length, win: a.filter((t) => t.net > 0).length / a.length }));
    if (by === 'Hour') rows.sort((a, b) => (a.k < b.k ? -1 : 1)); else if (by === 'Weekday') rows.sort((a, b) => WEEKDAYS.indexOf(a.k) - WEEKDAYS.indexOf(b.k)); else rows.sort((a, b) => b.net - a.net);
    const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
    return h('div', null,
      h('div', { class: 'jr-h jr-tabs' }, ['Session', 'Hour', 'Weekday', 'Setup', 'Mistake', 'Symbol', 'Side'].map((b) => h('button', { class: 'tr-tab' + (by === b ? ' on' : ''), onclick: () => { this.d.cfg.by = b; this.save(); this.render(); } }, b))),
      rows.length ? h('div', { class: 'jr-bars' }, rows.map((r) => h('div', { class: 'jr-bar' }, h('span', { class: 'jr-bk' }, r.k), h('div', { class: 'jr-bt' }, h('div', { class: r.net >= 0 ? 'up' : 'down', style: { width: (Math.abs(r.net) / max) * 100 + '%' } })), h('b', { class: cls(r.net) }, pl(r.net)), h('i', null, `${(r.win * 100).toFixed(0)}% · ${r.n}`)))) : h('div', { class: 'empty' }, 'No closed trades in this period.'));
  }

  /** Plain-language findings; each needs a minimum sample before it is shown. */
  private insights(list: Trade[]): HTMLElement {
    const out: [string, string][] = [], MIN = 5;
    const part = (a: Trade[]) => `${pl(sum(a.map((t) => t.net)))} over ${a.length} trades, ${((a.filter((t) => t.net > 0).length / a.length) * 100).toFixed(0)}% winners`;
    if (list.length < MIN) return h('div', { class: 'empty' }, `Insights appear after ${MIN} closed trades in the selected period (${list.length} so far).`);
    const ses = [...this.groupBy(list, 'Session').entries()].filter(([, a]) => a.length >= 3).map(([k, a]) => ({ k, a, net: sum(a.map((t) => t.net)) })).sort((a, b) => b.net - a.net);
    if (ses.length > 1) { const b = ses[0], w = ses[ses.length - 1]; if (b.net > 0) out.push(['up', `Best session: ${b.k} (${part(b.a)}).`]); if (w.net < 0) out.push(['down', `Worst session: ${w.k} (${part(w.a)}).`]); }
    const longs = list.filter((t) => t.side > 0), shorts = list.filter((t) => t.side < 0);
    if (longs.length >= 3 && shorts.length >= 3) { const a = sum(longs.map((t) => t.net)), b = sum(shorts.map((t) => t.net)); if (Math.sign(a) !== Math.sign(b)) out.push([a > b ? 'up' : 'down', `Longs ${pl(a)}, shorts ${pl(b)}: one side is carrying the other.`]); }
    const st = stats(list, this.peek);
    if (st.wins >= 3 && st.losses >= 3 && st.holdLoss > st.holdWin * 1.3) out.push(['down', `You hold losers longer than winners: ${fmtDuration(st.holdLoss)} against ${fmtDuration(st.holdWin)} on average.`]);
    if (st.wins >= 3 && st.losses >= 3 && Math.abs(st.avgLoss) > st.avgWin) out.push(['down', `Your average loss (${money(Math.abs(st.avgLoss))}) is bigger than your average win (${money(st.avgWin)}); you need more than ${((Math.abs(st.avgLoss) / (st.avgWin + Math.abs(st.avgLoss))) * 100).toFixed(0)}% winners just to break even.`]);
    // trades opened shortly after a loss on the same account
    const sorted = [...list].sort((a, b) => a.openT - b.openT), revenge: Trade[] = [];
    for (const t of sorted) { const prev = sorted.filter((p) => p.account === t.account && p.closeT <= t.openT && p.closeT > t.openT - 10 * 60000).pop(); if (prev && prev.net < 0) revenge.push(t); }
    if (revenge.length >= 3) { const net = sum(revenge.map((t) => t.net)), rest = list.filter((t) => !revenge.includes(t)); if (rest.length && avg(revenge.map((t) => t.net)) < avg(rest.map((t) => t.net))) out.push(['down', `Trades opened within 10 minutes of a loss: ${part(revenge)}. Your other trades average ${pl(avg(rest.map((t) => t.net)))} each; these average ${pl(net / revenge.length)}.`]); }
    // busy days
    const days = new Map<string, Trade[]>(); for (const t of list) { const k = dayKey(t.closeT); days.set(k, [...(days.get(k) || []), t]); }
    if (days.size >= 4) {
      const counts = [...days.values()].map((a) => a.length).sort((a, b) => a - b), med = counts[counts.length >> 1];
      const busy = [...days.values()].filter((a) => a.length > med * 1.5), calm = [...days.values()].filter((a) => a.length <= med * 1.5);
      if (busy.length >= 2 && calm.length >= 2) { const b = avg(busy.map((a) => sum(a.map((t) => t.net)))), c = avg(calm.map((a) => sum(a.map((t) => t.net)))); if (b < c) out.push(['down', `Days with more than ${Math.floor(med * 1.5)} trades end at ${pl(b)} on average; calmer days at ${pl(c)}.`]); }
    }
    const big = Math.max(...list.map((t) => t.qty)), small = Math.min(...list.map((t) => t.qty));
    if (big > small) { const med = [...list].map((t) => t.qty).sort((a, b) => a - b)[list.length >> 1], hi = list.filter((t) => t.qty > med), lo = list.filter((t) => t.qty <= med); if (hi.length >= 3 && lo.length >= 3 && sum(hi.map((t) => t.net)) < 0 && sum(lo.map((t) => t.net)) > 0) out.push(['down', `Your larger positions lose (${part(hi)}) while normal size makes money (${part(lo)}).`]); }
    const withMfe = list.filter((t) => t.net > 0 && (this.peek(t).mfe || 0) > 0);
    if (withMfe.length >= 3) { const got = sum(withMfe.map((t) => t.pnl)), best = sum(withMfe.map((t) => this.peek(t).mfe!)); if (best > 0 && got / best < 0.6) out.push(['down', `On winners you keep ${((got / best) * 100).toFixed(0)}% of the best open profit (${money(got)} of ${money(best)}).`]); }
    for (const [k, a] of this.groupBy(list, 'Mistake')) if (k !== 'No mistake tagged' && a.length >= 2) { const net = sum(a.map((t) => t.net)); if (net < 0) out.push(['down', `"${k}" has cost ${money(-net)} over ${a.length} trades.`]); }
    const sets = [...this.groupBy(list, 'Setup').entries()].filter(([k, a]) => k !== 'No setup' && a.length >= 3).map(([k, a]) => ({ k, a, net: sum(a.map((t) => t.net)) })).sort((a, b) => b.net - a.net);
    if (sets.length) { out.push([sets[0].net >= 0 ? 'up' : 'down', `Best setup: ${sets[0].k} (${part(sets[0].a)}).`]); const w = sets[sets.length - 1]; if (sets.length > 1 && w.net < 0) out.push(['down', `Losing setup: ${w.k} (${part(w.a)}).`]); }
    const untagged = list.filter((t) => !this.peek(t).setup).length;
    if (untagged > list.length / 2) out.push(['', `${untagged} of ${list.length} trades have no setup yet. Tag them to see which setups actually pay.`]);
    if (!out.length) out.push(['', 'Nothing stands out in this period.']);
    return h('div', { class: 'jr-ins' }, out.map(([c, text]) => h('div', { class: 'jr-in ' + c }, h('i'), h('span', null, text))));
  }

  private dayNote(): HTMLElement | null {
    if (!this.day) return null;
    const k = this.day;
    return h('div', { class: 'jr-box' }, h('div', { class: 'jr-h' }, `Notes for ${k}`), h('textarea', { class: 'inp', rows: 3, placeholder: 'Plan before the session, review after it…', value: this.d.days[k] || '', oninput: (e: any) => { if (e.target.value.trim()) this.d.days[k] = e.target.value; else delete this.d.days[k]; this.save(); } }));
  }

  private table(list: Trade[], open: Trade[]): HTMLElement {
    const rows = [...open, ...[...list].reverse()].slice(0, 600);
    const head = h('div', { class: 'jr-tr head' }, ['Closed', 'Account', 'Symbol', 'Side', 'Qty', 'Entry', 'Exit', 'Net P/L', 'R', 'Held', 'Setup', ''].map((x) => h('span', null, x)));
    return h('div', { class: 'jr-box jr-table' }, h('div', { class: 'jr-h' }, `Trades (${list.length}${open.length ? ` + ${open.length} open` : ''})`), head,
      rows.length ? rows.map((t) => {
        const m = this.peek(t), r = rOf(t, m);
        return h('div', { class: 'jr-tr' + (this.sel === t.id ? ' on' : ''), onclick: () => { this.sel = this.sel === t.id ? null : t.id; this.render(); } },
          h('span', null, t.open ? 'open' : this.fmtT(t.closeT)), h('span', null, t.account), h('span', null, t.symbol), h('b', { class: t.side > 0 ? 'up' : 'down' }, t.side > 0 ? 'Long' : 'Short'), h('span', null, String(t.qty)),
          h('span', null, this.fmtP(t.entry, t)), h('span', null, t.open ? '—' : this.fmtP(t.exit, t)), h('b', { class: cls(t.net) }, t.open ? '—' : pl(t.net)), h('span', { class: r == null ? '' : cls(r) }, r == null ? '—' : (r > 0 ? '+' : '') + r.toFixed(2) + 'R'),
          h('span', null, t.open ? '—' : fmtDuration(t.closeT - t.openT)), h('span', { class: 'jr-setup' }, m.setup || ''), h('span', { class: 'jr-flags' }, (m.tags?.length ? '⚑ ' : '') + (m.rating ? '★'.repeat(m.rating) : '') + (m.notes ? ' ✎' : '')));
      }) : h('div', { class: 'empty' }, 'No trades in this period.'));
  }

  private detail(t: Trade): HTMLElement {
    const m = this.meta(t), r = rOf(t, m), touch = () => { this.save(); this.rerender(); };
    const pick = async (kind: 'setups' | 'mistakes') => { const v = await promptText(kind === 'setups' ? 'New setup' : 'New mistake tag'); if (v && v.trim() && !this.d[kind].includes(v.trim())) { this.d[kind].push(v.trim()); if (kind === 'setups') m.setup = v.trim(); else m.tags = [...(m.tags || []), v.trim()]; this.save(); this.render(); } };
    const row = (k: string, v: string, c = '') => h('div', { class: 'jr-kv' }, h('span', null, k), h('b', { class: c }, v));
    return h('div', { class: 'jr-detail' },
      h('div', { class: 'jr-dhead' }, h('b', { class: t.side > 0 ? 'up' : 'down' }, `${t.side > 0 ? 'Long' : 'Short'} ${t.qty} ${t.symbol}`), h('b', { class: cls(t.net) }, t.open ? 'open' : pl(t.net))),
      h('button', { class: 'btn primary jr-show', onclick: () => this.showOnChart(t) }, 'Show on chart'),
      row('Account', t.account), row('Opened', this.fmtT(t.openT)), row('Closed', t.open ? '—' : this.fmtT(t.closeT)), row('Held', t.open ? '—' : fmtDuration(t.closeT - t.openT)),
      row('Entry → exit', `${this.fmtP(t.entry, t)} → ${t.open ? '—' : this.fmtP(t.exit, t)}`), row('Points', t.open ? '—' : ((t.exit - t.entry) * t.side).toFixed(decimalsFor(t.tick))),
      row('Gross / fees', `${pl(t.pnl)} / ${money(t.comm)}`), row('Session', sessionOf(t.openT)),
      h('div', { class: 'jr-kv' }, h('span', null, 'Initial stop'), h('input', { class: 'inp mini jr-stop', type: 'number', step: t.tick, value: m.stop ?? '', placeholder: 'price', title: 'Used for the R multiple. Filled in automatically when the trade has a stop order.', onchange: (e: any) => { const v = +e.target.value; if (v > 0) m.stop = v; else delete m.stop; touch(); } })),
      row('R multiple', r == null ? '—' : (r > 0 ? '+' : '') + r.toFixed(2) + 'R', r == null ? '' : cls(r)),
      m.mfe != null || m.mae != null ? row('Best / worst open P/L', `${pl(m.mfe || 0)} / ${pl(m.mae || 0)}`) : null,
      h('div', { class: 'jr-h' }, 'Setup'),
      h('div', { class: 'jr-chips' }, this.d.setups.map((s) => h('button', { class: 'jr-chip' + (m.setup === s ? ' on' : ''), onclick: () => { m.setup = m.setup === s ? undefined : s; this.save(); this.render(); } }, s)), h('button', { class: 'jr-chip add', onclick: () => pick('setups') }, '+')),
      h('div', { class: 'jr-h' }, 'Mistakes'),
      h('div', { class: 'jr-chips' }, this.d.mistakes.map((s) => h('button', { class: 'jr-chip bad' + (m.tags?.includes(s) ? ' on' : ''), onclick: () => { const cur = m.tags || []; m.tags = cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]; this.save(); this.render(); } }, s)), h('button', { class: 'jr-chip add', onclick: () => pick('mistakes') }, '+')),
      h('div', { class: 'jr-h' }, 'How well did you follow your plan?'),
      h('div', { class: 'jr-stars' }, [1, 2, 3, 4, 5].map((n) => h('button', { class: (m.rating || 0) >= n ? 'on' : '', onclick: () => { m.rating = m.rating === n ? 0 : n; this.save(); this.render(); } }, '★'))),
      h('div', { class: 'jr-h' }, 'Notes'),
      h('textarea', { class: 'inp', rows: 5, placeholder: 'Why did you take it? What would you do differently?', value: m.notes || '', oninput: (e: any) => { m.notes = e.target.value; this.save(); } }),
      h('div', { class: 'jr-h' }, 'Fills'),
      h('div', { class: 'jr-fills' }, t.fills.map((f) => h('div', null, h('span', null, this.fmtT(f.t)), h('b', { class: f.buy ? 'up' : 'down' }, `${f.buy ? 'Buy' : 'Sell'} ${f.qty}`), h('span', null, this.fmtP(f.price, t))))));
  }

  private async showOnChart(t: Trade) {
    this.close();
    if (!this.d.cfg.marks) { this.d.cfg.marks = true; this.marksCache.clear(); this.save(); }
    await this.app.showTrade(t.symbol, t.openT, t.closeT || Date.now());
  }

  private exportCsv(list: Trade[]) {
    const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = [['opened', 'closed', 'account', 'symbol', 'side', 'qty', 'entry', 'exit', 'gross', 'fees', 'net', 'r', 'setup', 'mistakes', 'rating', 'notes']];
    for (const t of list) { const m = this.peek(t), r = rOf(t, m); rows.push([new Date(t.openT).toISOString(), new Date(t.closeT).toISOString(), t.account, t.symbol, t.side > 0 ? 'long' : 'short', t.qty, t.entry, t.exit, t.pnl.toFixed(2), t.comm.toFixed(2), t.net.toFixed(2), r == null ? '' : r.toFixed(2), m.setup || '', (m.tags || []).join('; '), m.rating || '', m.notes || ''].map(esc)); }
    download('trade4free-journal.csv', rows.map((r) => r.join(',')).join('\n'), 'text/csv');
  }
}
