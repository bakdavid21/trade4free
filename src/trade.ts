import type { App } from './app';
import { Broker, PaperBroker, TAccount, TOrder, OrderReq } from './data/feeds';
import { BacktestBroker } from './backtest';
import type { TradeLine } from './chart/chart';
import { h, toast, confirmBox, MenuItem } from './ui/dom';
import { icon } from './ui/icons';
import { fmtNum, decimalsFor } from './util';

export interface TradeCfg { open: boolean; account: string; qty: number; type: 'market' | 'limit' | 'stop'; sl: number; tp: number; side: 'buy' | 'sell'; confirm: boolean; tab: 'positions' | 'orders'; h?: number }
export const defaultTrade = (): TradeCfg => ({ open: false, account: '', qty: 1, type: 'market', sl: 0, tp: 0, side: 'buy', confirm: true, tab: 'positions' });

const DRAFT = '#56678c', DRAFT_SL = '#a8505f', DRAFT_TP = '#3f8c74';
const money = (v: number) => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pl = (v: number) => (v > 0 ? '+' : '') + money(v);
const TYPE: Record<string, string> = { market: 'MKT', limit: 'LMT', stop: 'STP', stoplimit: 'STP LMT', other: '' };
const priceOf = (o: TOrder) => (o.type === 'limit' ? o.limit : o.stop);

/** Order ticket, positions and working orders; also feeds the chart's trade lines. */
/** A lockout's end as a clock time, with the day when it is not today. */
export function lockTime(until: number): string {
  const d = new Date(until), hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return d.toDateString() === new Date().toDateString() ? hm : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hm;
}

export class TradeUI {
  el = h('div', { class: 'trade hidden' });
  paper = new PaperBroker();
  /** The backtest account: used instead of the real one whenever the active chart is in bar replay. */
  bt = new BacktestBroker();
  private price = 0;
  private stats = h('div', { class: 'tr-stats' });
  private body = h('div', { class: 'tr-body' });
  private tabs = h('div', { class: 'tr-tabs' });
  private names = '';
  private busy = false;
  /** An order was just sent: the preview lines step aside for the real order lines until the ticket is touched again. */
  private sent = false;
  private revealSig = '';

  constructor(private app: App) {
    for (const b of [this.paper, this.bt, app.feeds.ninja] as Broker[]) {
      b.onChange = () => { if (b === this.broker) { this.app.journal?.track(); this.update(); } };
      b.onNotice = (level, msg) => { if (b === this.broker && this.cfg.open) toast(msg, level === 'error' ? 'error' : 'alert', level === 'error' ? 9000 : 4000); };
    }
  }
  get cfg(): TradeCfg { return this.app.ws.trade; }
  /** A backtest is running on the active chart (a plain bar replay does not trade). */
  get replaying(): boolean { return this.app.btOn; }
  get broker(): Broker { return this.replaying ? this.bt : this.app.feeds.isDemo ? this.paper : this.app.feeds.ninja; }
  /** The chosen account; never silently falls back to a live account. */
  get account(): TAccount | undefined {
    const list = this.broker.accounts;
    if (this.broker.id === 'backtest') return list[0];
    return list.find((a) => a.name === this.cfg.account) || list.find((a) => a.name === 'Sim101' || a.name === 'Paper');
  }
  private get symbol() { const c = this.app.cell; return c?.info?.symbol || ''; }
  /** 'leader' or 'follower' while copy trading is running and the chosen account takes part in it. */
  private get copyRole(): '' | 'leader' | 'follower' {
    const c = this.app.feeds.ninja.copy, a = this.account;
    if (!c || !c.on || !a || this.broker.id !== 'ninja') return '';
    return a.name === c.leader ? 'leader' : c.followers.some((f) => f.name === a.name) ? 'follower' : '';
  }
  /** When the chosen live account's manual lockout ends, or 0. */
  private get lockedUntil(): number { const a = this.account; return a && this.broker.id === 'ninja' ? this.app.feeds.ninja.lockedUntil(a.name) : 0; }
  private get sig() { const b = this.broker; return b.id + '#' + b.accounts.map((a) => a.name).join('|') + '#' + b.ready + '#' + this.symbol + '#' + this.app.feeds.ninja.orders + '#' + this.copyRole + '#' + this.lockedUntil; }
  /** The candles the order ticket goes by: in a replay only the ones replayed so far. */
  private bars() { const c = this.app.cell?.chart; return c ? (c.replayOn ? c.bars : c.all) : undefined; }
  private last(): number { const b = this.bars(); return b && b.length ? b[b.length - 1].c : NaN; }
  private fmt(v: number, tick: number) { return fmtNum(v, decimalsFor(tick)); }

