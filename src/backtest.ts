// Backtest account: a paper account that only exists inside bar replay.
// Orders are filled from the replayed candles; nothing is ever sent to NinjaTrader.
import type { Bar, SymbolInfo } from './types';
import type { Broker, Exec, OrderReq, TAccount, TOrder } from './data/feeds';
import { store, tradingDay } from './util';

export interface BtCfg {
  name: string;
  /** Starting balance in dollars. */
  balance: number;
  /** Commission and fees per contract, per side, in dollars. */
  comm: number;
  /** Other commission for some symbols, by root symbol (for example MNQ). */
  commBy: Record<string, number>;
  /** Slippage in ticks on market and stop orders (always against you). */
  slip: number;
  /** true: a limit order fills only when price trades one tick through it. false: a touch is enough. */
  limitThrough: boolean;
  /** When one candle reaches both the stop loss and the take profit of a position. */
  both: 'stop' | 'target' | 'candle';
  /** Largest position in contracts, 0 = no limit. */
  maxQty: number;
  /** Daily loss limit in dollars, 0 = none. Trading pauses until the next trading day. */
  dailyLoss: number;
  /** Maximum drawdown in dollars, 0 = none. Reaching it fails the account. */
  dd: number;
  ddType: 'trailing' | 'eod' | 'static';
  /** Trailing drawdown stops rising once it reaches the starting balance. */
  ddLock: boolean;
  /** Profit target in dollars, 0 = none. */
  target: number;
}
interface BtState { cash: number; realized: number; comm: number; peak: number; day: number; dayStart: number; paused: boolean; failed: string; hitTarget: boolean; seq: number; trades: number }
interface Sym { tick: number; pv: number; last: number; t: number }

export const defaultBt = (): BtCfg => ({ name: 'Backtest', balance: 50000, comm: 2.5, commBy: { MNQ: 0.6, MES: 0.6, MYM: 0.6, M2K: 0.6, MGC: 0.6, MCL: 0.6 }, slip: 1, limitThrough: false, both: 'stop', maxQty: 0, dailyLoss: 0, dd: 0, ddType: 'trailing', ddLock: true, target: 0 });
const rootOf = (s: string) => s.trim().split(' ')[0].toUpperCase();
const r2 = (v: number) => Math.round(v * 100) / 100;

export class BacktestBroker implements Broker {
  id = 'backtest' as const;
  ready = true;
  cfg: BtCfg;
  accounts: TAccount[];
  onChange: () => void = () => {};
  onNotice: (level: string, message: string) => void = () => {};
  onExec: (e: Exec) => void = () => {};
  private st: BtState;
  private syms = new Map<string, Sym>();
  private nextId = 1;
  private brackets = new Map<number, { sl: number; tp: number }>();
  private oco = new Map<number, number>();

  constructor() {
    const saved = store.get<{ cfg?: Partial<BtCfg>; st?: Partial<BtState> }>('backtest', {});
    this.cfg = { ...defaultBt(), ...(saved.cfg || {}) };
    this.st = { ...this.fresh(), ...(saved.st || {}) };
    this.accounts = [{ name: this.cfg.name, connected: true, cash: this.st.cash, netliq: this.st.cash, realized: this.st.realized, unrealized: 0, positions: [], orders: [] }];
  }
  private fresh(): BtState { return { cash: this.cfg.balance, realized: 0, comm: 0, peak: this.cfg.balance, day: 0, dayStart: this.cfg.balance, paused: false, failed: '', hitTarget: false, seq: 0, trades: 0 }; }
  private get a() { return this.accounts[0]; }
  private persist() { store.set('backtest', { cfg: this.cfg, st: this.st }); }
  async history() { return []; }

  /** Whether any position or order is open. */
  get busy() { return this.a.positions.length > 0 || this.a.orders.length > 0; }
  /** Numbers for the panel and the settings window. */
  get status() {
    const a = this.a, c = this.cfg;
    return { failed: this.st.failed, paused: this.st.paused, floor: this.floor(), dayPnl: r2(a.netliq - this.st.dayStart), net: r2(a.netliq - c.balance), commPaid: r2(this.st.comm), fills: this.st.trades, hitTarget: this.st.hitTarget };
  }
  /** The balance below which the account fails, or null when no drawdown rule is set. */
  private floor(): number | null {
    const c = this.cfg; if (!(c.dd > 0)) return null;
    if (c.ddType === 'static') return c.balance - c.dd;
    const f = this.st.peak - c.dd;
    return c.ddLock ? Math.min(f, c.balance) : f;
  }
  commission(symbol: string): number { const v = this.cfg.commBy[rootOf(symbol)]; return v != null && v >= 0 ? v : Math.max(0, this.cfg.comm || 0); }