  private needPreset = false;
  /** Opening the panel with no stop loss and take profit set: put both a sensible distance away (1 and 2 times the recent
   *  average bar size), so their lines are on the chart straight away and can be dragged. Nothing is sent until Buy/Sell. */
  private preset(): boolean {
    const cfg = this.cfg, c = this.app.cell, tick = c?.info?.tickSize, bars = this.bars();
    if (cfg.sl > 0 || cfg.tp > 0) { this.needPreset = false; return false; }
    if (!tick || !bars || bars.length < 5) return false; // chart still loading: tried again when it has data
    const n = Math.min(30, bars.length);
    let sum = 0;
    for (let i = bars.length - n; i < bars.length; i++) sum += bars[i].h - bars[i].l;
    const sl = Math.max(4, Math.round(sum / n / tick));
    cfg.sl = sl; cfg.tp = sl * 2; this.needPreset = false;
    return true;
  }
  toggle() { this.sent = false; this.cfg.open = !this.cfg.open; this.needPreset = this.cfg.open; if (this.cfg.open) this.preset(); this.app.save(); this.build(); this.app.refreshTop(); this.app.refreshReplay(); this.app.renderAll(); this.reveal(); }
  /** Makes sure the order preview, positions and orders are inside the visible price range (the scale no longer re-fits by itself). */
  reveal() {
    if (!this.cfg.open) return;
    for (const c of this.app.cells) { const lines = this.lines(c.info?.symbol, c === this.app.cell); if (lines.length) c.chart.reveal(lines.map((l) => l.price)); }
  }

  /** Rebuilds the whole panel (ticket included). */
  build() {
    this.el.classList.toggle('hidden', !this.cfg.open);
    if (!this.cfg.open) return;
    const cfg = this.cfg, b = this.broker, acct = this.account, save = () => { this.sent = false; this.app.save(); this.app.renderAll(); this.reveal(); };
    this.names = this.sig;
    this.el.style.height = '';
    if (!b.ready || !b.accounts.length) {
      this.el.replaceChildren(h('div', { class: 'tr-msg' }, h('b', null, 'Trading is not available yet. '),
        this.app.feeds.ninja.connected ? 'NinjaTrader is running but reported no accounts. Connect your broker in NinjaTrader (Connections menu).' : 'Start NinjaTrader and connect your account. The panel fills in by itself.'),
        h('button', { class: 'ibtn', title: 'Close', html: icon('x'), onclick: () => this.toggle() }));
      return;
    }
    const num = (value: number, title: string, min: number, on: (n: number) => void, cls = '') => h('input', { class: 'inp mini tr-num ' + cls, type: 'number', min, step: 1, value, title, oninput: (e: any) => { const n = Math.round(+e.target.value); if (n >= min) { on(n); save(); } } });
    const tick = this.app.cell?.info?.tickSize || 0.01;
    if (!this.price || !isFinite(this.price)) this.price = this.last();
    const priceInp = h('input', { class: 'inp mini tr-price' + (cfg.type === 'market' ? ' hidden' : ''), type: 'number', step: tick, value: isFinite(this.price) ? +this.price.toFixed(8) : '', title: 'Order price (or drag the preview line on the chart)', oninput: (e: any) => { this.price = +e.target.value; this.sent = false; this.app.renderAll(); } });
    const paper = b.id !== 'ninja', isBt = b.id === 'backtest';
    const viewOnly = !paper && !this.app.feeds.ninja.orders;
    const locked = this.lockedUntil;
    this.el.classList.toggle('view-only', viewOnly);
    this.el.classList.toggle('locked', !!locked);
    this.el.style.height = (cfg.h || 178) + 'px';
    const grip = h('div', { class: 'grip-y', title: 'Drag to resize', onpointerdown: (e: PointerEvent) => {
      e.preventDefault(); const h0 = this.el.getBoundingClientRect().height, y0 = e.clientY;
      const mv = (ev: PointerEvent) => { cfg.h = Math.max(110, Math.min(Math.round(h0 - (ev.clientY - y0)), innerHeight - 260)); this.el.style.height = cfg.h + 'px'; };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('resizing'); this.app.save(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); document.body.classList.add('resizing');
    } });
    this.el.replaceChildren(grip,
      h('div', { class: 'tr-ticket' },
        h('select', { class: 'inp mini tr-acct' + (paper ? ' paper' : ''), title: 'Trading account', onchange: (e: any) => { if (!isBt) cfg.account = e.target.value; save(); this.update(); } },
          b.accounts.map((a) => h('option', { value: a.name, selected: a === acct }, a.name + (isBt ? ' (backtest)' : paper ? ' (simulated)' : a.connected ? '' : ' (offline)')))),
        isBt ? h('button', { class: 'ibtn', title: 'Backtest settings: balance, commissions, slippage and rules', html: icon('gear', 15), onclick: () => this.app.backtestDialog() }) : null,
        h('b', { class: 'tr-sym' }, this.symbol || '—'),
        isBt ? h('span', { class: 'tr-view tr-bt', title: 'A backtest is running: orders go to the backtest account and are filled from the replayed candles. Nothing is sent to NinjaTrader.' }, 'Backtest') : null,
        viewOnly ? h('span', { class: 'tr-view', title: 'Trading from the phone is switched off. It can be switched on in trade4free on the computer (Phone button).' }, 'View only') : null,
        this.copyRole ? h('span', { class: 'tr-view tr-copy ' + this.copyRole, title: this.copyRole === 'leader' ? 'Copy trading is on: every position you take on this account is copied to the follower accounts.' : 'Copy trading is on and this account follows the leader. Orders you place here in a symbol the leader trades are corrected back to the leader\'s position.', onclick: () => this.app.copyDialog() }, this.copyRole === 'leader' ? 'Copy leader' : 'Copy follower') : null,
        // Direction first: the stop loss and take profit preview lines on the chart follow it.
        h('div', { class: 'tr-side', title: 'Direction of the order you are preparing. The stop loss and take profit lines on the chart follow it.' },
          (['buy', 'sell'] as const).map((sd) => h('button', { class: sd + (cfg.side === sd ? ' on' : ''), onclick: () => this.setSide(sd) }, sd === 'buy' ? 'Buy' : 'Sell'))),
        h('label', null, 'Qty', num(cfg.qty, 'Contracts', 1, (n) => (cfg.qty = n))),
        h('select', { class: 'inp mini', title: 'Order type', onchange: (e: any) => { cfg.type = e.target.value; save(); if (cfg.type !== 'market') { this.price = this.last(); priceInp.value = String(this.price); } priceInp.classList.toggle('hidden', cfg.type === 'market'); this.app.renderAll(); this.reveal(); } },
          (['market', 'limit', 'stop'] as const).map((t) => h('option', { value: t, selected: cfg.type === t }, t[0].toUpperCase() + t.slice(1)))),
        priceInp,
        h('label', { title: 'Stop loss distance in ticks (0 = none)' }, 'SL', num(cfg.sl, 'Stop loss in ticks, 0 = none', 0, (n) => (cfg.sl = n))),
        h('label', { title: 'Take profit distance in ticks (0 = none)' }, 'TP', num(cfg.tp, 'Take profit in ticks, 0 = none', 0, (n) => (cfg.tp = n))),
        locked ? h('button', { class: 'tr-btn off tr-locked', title: 'You locked this account out. New orders are refused until then; you can still close positions, cancel orders and move stops and targets. A lockout cannot be lifted early.', onclick: () => this.app.lockDialog() }, 'Locked until ' + lockTime(locked))
          : h('button', { class: 'tr-btn ' + cfg.side, title: 'Sends the order shown by the preview lines on the chart', onclick: () => this.submit(cfg.side) }, cfg.side === 'buy' ? 'Place buy order' : 'Place sell order'),
        h('div', { class: 'grow' }),
        h('label', { class: 'tr-chk', title: 'Ask before sending each order' }, h('input', { type: 'checkbox', checked: cfg.confirm, onchange: (e: any) => { cfg.confirm = e.target.checked; save(); } }), 'Confirm'),
        !paper && !viewOnly ? h('button', { class: 'ibtn tr-lockbtn', title: 'Lock out: block new orders on this account (or all accounts) for a while', html: icon('lock', 15), onclick: () => this.app.lockDialog() }) : null,
        h('button', { class: 'btn small', title: 'Cancel the working orders for this symbol', onclick: () => { const a = this.account; if (a && this.symbol) this.broker.cancelAll(a.name, this.symbol); } }, 'Cancel orders'),
        h('button', { class: 'btn small tr-flat', title: 'Close the position and cancel the orders for this symbol', onclick: () => { const a = this.account; if (a && this.symbol) this.broker.flatten(a.name, this.symbol); } }, 'Flatten'),
        h('button', { class: 'ibtn', title: 'Hide trading panel', html: icon('x'), onclick: () => this.toggle() })),
      h('div', { class: 'tr-bar' }, this.tabs, this.stats),
      this.body);
    this.update();
  }