  setCfg(patch: Partial<BtCfg>) {
    Object.assign(this.cfg, patch);
    if (!this.cfg.name.trim()) this.cfg.name = 'Backtest';
    this.a.name = this.cfg.name;
    this.persist(); this.onChange();
  }
  /** Back to the starting balance with nothing open. The recorded trades are the journal's to remove. */
  reset() {
    const seq = this.st.seq;
    this.a.positions = []; this.a.orders = []; this.brackets.clear(); this.oco.clear();
    this.st = { ...this.fresh(), seq };
    this.sync(); this.persist(); this.onChange();
  }
  private sync() { const a = this.a; a.cash = this.st.cash; a.realized = this.st.realized; this.mark(); }

  // ------------------------------------------------------------------ replay feed
  /** The replay shows a new newest candle. `first`: the replay starts here, so this candle fills nothing. */
  feed(info: SymbolInfo, bar: Bar, first: boolean) {
    let s = this.syms.get(info.symbol);
    if (!s) this.syms.set(info.symbol, (s = { tick: info.tickSize || 0.01, pv: info.pointValue || 1, last: bar.c, t: bar.t }));
    s.tick = info.tickSize || s.tick; s.pv = info.pointValue || s.pv;
    const prev = s.last; s.t = bar.t;
    if (first) { s.last = bar.c; this.roll(bar.t, true); }
    else {
      this.roll(bar.t, false);
      this.move(info.symbol, s, prev, bar.o, bar, true);
      const path = bar.c >= bar.o ? [bar.l, bar.h, bar.c] : [bar.h, bar.l, bar.c];
      let cur = bar.o;
      for (const next of path) { s.last = next; this.move(info.symbol, s, cur, next, bar, false); cur = next; }
      s.last = bar.c;
    }
    this.mark(); this.rules(); this.persist(); this.onChange();
  }
  /** Leaving the replay (or jumping to another start): close what is open at the last replayed price. */
  end() {
    if (this.busy) { this.closeAll('Replay ended'); this.mark(); this.persist(); this.onChange(); }
    this.syms.clear();
  }
  private roll(t: number, start: boolean) {
    const day = tradingDay(t), st = this.st;
    if (day === st.day) return;
    if (!start && this.cfg.ddType === 'eod' && this.a.netliq > st.peak) st.peak = this.a.netliq;
    st.day = day; st.dayStart = this.a.netliq; st.paused = false;
  }
  /** Price moved from `from` to `to` inside (or, for `gap`, before) the candle: fill what that triggers, nearest first. */
  private move(symbol: string, s: Sym, from: number, to: number, bar: Bar, gap: boolean) {
    const a = this.a, up = to >= from, tick = s.tick;
    let cur = from;
    for (let guard = 0; guard < 300; guard++) {
      let best: TOrder | null = null, bp = 0;
      for (const o of a.orders) {
        if (o.symbol !== symbol || (o.type !== 'stop' && o.type !== 'limit')) continue;
        const isStop = o.type === 'stop', px = isStop ? o.stop : o.limit;
        // Rising prices trigger buy stops and sell limits; falling prices trigger sell stops and buy limits.
        if (up !== (isStop ? o.side === 'buy' : o.side === 'sell')) continue;
        const need = !isStop && this.cfg.limitThrough ? px + (up ? tick : -tick) : px;
        if (up ? need > to : need < to) continue;
        const at = up ? Math.max(px, cur) : Math.min(px, cur);
        if (!best || (up ? at < bp : at > bp)) { best = o; bp = at; }
      }
      if (!best) break;
      let o: TOrder = best, price = gap ? to : bp;
      if (!gap) {
        // The same candle also reached the other side of the bracket: which one came first cannot be known from one candle.
        const pid = this.oco.get(o.id), partner = pid != null ? a.orders.find((x) => x.id === pid) : undefined;
        if (partner) {
          const pp = partner.type === 'stop' ? partner.stop : partner.limit, inBar = pp >= bar.l && pp <= bar.h;
          const want = this.cfg.both === 'stop' ? 'Stop loss' : this.cfg.both === 'target' ? 'Take profit' : '';
          if (inBar && want && partner.name === want && o.name !== want) { o = partner; price = pp; }
        }
      }
      if (o.type === 'stop') price += (o.side === 'buy' ? 1 : -1) * Math.max(0, this.cfg.slip || 0) * tick;
      this.fill(o, price, s);
      if (o === best) cur = bp;
    }
  }