  /** Refreshes numbers, tables and chart lines without touching the ticket inputs. */
  update() {
    if (!this.cfg.open) return;
    if (this.needPreset && this.preset()) { this.app.save(); this.build(); return; }
    const b = this.broker, key = this.sig;
    if (key !== this.names) { this.build(); return; }
    const a = this.account; if (!a) return;
    const cls = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
    this.stats.replaceChildren(
      h('span', null, 'Net liq ', h('b', null, money(a.netliq || a.cash))),
      h('span', null, 'Realized ', h('b', { class: cls(a.realized) }, pl(a.realized))),
      h('span', null, 'Open P/L ', h('b', { class: cls(a.unrealized) }, pl(a.unrealized))),
      ...this.btStats());
    const tab = this.cfg.tab;
    this.tabs.replaceChildren(...(['positions', 'orders'] as const).map((t) => h('button', { class: 'tr-tab' + (tab === t ? ' on' : ''), onclick: () => { this.cfg.tab = t; this.app.save(); this.update(); } }, (t === 'positions' ? 'Positions ' : 'Orders ') + (t === 'positions' ? a.positions.length : a.orders.length))));
    const row = (cells: (string | HTMLElement)[], head = false) => h('div', { class: 'tr-row' + (head ? ' head' : '') }, cells.map((c) => h('span', null, c)));
    const rows: HTMLElement[] = [];
    if (tab === 'positions') {
      rows.push(row(['Symbol', 'Side', 'Qty', 'Avg price', 'P/L', ''], true));
      for (const p of a.positions) rows.push(row([p.symbol, h('b', { class: p.qty > 0 ? 'up' : 'down' }, p.qty > 0 ? 'Long' : 'Short'), String(Math.abs(p.qty)), this.fmt(p.avg, p.tick), h('b', { class: cls(p.pnl) }, pl(p.pnl)),
        h('button', { class: 'btn small', onclick: () => b.flatten(a.name, p.symbol) }, 'Close')]));
      if (!a.positions.length) rows.push(h('div', { class: 'empty' }, 'No open positions.'));
    } else {
      rows.push(row(['Symbol', 'Side', 'Type', 'Qty', 'Price', 'Status', ''], true));
      for (const o of a.orders) rows.push(row([o.symbol, h('b', { class: o.side === 'buy' ? 'up' : 'down' }, o.side === 'buy' ? 'Buy' : 'Sell'), TYPE[o.type] + (o.name && o.name !== 'T4F' && o.name !== 'Entry' ? ' · ' + o.name : ''), o.filled ? `${o.filled}/${o.qty}` : String(o.qty), o.type === 'market' ? 'Market' : this.fmt(priceOf(o), o.tick), o.state,
        h('button', { class: 'btn small', onclick: () => b.cancel(o.id) }, 'Cancel')]));
      if (!a.orders.length) rows.push(h('div', { class: 'empty' }, 'No working orders.'));
    }
    this.body.className = 'tr-body ' + tab;
    this.body.replaceChildren(...rows);
    this.app.renderAll();
    const sig = a.positions.map((p) => p.symbol + p.qty).join() + '|' + a.orders.map((o) => o.id).join();
    if (sig !== this.revealSig) { this.revealSig = sig; this.reveal(); }
  }

  /** Extra numbers for the backtest account: what it lost or made today, the drawdown limit, and why trading is blocked. */
  private btStats(): HTMLElement[] {
    if (this.broker.id !== 'backtest') return [];
    const s = this.bt.status, out: HTMLElement[] = [];
    if (this.bt.cfg.dailyLoss > 0) out.push(h('span', null, 'Day ', h('b', { class: s.dayPnl > 0 ? 'up' : s.dayPnl < 0 ? 'down' : '' }, pl(s.dayPnl)), ` of −${money(this.bt.cfg.dailyLoss).replace('−', '')}`));
    if (s.floor != null) out.push(h('span', null, 'Fails below ', h('b', null, money(s.floor))));
    if (s.failed) out.push(h('span', null, h('b', { class: 'down' }, 'Failed: ' + s.failed.toLowerCase())));
    else if (s.paused) out.push(h('span', null, h('b', { class: 'down' }, 'Daily loss limit reached')));
    return out;
  }

  async submit(side: 'buy' | 'sell', over?: { type: 'limit' | 'stop'; price: number }) {
    const cell = this.app.cell, info = cell?.info, a = this.account, cfg = this.cfg;
    if (this.busy) return;
    if (!info || !a) { toast('The chart has not loaded yet.', 'error'); return; }
    if (this.replaying && (!cell.chart.replayOn || !cell.chart.bars.length)) { toast('This chart is still loading the backtest date. Try again in a moment.', 'error'); return; }
    if (cell.chart.replayOn && !this.replaying) { toast('Bar replay only plays candles back. Use Backtest to trade the past on a paper account.', 'error', 7000); return; }
    if (this.lockedUntil) { toast(`Account ${a.name} is locked out until ${lockTime(this.lockedUntil)}. New orders are refused until then.`, 'error', 7000); return; }
    const last = this.last(), tick = info.tickSize, snap = (v: number) => +(Math.round(v / tick) * tick).toFixed(10);
    const type = over ? over.type : cfg.type, price = type === 'market' ? undefined : snap(over ? over.price : this.price);
    if (type !== 'market' && !(price! > 0)) { toast('Enter an order price.', 'error'); return; }
    if (type === 'stop' && (side === 'buy' ? price! <= last : price! >= last)) { toast(`A ${side} stop has to be ${side === 'buy' ? 'above' : 'below'} the current price.`, 'error'); return; }
    const ref = price ?? last, dir = side === 'buy' ? 1 : -1;
    const req: OrderReq = { account: a.name, symbol: info.symbol, side, type, qty: cfg.qty, price, sl: cfg.sl > 0 ? snap(ref - dir * cfg.sl * tick) : 0, tp: cfg.tp > 0 ? snap(ref + dir * cfg.tp * tick) : 0 };
    const f = (v: number) => this.fmt(v, tick);
    const text = `${side === 'buy' ? 'Buy' : 'Sell'} ${req.qty} ${info.symbol} ${type === 'market' ? 'at market' : `${type} @ ${f(price!)}`}` + (req.sl ? `, stop loss ${f(req.sl)}` : '') + (req.tp ? `, take profit ${f(req.tp)}` : '') + `. Account: ${a.name}.`;
    if (cfg.confirm && !(await confirmBox('Confirm order', text, side === 'buy' ? 'Buy' : 'Sell'))) return;
    this.busy = true;
    try { const err = await this.broker.order(req); if (err) toast(err, 'error', 9000); else { toast('Order sent: ' + text.split('.')[0]); this.sent = true; this.app.renderAll(); } }
    finally { this.busy = false; }
  }

  // ------------------------------------------------------------------ chart integration
  private setSide(s: 'buy' | 'sell') { if (this.sent || this.cfg.side !== s) { this.sent = false; this.cfg.side = s; this.app.save(); this.build(); this.app.renderAll(); this.reveal(); } }
  /** Reference price of the order being prepared: the ticket price, or the last price for a market order. */
  private refPrice() { return this.cfg.type === 'market' ? this.last() : this.price; }
  /** Draggable preview of the order in the ticket: entry (limit/stop), stop loss and take profit. Nothing is sent until Buy/Sell. */
  private draft(out: TradeLine[]) {
    const cfg = this.cfg, info = this.app.cell?.info, ref = this.refPrice();
    if (this.sent || !info || !(ref > 0)) return;
    const tick = info.tickSize, dir = cfg.side === 'sell' ? -1 : 1, word = dir > 0 ? 'BUY' : 'SELL', val = (ticks: number) => pl(ticks * tick * info.pointValue * cfg.qty);
    if (cfg.type !== 'market') out.push({ key: 'd:entry', price: ref, color: DRAFT, text: `${word} ${cfg.qty} ${TYPE[cfg.type]}  not sent`, drag: true, dash: true });
    if (cfg.sl > 0) out.push({ key: 'd:sl', price: ref - dir * cfg.sl * tick, color: DRAFT_SL, text: `SL for ${word}  ${cfg.sl} ticks  ${val(-cfg.sl)}`, drag: true, dash: true });
    if (cfg.tp > 0) out.push({ key: 'd:tp', price: ref + dir * cfg.tp * tick, color: DRAFT_TP, text: `TP for ${word}  ${cfg.tp} ticks  ${val(cfg.tp)}`, drag: true, dash: true });
  }
  private moveDraft(key: string, price: number) {
    const cfg = this.cfg, tick = this.app.cell?.info?.tickSize || 0.01, ref = this.refPrice();
    if (key === 'd:entry') this.price = price;
    else {
      // Distance from the entry in ticks; dragging to the other side of the entry flips the preview between long and short.
      let ticks = Math.round(((ref - price) * (cfg.side === 'sell' ? -1 : 1) * (key === 'd:sl' ? 1 : -1)) / tick);
      if (ticks < 0) { cfg.side = cfg.side === 'sell' ? 'buy' : 'sell'; ticks = -ticks; }
      ticks = Math.max(1, ticks);
      if (key === 'd:sl') cfg.sl = ticks; else cfg.tp = ticks;
    }
    this.app.save(); this.build(); this.reveal();
  }
  /** Sets the stop loss or take profit of the ticket at a chart price. */
  setDraft(kind: 'sl' | 'tp', price: number) {
    const cfg = this.cfg, tick = this.app.cell?.info?.tickSize || 0.01, ref = this.refPrice();
    const ticks = Math.round(Math.abs(ref - price) / tick); if (ticks < 1) return;
    cfg.side = (kind === 'sl') === (price < ref) ? 'buy' : 'sell';
    if (kind === 'sl') cfg.sl = ticks; else cfg.tp = ticks;
    this.app.save(); this.build();
  }