  // ------------------------------------------------------------------ fills and rules
  private mark() {
    const a = this.a; let u = 0;
    for (const p of a.positions) { const s = this.syms.get(p.symbol); p.pnl = s ? r2((s.last - p.avg) * p.qty * p.pv) : p.pnl; u += p.pnl; }
    a.unrealized = r2(u); a.netliq = r2(a.cash + u);
    if (this.cfg.ddType === 'trailing' && a.netliq > this.st.peak) this.st.peak = a.netliq;
  }
  private fill(o: TOrder, raw: number, s: Sym) {
    const a = this.a, st = this.st, signed = o.side === 'buy' ? o.qty : -o.qty;
    const price = +(Math.round(raw / s.tick) * s.tick).toFixed(10);
    a.orders = a.orders.filter((x) => x !== o);
    let p = a.positions.find((x) => x.symbol === o.symbol);
    if (!p) { p = { symbol: o.symbol, qty: 0, avg: 0, pnl: 0, tick: o.tick, pv: o.pv }; a.positions.push(p); }
    if (p.qty === 0 || Math.sign(p.qty) === Math.sign(signed)) { p.avg = (p.avg * Math.abs(p.qty) + price * o.qty) / (Math.abs(p.qty) + o.qty); p.qty += signed; }
    else {
      const closing = Math.min(Math.abs(p.qty), o.qty), pl = (price - p.avg) * closing * Math.sign(p.qty) * p.pv;
      st.realized += pl; st.cash += pl; p.qty += signed;
      if (p.qty !== 0 && Math.sign(p.qty) === Math.sign(signed)) p.avg = price;
    }
    const comm = r2(this.commission(o.symbol) * o.qty);
    st.cash = r2(st.cash - comm); st.realized = r2(st.realized - comm); st.comm = r2(st.comm + comm); st.trades++;
    a.cash = st.cash; a.realized = st.realized;
    this.onNotice('fill', `Backtest fill: ${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} ${o.symbol} @ ${price}`);
    const ex: Exec = { id: 'BT' + String(++st.seq).padStart(7, '0'), account: a.name, symbol: o.symbol, t: s.t, side: o.side, qty: o.qty, price, comm, name: o.name, tick: o.tick, pv: o.pv };
    this.onExec(ex);
    const partner = this.oco.get(o.id);
    if (partner != null) { this.oco.delete(o.id); this.oco.delete(partner); a.orders = a.orders.filter((x) => x.id !== partner); }
    const br = this.brackets.get(o.id);
    if (br) {
      this.brackets.delete(o.id);
      const exit = o.side === 'buy' ? 'sell' : 'buy', mk = (type: 'limit' | 'stop', px: number, name: string): TOrder => ({ id: this.nextId++, symbol: o.symbol, side: exit, type, qty: o.qty, filled: 0, limit: type === 'limit' ? px : 0, stop: type === 'stop' ? px : 0, state: 'Working', name, tick: o.tick, pv: o.pv });
      const sl = br.sl > 0 ? mk('stop', br.sl, 'Stop loss') : null, tp = br.tp > 0 ? mk('limit', br.tp, 'Take profit') : null;
      if (sl) a.orders.push(sl); if (tp) a.orders.push(tp);
      if (sl && tp) { this.oco.set(sl.id, tp.id); this.oco.set(tp.id, sl.id); }
    }
    if (p.qty === 0) {
      a.positions = a.positions.filter((x) => x !== p);
      // Flat: stop loss and take profit orders left over for this symbol have nothing to protect.
      for (const x of [...a.orders]) if (x.symbol === o.symbol && (x.name === 'Stop loss' || x.name === 'Take profit')) { a.orders = a.orders.filter((y) => y !== x); this.oco.delete(x.id); }
    }
  }
  private closeAll(name: string) {
    const a = this.a;
    a.orders = []; this.brackets.clear(); this.oco.clear();
    for (const p of [...a.positions]) {
      const s = this.syms.get(p.symbol); if (!s) { a.positions = a.positions.filter((x) => x !== p); continue; }
      this.fill({ id: this.nextId++, symbol: p.symbol, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty), filled: 0, limit: 0, stop: 0, state: 'Working', name, tick: p.tick, pv: p.pv }, s.last, s);
    }
  }
  private rules() {
    const a = this.a, c = this.cfg, st = this.st;
    if (st.failed) return;
    const floor = this.floor();
    if (floor != null && a.netliq <= floor) {
      st.failed = 'Maximum drawdown reached';
      this.closeAll('Rule'); this.mark();
      this.onNotice('error', `Backtest account failed: maximum drawdown reached (balance ${a.netliq.toFixed(2)}, limit ${floor.toFixed(2)}). Reset the account to go on.`);
      return;
    }
    if (c.dailyLoss > 0 && !st.paused && a.netliq - st.dayStart <= -c.dailyLoss) {
      st.paused = true;
      this.closeAll('Rule'); this.mark();
      this.onNotice('error', 'Backtest account: daily loss limit reached. Trading resumes on the next trading day of the replay.');
    }
    if (c.target > 0 && !st.hitTarget && st.cash - c.balance >= c.target && !a.positions.length) { st.hitTarget = true; this.onNotice('alert', `Backtest account: profit target of $${c.target} reached.`); }
  }

  // ------------------------------------------------------------------ orders
  async order(r: OrderReq): Promise<string | null> {
    const a = this.a, st = this.st, s = this.syms.get(r.symbol), qty = Math.round(r.qty);
    if (st.failed) return `This backtest account has failed (${st.failed.toLowerCase()}). Reset it in the backtest account settings.`;
    if (st.paused) return 'Daily loss limit reached. Trading resumes on the next trading day of the replay.';
    if (!s) return 'This chart has not loaded the backtest date yet. Try again in a moment.';
    if (!(qty >= 1) || qty > 500) return 'Quantity must be between 1 and 500.';
    if (r.type !== 'market' && !(r.price! > 0)) return 'A price is required.';
    if (this.cfg.maxQty > 0) {
      const pos = a.positions.find((p) => p.symbol === r.symbol)?.qty || 0, after = Math.abs(pos + (r.side === 'buy' ? qty : -qty));
      if (after > this.cfg.maxQty && after > Math.abs(pos)) return `This account allows at most ${this.cfg.maxQty} contract${this.cfg.maxQty === 1 ? '' : 's'}.`;
    }
    const o: TOrder = { id: this.nextId++, symbol: r.symbol, side: r.side, type: r.type, qty, filled: 0, limit: r.type === 'limit' ? r.price || 0 : 0, stop: r.type === 'stop' ? r.price || 0 : 0, state: 'Working', name: 'Entry', tick: s.tick, pv: s.pv };
    if (r.sl || r.tp) this.brackets.set(o.id, { sl: r.sl || 0, tp: r.tp || 0 });
    a.orders.push(o);
    const dir = r.side === 'buy' ? 1 : -1;
    if (r.type === 'market') this.fill(o, s.last + dir * Math.max(0, this.cfg.slip || 0) * s.tick, s);
    // A limit order on the wrong side of the market fills straight away, at the market.
    else if (r.type === 'limit' && (r.side === 'buy' ? o.limit >= s.last : o.limit <= s.last)) this.fill(o, s.last, s);
    this.mark(); this.rules(); this.persist(); this.onChange();
    return null;
  }
  modify(id: number, price: number, qty = 0) {
    const o = this.a.orders.find((x) => x.id === id); if (!o) return;
    const s = this.syms.get(o.symbol);
    if (s) price = +(Math.round(price / s.tick) * s.tick).toFixed(10);
    if (o.type === 'limit') o.limit = price; else o.stop = price;
    if (qty > 0) o.qty = qty;
    this.onChange();
  }
  cancel(id: number) { this.a.orders = this.a.orders.filter((x) => x.id !== id); this.brackets.delete(id); const p = this.oco.get(id); this.oco.delete(id); if (p != null) this.oco.delete(p); this.onChange(); }
  cancelAll(_account: string, symbol: string) { for (const o of [...this.a.orders]) if (symbol === '*' || o.symbol === symbol) this.cancel(o.id); }
  flatten(account: string, symbol: string) {
    this.cancelAll(account, symbol);
    for (const p of [...this.a.positions]) if (symbol === '*' || p.symbol === symbol) {
      const s = this.syms.get(p.symbol); if (!s) continue;
      this.fill({ id: this.nextId++, symbol: p.symbol, side: p.qty > 0 ? 'sell' : 'buy', type: 'market', qty: Math.abs(p.qty), filled: 0, limit: 0, stop: 0, state: 'Working', name: 'Close', tick: p.tick, pv: p.pv }, s.last + (p.qty > 0 ? -1 : 1) * Math.max(0, this.cfg.slip || 0) * s.tick, s);
    }
    this.mark(); this.rules(); this.persist(); this.onChange();
  }
}