  lines(symbol: string | undefined, active = false): TradeLine[] {
    const a = this.account;
    if (!this.cfg.open || !a || !symbol || !this.broker.ready) return [];
    const out: TradeLine[] = [], pos = a.positions.find((p) => p.symbol === symbol), cs = this.app.cell?.cfg.settings, BUY = cs?.buyColor || '#1f9d6f', SELL = cs?.sellColor || '#d6455a';
    if (pos) out.push({ key: 'p:' + symbol, price: pos.avg, color: pos.qty > 0 ? BUY : SELL, text: `${pos.qty > 0 ? 'LONG' : 'SHORT'} ${Math.abs(pos.qty)}  ${pl(pos.pnl)}`, drag: false });
    for (const o of a.orders) {
      if (o.symbol !== symbol || o.type === 'market' || o.type === 'other') continue;
      const p = priceOf(o);
      let extra = o.name === 'Stop loss' ? '  SL' : o.name === 'Take profit' ? '  TP' : '';
      if (pos && Math.sign(pos.qty) !== (o.side === 'buy' ? 1 : -1)) extra += '  ' + pl((p - pos.avg) * Math.sign(pos.qty) * Math.min(Math.abs(pos.qty), o.qty) * o.pv);
      out.push({ key: 'o:' + o.id, price: p, color: o.side === 'buy' ? BUY : SELL, text: `${o.side === 'buy' ? 'BUY' : 'SELL'} ${o.qty} ${TYPE[o.type]}${extra}`, drag: true, dash: true });
    }
    if (active) this.draft(out);
    return out;
  }
  moveLine(key: string, price: number) { if (key.startsWith('d:')) { this.moveDraft(key, price); return; } if (key.startsWith('o:')) { this.broker.modify(+key.slice(2), price); this.app.renderAll(); } }
  closeLine(key: string) {
    if (key.startsWith('d:')) { const c = this.cfg; if (key === 'd:sl') c.sl = 0; else if (key === 'd:tp') c.tp = 0; else c.type = 'market'; this.app.save(); this.build(); return; }
    const a = this.account; if (!a) return;
    if (key.startsWith('p:')) this.broker.flatten(a.name, key.slice(2)); else this.broker.cancel(+key.slice(2));
  }
  menuItems(price: number, label: string): (MenuItem | null)[] {
    if (!this.cfg.open || !this.broker.ready || !this.account) return [];
    const last = this.last(), q = this.cfg.qty, below = price < last;
    return [
      { label: `${below ? 'Buy' : 'Sell'} ${q} limit @ ${label}`, onClick: () => this.submit(below ? 'buy' : 'sell', { type: 'limit', price }) },
      { label: `${below ? 'Sell' : 'Buy'} ${q} stop @ ${label}`, onClick: () => this.submit(below ? 'sell' : 'buy', { type: 'stop', price }) },
      { label: `Set stop loss at ${label}`, onClick: () => this.setDraft('sl', price) },
      { label: `Set take profit at ${label}`, onClick: () => this.setDraft('tp', price) },
      { sep: true },
    ];
  }
}
