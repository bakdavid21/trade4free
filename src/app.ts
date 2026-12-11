import { Alert, SymbolInfo, Timeframe, parseTf, tfFromKey, tfKey, tfLabel, tfLong, tfMs } from './types';
import { FeedManager, FeedMode, Subscription, BRIDGE_URL, PHONE, PHONE_KEY } from './data/feeds';
import { qrSvg } from './ui/qr';
import { Chart, ChartSettings, CHART_TYPES, DARK, LIGHT, THEMES, FONTS } from './chart/chart';
import { INDICATORS, IndicatorInstance, SOURCES, indicatorDef, indicatorTitle, newIndicator, repairIndicator } from './chart/indicators';
import { smtAuto, smtSymbol } from './chart/ict';
import { dataLevels } from './datalevels';
import type { Bar } from './types';
import { Drawing, TOOL_GROUPS, toolDef, positionQty } from './chart/drawings';
import { TIMEZONES, beat, clamp, clone, debounce, download, fmtClock, fmtDateTime, fmtNum, decimalsFor, resolveZone, store, uid } from './util';
import { h, ic, menu, popup, dialog, form, toast, promptText, confirmBox, colorButton, closePopups, FormField, MenuItem, DialogButton } from './ui/dom';
import { icon } from './ui/icons';
import { TradeUI, TradeCfg, defaultTrade, lockTime } from './trade';
import { Journal } from './journal';
import { SetupScanner } from './scanner';
import { tgBotName, tgCfg, tgFindChat, tgReady, tgSave, tgSend } from './telegram';

interface ChartCfg { symbol: string; tf: string; settings: ChartSettings; indicators: IndicatorInstance[]; paneWeights: Record<string, number> }
interface Workspace {
  layout: string; tree?: TNode; max?: boolean; charts: ChartCfg[]; active: number;
  sync: { symbol: boolean; interval: boolean; crosshair: boolean; time: boolean };
  watchlist: string[]; favTfs: string[]; side: { open: boolean; tab: string; w?: number };
  magnet: boolean; stay: boolean; theme: 'dark' | 'light'; feed: FeedMode; lastTools: Record<string, string>; trade: TradeCfg; ui: { accent: string; compact: boolean; hideLeft: boolean; hideBottom: boolean };
  /** Favourite drawing tools shown on the floating toolbar, and where the floating toolbars sit. */
  favTools: string[]; favBar: { show: boolean; x: number; y: number }; dtbPos?: { x: number; y: number };
}
interface Templates { chart: Record<string, ChartSettings>; ind: Record<string, IndicatorInstance[]>; toolDefaults: Record<string, any>; tool: Record<string, Record<string, any>>; layouts: Record<string, Workspace> }

/** Layout tree: a leaf shows one chart, a split arranges its children in a row ('h') or a column ('v'). */
interface TNode { cell?: number; dir?: 'h' | 'v'; kids?: TNode[]; sizes?: number[] }
type Spec = number | { d: 'h' | 'v'; k: Spec[]; s?: number[] };
const gridSpec = (rows: number, cols: number): Spec => {
  let n = 0; const row = (): Spec => (cols === 1 ? n++ : { d: 'h', k: Array.from({ length: cols }, () => n++) });
  return rows === 1 ? row() : { d: 'v', k: Array.from({ length: rows }, row) };
};
const LAYOUTS: { id: string; name: string; spec: Spec }[] = [
  { id: '1', name: 'Single', spec: 0 },
  { id: '2h', name: '2 side by side', spec: gridSpec(1, 2) },
  { id: '2v', name: '2 stacked', spec: gridSpec(2, 1) },
  { id: '3r', name: '1 + 2 right', spec: { d: 'h', k: [0, { d: 'v', k: [1, 2] }], s: [1.6, 1] } },
  { id: '3t', name: '1 over 2', spec: { d: 'v', k: [0, { d: 'h', k: [1, 2] }], s: [1.5, 1] } },
  { id: '3c', name: '3 columns', spec: gridSpec(1, 3) },
  { id: '3v', name: '3 stacked', spec: gridSpec(3, 1) },
  { id: '4', name: '2 × 2', spec: gridSpec(2, 2) },
  { id: '4r', name: '1 + 3 right', spec: { d: 'h', k: [0, { d: 'v', k: [1, 2, 3] }], s: [2, 1] } },
  { id: '4b', name: '1 over 3', spec: { d: 'v', k: [0, { d: 'h', k: [1, 2, 3] }], s: [1.6, 1] } },
  { id: '6', name: '3 × 2', spec: gridSpec(2, 3) },
  { id: '8', name: '4 × 2', spec: gridSpec(2, 4) },
  { id: '9', name: '3 × 3', spec: gridSpec(3, 3) },
];
const toTree = (sp: Spec): TNode => (typeof sp === 'number' ? { cell: sp } : { dir: sp.d, kids: sp.k.map(toTree), sizes: sp.s ? [...sp.s] : sp.k.map(() => 1) });
const leavesOf = (n: TNode, out: TNode[] = []): TNode[] => { if (n.kids) for (const k of n.kids) leavesOf(k, out); else out.push(n); return out; };
const parentOf = (root: TNode, leaf: TNode): TNode | null => { if (!root.kids) return null; for (const k of root.kids) { if (k === leaf) return root; const r = parentOf(k, leaf); if (r) return r; } return null; };
const miniOf = (sp: Spec, size = 1): HTMLElement => (typeof sp === 'number' ? h('i', { style: { flex: `${size} 1 0px` } }) : h('div', { class: 'lay-split ' + sp.d, style: { flex: `${size} 1 0px` } }, sp.k.map((k, i) => miniOf(k, sp.s ? sp.s[i] : 1))));
const MAX_CHARTS = 16;
/** Oldest bridge add-on version this app works with fully. */
const BRIDGE_NEEDED = 1.3;
/** Bridge version that can serve a phone. */
const BRIDGE_PHONE = 1.5;
/** Bridge version that can copy trades between accounts. */
const BRIDGE_COPY = 1.7;
/** Bridge version that can lock an account out. */
const BRIDGE_LOCK = 1.8;
const PHONE_WAIT = PHONE_KEY ? 'Connecting to your computer… NinjaTrader and trade4free have to be running there, with phone access switched on.' : 'This phone is not paired. In trade4free on your computer press the Phone button and scan the code.';
const ALL_TFS: [string, string[]][] = [
  ['Ticks', ['100T', '500T', '1000T', '2000T']], ['Seconds', ['1S', '5S', '15S', '30S']], ['Minutes', ['1', '2', '3', '5', '10', '15', '30', '45']],
  ['Hours', ['60', '120', '180', '240']], ['Days', ['1D', '1W', '1M']], ['Range / volume', ['10R', '20R', '1000V', '5000V']],
];
const RANGES: [string, number][] = [['1D', 1], ['5D', 5], ['1M', 30], ['3M', 91], ['6M', 182], ['1Y', 365], ['All', 0]];
const defaultUi = () => ({ accent: '#f5b83d', compact: false, hideLeft: false, hideBottom: false });
const strip = (k: string, v: any) => (k[0] === '_' ? undefined : v);
const pure = <T>(o: T): T => JSON.parse(JSON.stringify(o, strip));
const rootOf = (s: string) => s.trim().split(' ')[0].toUpperCase();

function defaultCfg(symbol = 'NQ', tf = '5', theme: 'dark' | 'light' = 'dark'): ChartCfg {
  return { symbol, tf, settings: { ...clone(DARK), ...(theme === 'light' ? LIGHT : {}) }, indicators: [newIndicator('vol')!], paneWeights: {} };
}
function defaultWs(): Workspace {
  return { layout: '1', charts: [defaultCfg()], active: 0, sync: { symbol: false, interval: false, crosshair: true, time: false }, watchlist: ['ES', 'NQ', 'MES', 'MNQ', 'YM', 'RTY', 'CL', 'GC', '6E'], favTfs: ['1', '5', '15', '60', '240', '1D'], side: { open: true, tab: 'watch' }, magnet: false, stay: false, theme: 'dark', feed: 'auto', lastTools: {}, trade: defaultTrade(), ui: defaultUi(), favTools: ['trend', 'hline', 'rect', 'fib', 'long', 'short'], favBar: { show: true, x: 300, y: 40 } };
}

class Cell {
  el: HTMLElement; chart: Chart; sub: Subscription | null = null; info: SymbolInfo | null = null; private loadingMore = false; private gen = 0;
  /** Second symbols loaded for indicators that compare two markets (SMT), keyed by symbol. */
  private aux = new Map<string, { sub: Subscription | null; bars: Bar[] }>();
  constructor(public app: App, public cfg: ChartCfg, public idx: number) {
    this.el = h('div', { class: 'cell' });
    cfg.settings = { ...clone(DARK), ...cfg.settings };
    cfg.indicators = (cfg.indicators || []).filter(repairIndicator);
    const c = (this.chart = new Chart(this.el, cfg.settings));
    c.indicators = cfg.indicators; c.paneWeights = cfg.paneWeights || (cfg.paneWeights = {});
    c.drawings = app.drawingsFor(cfg.symbol); c.magnet = app.ws.magnet; c.stay = app.ws.stay; c.lockDrawings = app.lockAll; c.hideDrawings = app.hideAll;
    c.cb = {
      onActivate: () => app.activate(this.idx),
      onBeforeChange: () => app.pushUndo(this),
      onChange: (what) => { if (what === 'drawings') { app.saveDrawings(); app.renderAll(this); app.refreshSide(); } app.save(); if (what === 'view') app.refreshBottom(); },
      onSelect: (d) => app.onSelect(this, d),
      onNeedMore: () => this.more(),
      onCrosshair: (t) => { for (const o of app.cells) if (o !== this) o.chart.setCrosshairTime(app.ws.sync.crosshair ? t : null); },
      onRange: (a, b) => { if (app.ws.sync.time) for (const o of app.cells) if (o !== this) o.chart.setRange(a, b, true); },
      onContext: (ev, at) => app.contextMenu(this, ev, at),
      onIndicator: (inst, act) => { if (act === 'settings') app.indicatorSettings(this, inst); else if (act === 'remove') app.removeIndicator(this, inst); else { app.pushUndo(this); inst.visible = !inst.visible; c.invalidate(inst); app.save(); app.refreshSide(); } },
      onToolDone: () => app.setTool('cursor', true),
      onReplayPick: (i) => { if (app.btOn) return; c.replayStart(i); app.refreshReplay(); },
      onEditText: (d) => app.editText(this, d),
      onDrawingSettings: (d) => app.drawingSettings(this, d),
      onSymbolClick: () => { app.activate(this.idx); app.symbolSearch(); },
      getAlerts: () => app.alerts,
      getToolDefaults: (t) => app.tpl.toolDefaults[t],
      isDemo: () => app.feeds.isDemo,
      getTradeMarks: () => app.journal.marks(this.info?.symbol),
      getTradeLines: () => (c.replayOn && !app.btOn ? [] : app.trade.lines(this.info?.symbol, this === app.cell)),
      onTradeLineMove: (k, price) => app.trade.moveLine(k, price),
      onTradeLineClose: (k) => app.trade.closeLine(k),
      getAuxBars: (sym) => this.auxBars(sym),
    };
  }
  /** Candles of a comparison symbol on this chart's timeframe; starts loading them on first use. */
  private auxBars(sym: string): Bar[] | null {
    const have = this.aux.get(sym);
    if (have) return have.bars.length ? have.bars : null;
    const main = this.info?.symbol || this.cfg.symbol, wanted = new Set(this.cfg.indicators.map((i) => (i.type === 'ict' ? smtSymbol(i.inputs, main) : '')));
    for (const [k, o] of this.aux) if (!wanted.has(k)) { o.sub?.unsubscribe(); this.aux.delete(k); }
    const gen = this.gen, c = this.chart, o: { sub: Subscription | null; bars: Bar[] } = { sub: null, bars: [] };
    this.aux.set(sym, o);
    const changed = () => setTimeout(() => { if (gen === this.gen && this.aux.get(sym) === o) c.auxChanged(); }, 0);
    o.sub = this.app.feeds.active.subscribe(sym, this.tf, {
      onHistory: (bars) => { if (gen !== this.gen) return; o.bars = bars.slice(); changed(); },
      onBar: (b) => { if (gen !== this.gen) return; const n = o.bars.length; if (n && o.bars[n - 1].t === b.t) o.bars[n - 1] = b; else if (!n || b.t > o.bars[n - 1].t) { o.bars.push(b); changed(); } else { let k = n - 1; while (k >= 0 && k > n - 3000 && o.bars[k].t > b.t) k--; if (k >= 0 && o.bars[k].t === b.t) o.bars[k] = b; else if (k > n - 3000) { o.bars.splice(k + 1, 0, b); changed(); } } },
      onError: () => {},
    });
    return null;
  }
  private dropAux() { for (const o of this.aux.values()) o.sub?.unsubscribe(); this.aux.clear(); }
  get tf(): Timeframe { return tfFromKey(this.cfg.tf); }
  get key(): string { return rootOf(this.info?.symbol || this.cfg.symbol); }
  load() {
    this.sub?.unsubscribe(); this.sub = null; this.info = null; this.dropAux();
    const gen = ++this.gen, tf = this.tf, c = this.chart, feed = this.app.feeds.active;
    c.drawings = this.app.drawingsFor(this.cfg.symbol);
    c.tf = tf; c.info = { ...c.info, symbol: this.cfg.symbol, description: '', exchange: '' };
    if (this.app.feeds.mode === 'ninja' && !this.app.feeds.ninja.connected) { c.clear(PHONE ? PHONE_WAIT : 'Waiting for NinjaTrader bridge…'); }
    else c.clear(`Loading ${this.cfg.symbol} ${tfLabel(tf)}…`);
    this.sub = feed.subscribe(this.cfg.symbol, tf, {
      // History arrives again after a reconnect: refresh the candles, keep the view where it was.
      onHistory: (bars, info) => { if (gen !== this.gen) return; const again = this.info?.symbol === info.symbol; this.info = info; c.drawings = this.app.drawingsFor(info.symbol); c.setData(bars, info, tf, again); if (!bars.length) c.note(this.app.noData(info)); this.app.onInfo(this); this.app.btAttach(this); },
      onBar: (b, isNew) => { if (gen !== this.gen) return; c.updateBar(b, isNew); if (this.info) this.app.checkAlerts(this.info.symbol, b.c); },
      onError: (msg) => { if (gen === this.gen) c.clear(msg); },
    });
  }
  private async more() {
    if (this.loadingMore || !this.sub) return;
    this.loadingMore = true; const gen = this.gen;
    try {
      const c = this.chart;
      if (c.windowed) {
        // Replay of a past stretch: older candles come from before that stretch, not from before the live chart.
        const first = c.all.length ? c.all[0].t : 0, n = c.all.length;
        const b = first && this.sub.range ? await this.sub.range(first - this.span(1500) * this.backTry, first - 1) : null;
        if (gen === this.gen && b && c.windowed) { c.prepend(b); this.backTry = c.all.length > n ? 1 : Math.min(8, this.backTry * 2); this.app.btShow(this); }
      } else { const bars = await this.sub.loadMore(); if (gen === this.gen) this.chart.prepend(bars); }
    } finally { this.loadingMore = false; }
  }
  private backTry = 1; extending = false;
  /** Backtest: the candles of this chart have run out (the clock reached today). */
  ended = false;
  /** The time span that holds about `n` candles of this chart (whole days, as NinjaTrader delivers history by the day). */
  span(n: number): number { return Math.max(1, Math.ceil((n * (this.chart.step || 60000)) / 82800000)) * 86400000; }
  /** Replay of a past stretch: fetches the candles that follow it. False when there are none (the replay has reached today). */
  async extend(): Promise<boolean> {
    const c = this.chart, sub = this.sub;
    if (this.extending || !c.windowed || !sub || !sub.range || !c.all.length) return false;
    this.extending = true;
    try {
      // A weekend or holiday can leave the first span empty, so look further ahead once.
      for (const k of [1, 5]) {
        const last = c.all[c.all.length - 1].t, n = c.all.length;
        const b = await sub.range(last + 1, last + this.span(1500) * k);
        if (this.sub !== sub || !c.windowed || !b) return false;
        c.appendWindow(b);
        if (c.all.length > n) return true;
        if (last + this.span(1500) * k > Date.now()) return false;
      }
      return false;
    } finally { this.extending = false; }
  }
  /** Scrolls to a time span, loading older history first when needed. */
  async goto(t0: number, t1: number) {
    const c = this.chart, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let k = 0; k < 150 && !c.all.length; k++) await wait(100);
    for (let k = 0; k < 20 && c.all.length && c.all[0].t > t0 && this.sub; k++) { const b = await this.sub.loadMore(); if (!b.length) break; c.prepend(b); }
    if (!c.all.length) return;
    if (c.all[0].t > t0) toast('That trade is older than the history NinjaTrader can load on this timeframe. Try a higher timeframe.', 'error', 7000);
    const pad = Math.max((t1 - t0) * 1.5, c.step * 40);
    c.setRange(t0 - pad, t1 + pad);
  }
  destroy() { this.gen++; this.dropAux(); this.sub?.unsubscribe(); this.chart.destroy(); this.el.remove(); }
}

export class App {
  ws: Workspace; tpl: Templates; alerts: Alert[]; dstore: Record<string, Drawing[]>;
  private warnedBridge = false;
  feeds: FeedManager; cells: Cell[] = []; trade!: TradeUI; journal!: Journal;
  tool = 'cursor'; lockAll = false; hideAll = false;
  private undo: any[] = []; private redo: any[] = [];
  private top = h('div', { class: 'top' }); private left = h('div', { class: 'left' }); private grid = h('div', { class: 'grid' });
  private side = h('div', { class: 'side' }); private bottom = h('div', { class: 'bottom' }); private replayBar = h('div', { class: 'replay hidden' });
  scanner!: SetupScanner;
  private dtb: HTMLElement | null = null; private favEl = h('div', { class: 'favbar hidden' }); private centerEl!: HTMLElement; private clockEl = h('span', { class: 'clock' });
  private quotes = new Map<string, { last: number; prev: number; tick: number; un: () => void }>();
  private replayTimer: any = null; private replaySpeed = 2; private replayInfo = h('span', { class: 'muted' });
  /** A backtest is running: the replay trades the backtest account. A plain bar replay only plays candles back. */
  btOn = false;
  /** The backtest clock: every chart in the layout shows what had happened by this moment. */
  btT = 0;
  /** Each chart's place in the backtest: how many of its loaded candles are shown, and whether the newest is an unfinished one. */
  private btView = new Map<Cell, { state: 'loading' | 'ready' | 'failed'; count: number; partial: boolean }>();
  /** One-minute candles per symbol: they fill the account's orders and build unfinished candles of higher timeframes. */
  private btFine = new Map<string, { sub: Subscription | null; bars: Bar[]; from: number; to: number; loading: boolean; failed: boolean }>();
  private btInfo = new Map<string, SymbolInfo>();
  /** Up to which moment the account has seen each symbol's candles. */
  private btFed = new Map<string, number>(); private clip: Drawing | null = null;
  /** Narrow or touch screen: one chart, panels as sheets, bigger buttons. */
  private mq = matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 960px)');
  get small() { return this.mq.matches; }
  /** A phone that has never been used starts with a copy of the computer's charts. */
  private fresh = PHONE && store.get<any>('ws', null) === null;
  private wantLayout: '' | 'auto' | 'asked' = ''; private frozen = false; private phoneDraw: (() => void) | null = null;
  private copyDraw: (() => void) | null = null; private copyN: number | null = null; private copyWasOn = false;
  /** Leaves this computer's charts with the bridge, for a phone to copy. */
  private shareLayout = debounce(() => { if (!PHONE && this.feeds.ninja.remote?.on) this.feeds.ninja.putLayout(JSON.stringify({ v: 1, ws: pure(this.ws), drawings: pure(this.dstore), tpl: pure(this.tpl) })); }, 2500);
  save = debounce(() => { if (this.frozen) return; store.set('ws', pure(this.ws)); this.shareLayout(); }, 300);
  saveDrawings = debounce(() => { if (this.frozen) return; store.set('drawings', pure(this.dstore)); this.shareLayout(); }, 300);
  saveTpl = () => store.set('tpl', pure(this.tpl));
  saveAlerts = () => store.set('alerts', this.alerts);

  constructor(root: HTMLElement) {
    this.ws = { ...defaultWs(), ...store.get<Partial<Workspace>>('ws', {}) } as Workspace;
    if (!this.ws.charts?.length) this.ws.charts = [defaultCfg()];
    this.tpl = { chart: {}, ind: {}, toolDefaults: {}, tool: {}, layouts: {}, ...store.get<Partial<Templates>>('tpl', {}) } as Templates;
    this.alerts = store.get<Alert[]>('alerts', []);
    this.dstore = store.get<Record<string, Drawing[]>>('drawings', {});
    this.ws.trade = { ...defaultTrade(), ...(this.ws.trade || {}) };
    this.ws.ui = { ...defaultUi(), ...(this.ws.ui || {}) };
    if (!Array.isArray(this.ws.favTools)) this.ws.favTools = defaultWs().favTools;
    this.ws.favBar = { ...defaultWs().favBar, ...(this.ws.favBar || {}) };
    this.feeds = new FeedManager(PHONE ? 'ninja' : this.ws.feed);
    document.body.classList.toggle('phone', this.small);
    if (this.small) this.ws.side.open = false;
    this.mq.addEventListener('change', () => { document.body.classList.toggle('phone', this.small); document.body.classList.remove('draw'); this.refreshTop(); this.refreshSide(); });
    const nj = this.feeds.ninja;
    nj.onRemote = () => { this.refreshTop(); this.phoneDraw?.(); this.shareLayout(); };
    nj.onLayout = (json) => this.importLayout(json);
    nj.onCopy = () => this.onCopy();
    nj.onLocks = () => this.lockDraw?.();
    dataLevels.feed = () => this.feeds.active;
    dataLevels.onChange = () => { for (const c of this.cells) c.chart.auxChanged(); };
    this.trade = new TradeUI(this);
    this.journal = new Journal(this);
    setTimeout(() => this.journal.sync(), 4000);
    this.feeds.onChange = () => {
      this.refreshTop();
      if (this.fresh && nj.connected && nj.version) { this.fresh = false; this.wantLayout = 'auto'; nj.askLayout(); }
      const v = this.feeds.ninja.version;
      if (v && parseFloat(v) < BRIDGE_NEEDED && !this.warnedBridge) { this.warnedBridge = true; toast(`The NinjaTrader bridge is out of date (v${v}). Run Install.cmd again, then press F5 in NinjaTrader's NinjaScript Editor.`, 'error', 15000); }
    };
    this.feeds.onSwitch = () => { for (const c of this.cells) c.load(); this.resubQuotes(); this.trade.build(); setTimeout(() => this.journal.sync(), 1500); toast(this.feeds.isDemo ? 'Using simulated demo data' : 'NinjaTrader connected: live data', this.feeds.isDemo ? 'info' : 'alert'); };
    document.body.classList.toggle('light', this.ws.theme === 'light');
    root.append(h('div', { class: 'app' }, this.top, h('div', { class: 'mid' }, this.left, (this.centerEl = h('div', { class: 'center' }, this.grid, this.replayBar, this.trade.el, this.favEl)), this.side), this.bottom));
    this.buildCells(); this.refreshTop(); this.refreshLeft(); this.refreshSide(); this.refreshBottom(); this.resubQuotes(); this.trade.build(); this.applyUi();
    document.addEventListener('keydown', (e) => this.onKey(e));
    beat(() => this.tick(), 1000);
    // Ask the browser not to freeze this tab in the background while it is watching the market.
    try { (navigator as any).locks?.request('trade4free-live', () => new Promise(() => {})); } catch { /* unsupported */ }
    // Sound and desktop notifications need one click on the page before the browser allows them.
    document.addEventListener('pointerdown', () => {
      primeAudio();
      if (this.scanner.watching.length && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    });
    this.scanner = new SetupScanner(this, (a, symbol, tf, tick) => {
      const p = (v: number) => fmtNum(v, decimalsFor(tick)), side = a.short ? 'SHORT' : 'LONG', where = `${symbol} ${tfLabel(tf)}`, demo = this.feeds.isDemo ? ' (demo data)' : '';
      const msg = a.stage === 'forming'
        ? `A+ ${side} may trigger on ${where}${demo}: ${a.score}/8 after the ${a.label} sweep, if this candle closes near ${p(a.entry)}. Stop ${p(a.stop)}.`
        : `A+ ${side} entry on ${where}${demo}: ${a.score}/8 after the ${a.label} sweep. Entry ${p(a.entry)}, stop ${p(a.stop)}, target ${p(a.target)}.`;
      toast('\u2605 ' + msg + ' Click to open that timeframe.', 'alert', 20000, () => { const c = this.cells.find((x) => rootOf(x.cfg.symbol) === rootOf(symbol)) || this.cell; this.activate(c.idx); this.setTf(tf, c); });
      beep(); if (a.stage === 'confirmed') setTimeout(beep, 450);
      if ('Notification' in window && Notification.permission === 'granted') try { new Notification('trade4free: A+ ' + side + ' ' + where, { body: msg }); } catch { /* unsupported */ }
      this.phone((a.stage === 'forming' ? '\u23f3 ' : '\u2705 ') + msg);
    });
    window.addEventListener('beforeunload', () => { if (this.frozen) return; store.set('ws', pure(this.ws)); store.set('drawings', pure(this.dstore)); });
  }

  // ------------------------------------------------------------------ basics
  get cell(): Cell { return this.cells[Math.min(this.ws.active, this.cells.length - 1)]; }
  get chart(): Chart { return this.cell.chart; }
  drawingsFor(symbol: string): Drawing[] { const k = rootOf(symbol); return this.dstore[k] || (this.dstore[k] = []); }
  renderAll(except?: Cell) { for (const c of this.cells) if (c !== except) c.chart.render(); }

  private buildCells() {
    for (const c of this.cells) c.destroy();
    const ws = this.ws;
    if (!ws.tree || !leavesOf(ws.tree).length) ws.tree = toTree((LAYOUTS.find((l) => l.id === ws.layout) || LAYOUTS[0]).spec);
    // Give every leaf a chart config, in reading order; configs of charts that are not shown are kept at the end.
    const lv = leavesOf(ws.tree), old = ws.charts, used = new Set<number>();
    const src = old[Math.min(ws.active, old.length - 1)];
    const fresh = () => pure({ ...src, indicators: src.indicators.map((i) => ({ ...i, id: uid() })), paneWeights: {} });
    const charts = lv.map((l) => { const k = l.cell ?? -1; if (old[k] && !used.has(k)) { used.add(k); return old[k]; } return fresh(); });
    ws.charts = [...charts, ...old.filter((_, k) => !used.has(k))].slice(0, Math.max(charts.length, MAX_CHARTS));
    lv.forEach((l, i) => (l.cell = i));
    ws.active = Math.min(ws.active, lv.length - 1);
    this.cells = lv.map((_, i) => { const c = new Cell(this, ws.charts[i], i); c.chart.setTool(this.tool); return c; });
    const root = this.renderNode(ws.tree); root.style.flex = '1 1 0px';
    this.grid.replaceChildren(root);
    for (const c of this.cells) c.load();
    this.grid.classList.toggle('multi', lv.length > 1);
    if (lv.length < 2) ws.max = false;
    this.grid.classList.toggle('max', !!ws.max);
    this.markActive();
  }
  private renderNode(n: TNode): HTMLElement {
    if (!n.kids) return this.cells[n.cell!].el;
    const el = h('div', { class: 'split ' + n.dir });
    const kids = n.kids.map((k) => this.renderNode(k));
    kids.forEach((c, i) => {
      c.style.flex = `${n.sizes![i]} 1 0px`;
      if (i) el.append(h('div', { class: 'splitter', title: 'Drag to resize', onpointerdown: (e: PointerEvent) => this.dragSplit(e, n, i - 1, kids), ondblclick: () => { n.sizes = n.kids!.map(() => 1); kids.forEach((k) => (k.style.flex = '1 1 0px')); this.save(); } }));
      el.append(c);
    });
    return el;
  }
  private dragSplit(e: PointerEvent, n: TNode, i: number, kids: HTMLElement[]) {
    e.preventDefault();
    const horiz = n.dir === 'h', a = kids[i], b = kids[i + 1], ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(), sz = n.sizes!;
    const pa = horiz ? ra.width : ra.height, pb = horiz ? rb.width : rb.height, tot = sz[i] + sz[i + 1], start = horiz ? e.clientX : e.clientY, min = Math.min(90, (pa + pb) / 2);
    const mv = (ev: PointerEvent) => { const na = clamp(pa + (horiz ? ev.clientX : ev.clientY) - start, min, pa + pb - min); sz[i] = (tot * na) / (pa + pb); sz[i + 1] = tot - sz[i]; a.style.flex = `${sz[i]} 1 0px`; b.style.flex = `${sz[i + 1]} 1 0px`; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('resizing'); this.save(); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); document.body.classList.add('resizing');
  }
  /** Splits the active chart in two; the new chart starts as a copy of it. */
  splitActive(dir: 'h' | 'v') {
    const ws = this.ws, tree = ws.tree!, lv = leavesOf(tree);
    if (lv.length >= MAX_CHARTS) { toast(`A layout can hold up to ${MAX_CHARTS} charts.`, 'error'); return; }
    const a = ws.active, leaf = lv[a], par = parentOf(tree, leaf), src = ws.charts[a];
    ws.charts.splice(a + 1, 0, pure({ ...src, indicators: src.indicators.map((i) => ({ ...i, id: uid() })), paneWeights: {} }));
    for (const l of lv) if (l.cell! > a) l.cell!++;
    const fresh: TNode = { cell: a + 1 };
    if (par && par.dir === dir) { const k = par.kids!.indexOf(leaf), half = par.sizes![k] / 2; par.sizes![k] = half; par.kids!.splice(k + 1, 0, fresh); par.sizes!.splice(k + 1, 0, half); }
    else { delete leaf.cell; leaf.dir = dir; leaf.kids = [{ cell: a }, fresh]; leaf.sizes = [1, 1]; }
    ws.layout = 'custom'; ws.max = false; ws.active = a + 1;
    this.relayout();
  }
  closeActive() {
    const ws = this.ws, tree = ws.tree!, lv = leavesOf(tree);
    if (lv.length < 2) { toast('This is the only chart.'); return; }
    const a = ws.active, leaf = lv[a], par = parentOf(tree, leaf)!, k = par.kids!.indexOf(leaf);
    ws.charts.splice(a, 1);
    for (const l of lv) if (l.cell! > a) l.cell!--;
    par.kids!.splice(k, 1); par.sizes!.splice(k, 1);
    if (par.kids!.length === 1) { const only = par.kids![0]; delete par.dir; delete par.kids; delete par.sizes; Object.assign(par, only); }
    ws.layout = 'custom'; ws.max = false; ws.active = Math.max(0, a - 1);
    this.relayout();
  }
  toggleMax() { if (this.cells.length < 2) return; this.ws.max = !this.ws.max; this.grid.classList.toggle('max', this.ws.max); this.save(); }
  private relayout() { if (this.btOn) { clearInterval(this.replayTimer); this.replayTimer = null; } else this.stopReplay(); this.buildCells(); for (const k of [...this.btView.keys()]) if (!this.cells.includes(k)) this.btView.delete(k); this.refreshTop(); this.refreshSide(); this.refreshBottom(); this.trade.update(); this.save(); }
  private markActive() { this.cells.forEach((c, i) => c.el.classList.toggle('active', i === this.ws.active)); }
  activate(i: number) {
    if (i === this.ws.active) return;
    this.cells[this.ws.active]?.chart.select(null);
    this.ws.active = i; this.markActive(); this.refreshTop(); this.refreshSide(); this.refreshBottom(); this.refreshReplay(); this.trade.update(); this.save();
  }
  async showTrade(symbol: string, t0: number, t1: number) {
    const cell = this.cell;
    if (cell.chart.replayOn) this.toggleReplay();
    if ((cell.info?.symbol || '').toUpperCase() !== symbol.toUpperCase()) this.setSymbol(symbol, cell);
    await cell.goto(t0, t1);
  }
  onInfo(c: Cell) { if (c === this.cell) { this.refreshTop(); this.refreshSide(); this.trade.update(); } document.title = `${this.cell.info?.symbol || this.cell.cfg.symbol} · trade4free`; }

  setSymbol(sym: string, cell = this.cell) {
    sym = sym.trim().toUpperCase(); if (!sym) return;
    const targets = this.ws.sync.symbol ? this.cells : [cell];
    for (const c of targets) { c.cfg.symbol = sym; c.chart.replayOn = false; this.btView.delete(c); c.load(); }
    if (this.small) this.ws.side.open = false;
    this.refreshTop(); this.refreshSide(); this.refreshReplay(); this.save();
  }
  setTf(tf: Timeframe, cell = this.cell) {
    if (this.btOn && !this.btCan(tf)) { toast('During a backtest the charts can use second, minute and hour timeframes.', 'error', 7000); return; }
    const targets = this.ws.sync.interval ? this.cells : [cell];
    for (const c of targets) { c.cfg.tf = tfKey(tf); this.btView.delete(c); c.load(); }
    this.refreshTop(); this.refreshReplay(); this.save();
  }
  setLayout(id: string, spec?: Spec) { this.ws.layout = id; this.ws.tree = toTree(spec ?? (LAYOUTS.find((l) => l.id === id) || LAYOUTS[0]).spec); this.ws.max = false; this.relayout(); }
  applySettings(patch: Partial<ChartSettings>, all = false) {
    for (const c of all ? this.cells : [this.cell]) { Object.assign(c.cfg.settings, patch); c.chart.render(); }
    this.save(); this.refreshTop(); this.refreshBottom();
  }
  setTheme(t: 'dark' | 'light') {
    this.ws.theme = t; document.body.classList.toggle('light', t === 'light');
    const base: any = t === 'light' ? { ...DARK, ...LIGHT } : DARK, keys = Object.keys(LIGHT) as (keyof ChartSettings)[];
    const patch: any = {}; for (const k of keys) patch[k] = base[k];
    this.applySettings(patch, true);
  }

  // ------------------------------------------------------------------ undo
  private snap(c: Cell) { return { idx: c.idx, key: c.key, d: JSON.stringify(c.chart.drawings, strip), i: JSON.stringify(c.cfg.indicators, strip) }; }
  pushUndo(c: Cell = this.cell) { this.undo.push(this.snap(c)); if (this.undo.length > 150) this.undo.shift(); this.redo = []; this.refreshTop(); }
  private restore(s: any) {
    const c = this.cells[s.idx]; if (!c) return;
    const arr = this.drawingsFor(s.key); arr.length = 0; arr.push(...JSON.parse(s.d));
    c.cfg.indicators.length = 0; c.cfg.indicators.push(...JSON.parse(s.i));
    c.chart.selected = null; this.onSelect(c, null); c.chart.invalidate(); this.renderAll(); this.save(); this.saveDrawings(); this.refreshSide();
  }
  doUndo() { const s = this.undo.pop(); if (!s) return; const c = this.cells[s.idx]; if (c) this.redo.push(this.snap(c)); this.restore(s); this.refreshTop(); }
  doRedo() { const s = this.redo.pop(); if (!s) return; const c = this.cells[s.idx]; if (c) this.undo.push(this.snap(c)); this.restore(s); this.refreshTop(); }

  // ------------------------------------------------------------------ top bar
  refreshTop() {
    const c = this.cell; if (!c) return;
    const s = c.cfg.settings, tfk = c.cfg.tf, f = this.feeds;
    const btn = (iconName: string, title: string, onClick: (e: MouseEvent) => void, label = '', cls = '') => h('button', { class: 'tbtn ' + cls, title, onclick: onClick }, ic(iconName), label ? h('span', null, label) : null);
    const tfs = this.ws.favTfs.includes(tfk) ? this.ws.favTfs : [...this.ws.favTfs, tfk];
    const state = f.mode === 'demo' ? 'demo' : f.ninja.connected ? (f.ninja.online || !f.ninja.conns ? 'live' : 'wait') : f.mode === 'ninja' || f.ninja.holding ? 'wait' : 'demo';
    const typeBtn: HTMLElement = btn('candles', 'Chart type', () => menu(typeBtn, CHART_TYPES.map(([id, name]) => ({ label: name, checked: s.chartType === id, onClick: () => this.applySettings({ chartType: id }) }))), CHART_TYPES.find((t) => t[0] === s.chartType)![1], 'opt');
    const tfMore: HTMLElement = h('button', { class: 'tbtn narrow', title: 'All timeframes', onclick: () => this.tfMenu(tfMore) }, ic('caret', 14));
    const tplBtn: HTMLElement = btn('template', 'Templates', () => this.templatesMenu(tplBtn), 'Templates', 'opt');
    const layBtn: HTMLElement = btn('layout', 'Layout and sync', () => this.layoutMenu(layBtn));
    const camBtn: HTMLElement = btn('camera', 'Screenshot', () => menu(camBtn, [{ label: 'Download image', icon: 'download', hint: 'Alt+S', onClick: () => this.screenshot(false) }, { label: 'Copy image', icon: 'copy', onClick: () => this.screenshot(true) }, { label: 'Export chart data (CSV)', icon: 'list', onClick: () => this.exportCsv() }]));
    if (this.small) { this.phoneTop(c, state); return; }
    const feedBtn: HTMLElement = h('button', { class: 'feed ' + state, title: 'Data source', onclick: () => this.feedMenu(feedBtn) }, h('i'), state === 'live' ? 'NinjaTrader' : state === 'wait' ? (f.ninja.connected ? 'NinjaTrader: not logged in' : f.ninja.holding ? 'Reconnecting to NinjaTrader…' : 'Waiting for NinjaTrader') : 'Demo data');
    this.top.replaceChildren(
      h('div', { class: 'logo', title: 'trade4free' }, h('span', { class: 'logo-mark', html: '<svg viewBox="0 0 32 32" width="22" height="22"><path d="M9 22V12M16 25V8M23 19v-9" stroke="currentColor" stroke-width="3.400" stroke-linecap="round" fill="none"/></svg>' }), h('b', null, 'trade', h('em', null, '4'), 'free')),
      h('button', { class: 'tbtn sym', title: 'Change symbol (just start typing)', onclick: () => this.symbolSearch() }, ic('search', 16), h('span', null, c.info?.symbol || c.cfg.symbol)),
      h('div', { class: 'sep' }),
      h('div', { class: 'tfs' }, tfs.map((k) => h('button', { class: 'tbtn tf' + (k === tfk ? ' on' : ''), title: tfLong(tfFromKey(k)), onclick: () => this.setTf(tfFromKey(k)) }, tfLabel(tfFromKey(k)))), tfMore),
      h('div', { class: 'sep' }), typeBtn,
      btn('fx', 'Indicators ( / )', () => this.indicatorsDialog(), 'Indicators', 'opt2'), tplBtn,
      btn('bell', 'Add alert (Alt+A)', () => this.alertDialog(), 'Alert', 'opt'),
      btn('replay', 'Bar replay: play the chart back candle by candle from a bar you click', () => this.toggleReplay(), 'Replay', 'opt' + (!this.btOn && (c.chart.replayOn || c.chart.replayPicking) ? ' on' : '')),
      btn('backtest', 'Backtest: trade a past day on a paper account with your own balance, commissions and rules', () => this.backtestDialog(), 'Backtest', 'opt' + (this.btOn ? ' on' : '')),
      btn('trade', 'Trading panel: order entry, positions and orders', () => this.trade.toggle(), 'Trade', this.ws.trade.open ? 'on' : ''),
      btn('copytrade', f.ninja.copy?.on ? 'Copy trading is ON: your trades on the leader account are repeated on the followers. Click to stop or change.' : "Copy trading: repeat one account's trades on your other accounts", () => this.copyDialog(), f.ninja.copy?.on ? 'Copying' : 'Copy', f.ninja.copy?.on ? 'on copy-on' : ''),
      btn('journal', 'Trade journal: every trade recorded, with statistics and notes', () => this.journal.toggle(), 'Journal', 'opt2'),
      h('div', { class: 'sep' }),
      btn('undo', 'Undo (Ctrl+Z)', () => this.doUndo(), '', this.undo.length ? '' : 'dim'), btn('redo', 'Redo (Ctrl+Y)', () => this.doRedo(), '', this.redo.length ? '' : 'dim'),
      h('div', { class: 'grow' }),
      feedBtn, PHONE ? null : btn('phone', 'Use trade4free on your phone', () => this.phoneDialog(), '', f.ninja.remote?.on ? 'on' : ''), layBtn,
      btn('gear', 'Chart settings', () => this.chartSettings()), camBtn,
      btn(this.ws.theme === 'dark' ? 'moon' : 'sun', 'Light / dark theme', () => this.setTheme(this.ws.theme === 'dark' ? 'light' : 'dark')),
      btn('fullscreen', 'Fullscreen', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())),
    );
  }
  /** Top bar for a phone: symbol, timeframes and a few icons; everything else is in the menu. */
  private phoneTop(c: Cell, state: string) {
    const s = c.cfg.settings, tfk = c.cfg.tf, f = this.feeds;
    const b = (iconName: string, title: string, onClick: () => void, on = false) => h('button', { class: 'tbtn ico' + (on ? ' on' : ''), title, onclick: onClick }, ic(iconName, 20));
    const tfs = this.ws.favTfs.includes(tfk) ? this.ws.favTfs : [...this.ws.favTfs, tfk];
    // One button that shows the current timeframe and opens the whole list: a row of buttons does not fit on a phone.
    const tfBtn: HTMLElement = h('button', { class: 'tbtn tf tf-one', title: 'Timeframe', onclick: () => menu(tfBtn, [
      ...tfs.map((k): MenuItem => ({ label: tfLong(tfFromKey(k)), checked: k === tfk, onClick: () => this.setTf(tfFromKey(k)) })),
      { sep: true }, { label: 'All timeframes…', onClick: () => this.tfMenu(tfBtn) },
    ]) }, h('span', null, tfLabel(tfFromKey(tfk))), ic('caret', 14));
    const sheet = (tab: string) => { const sd = this.ws.side; if (sd.open && sd.tab === tab) sd.open = false; else { sd.open = true; sd.tab = tab; } this.refreshSide(); this.refreshTop(); };
    const drawOn = document.body.classList.contains('draw');
    const status = state === 'live' ? 'Live data from your NinjaTrader' : state === 'demo' ? 'Simulated demo data' : PHONE ? PHONE_WAIT : f.ninja.connected ? 'NinjaTrader is not logged in to a data feed' : 'Waiting for NinjaTrader';
    const more: HTMLElement = b('more', 'More', () => menu(more, [
      { title: status },
      PHONE && { label: 'Copy charts from computer', icon: 'copy', onClick: () => this.copyFromComputer() },
      { label: 'Add alert', icon: 'bell', onClick: () => this.alertDialog() },
      { label: 'Alerts', icon: 'bell', onClick: () => sheet('alerts') },
      { label: 'Objects', icon: 'layers', onClick: () => sheet('objects') },
      { label: 'Templates', icon: 'template', onClick: () => this.templatesMenu(more) },
      { label: 'Bar replay', icon: 'replay', checked: !this.btOn && (c.chart.replayOn || c.chart.replayPicking), onClick: () => this.toggleReplay() },
      { label: 'Backtest', icon: 'backtest', checked: this.btOn, onClick: () => this.backtestDialog() },
      { label: 'Journal', icon: 'journal', onClick: () => this.journal.toggle() },
      { label: 'Copy trading', icon: 'copytrade', checked: !!f.ninja.copy?.on, onClick: () => this.copyDialog() },
      { label: 'Chart settings', icon: 'gear', onClick: () => this.chartSettings() },
      { label: this.ws.theme === 'dark' ? 'Light theme' : 'Dark theme', icon: this.ws.theme === 'dark' ? 'sun' : 'moon', onClick: () => this.setTheme(this.ws.theme === 'dark' ? 'light' : 'dark') },
      { label: 'Fullscreen', icon: 'fullscreen', onClick: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()) },
      { sep: true }, { title: 'Chart type' },
      ...CHART_TYPES.map(([id, name]): MenuItem => ({ label: name, checked: s.chartType === id, onClick: () => this.applySettings({ chartType: id }) })),
    ]));
    this.top.replaceChildren(
      h('button', { class: 'tbtn sym', title: 'Change symbol', onclick: () => this.symbolSearch() }, h('i', { class: 'dot ' + state }), h('span', null, rootOf(c.info?.symbol || c.cfg.symbol))),
      tfBtn,
      h('div', { class: 'grow' }),
      b('fx', 'Indicators', () => this.indicatorsDialog()),
      b('pencil', 'Drawing tools', () => { document.body.classList.toggle('draw'); if (!document.body.classList.contains('draw')) this.setTool('cursor'); this.refreshTop(); for (const x of this.cells) x.chart.resize(); }, drawOn),
      b('list', 'Watchlist', () => sheet('watch'), this.ws.side.open && this.ws.side.tab === 'watch'),
      b('trade', 'Trading panel', () => this.trade.toggle(), this.ws.trade.open),
      more,
    );
  }

  // ------------------------------------------------------------------ copy trading
  /** News from the copier in NinjaTrader: redraw, and make sure a stop never goes unnoticed. */
  private onCopy() {
    const c = this.feeds.ninja.copy;
    if (!c) { this.copyN = null; this.refreshTop(); this.copyDraw?.(); this.trade.update(); return; }
    if (this.copyN === null) {
      // First word after (re)connecting. If it was running before, NinjaTrader or its add-on restarted and it is off now.
      if (this.copyWasOn && !c.on) { const m = 'Copy trading is OFF: NinjaTrader or its add-on restarted. Positions and orders were left as they are, check every account.'; toast(m, 'error', 20000); this.phone('\u26a0\ufe0f ' + m); }
    } else if (c.n !== this.copyN && c.msg) {
      const bad = c.level === 'error';
      toast(c.msg, bad ? 'error' : 'alert', bad ? 20000 : 5000);
      if (bad) { beep(); this.phone('\u26a0\ufe0f ' + c.msg); }
    }
    this.copyN = c.n; this.copyWasOn = c.on;
    this.refreshTop(); this.copyDraw?.(); this.trade.update();
  }
  /** Leader, followers and each account's contracts; start, stop and flatten everything. The copying itself runs inside NinjaTrader. */
  copyDialog() {
    const n = this.feeds.ninja, body = h('div', { class: 'dlg-text ph cpy' });
    const draw = () => {
      const c = n.copy;
      if (!n.connected) { body.replaceChildren(h('p', null, PHONE ? PHONE_WAIT : 'NinjaTrader is not connected. Start it (with the trade4free add-on) and this window fills in by itself.')); return; }
      if (!c || parseFloat(n.version || '0') < BRIDGE_COPY) {
        body.replaceChildren(h('p', null, `Copy trading needs version ${BRIDGE_COPY} of the NinjaTrader add-on${n.version ? ` (you have ${n.version})` : ''}.`),
          h('ol', null, h('li', null, 'Double-click ', h('b', null, 'Install.cmd'), ' in the trade4free folder.'), h('li', null, 'In NinjaTrader open ', h('b', null, 'New → NinjaScript Editor'), ', click inside it and press ', h('b', null, 'F5'), '.'), h('li', null, 'Come back here; this window updates by itself.')));
        return;
      }
      const local = !PHONE, edit = local && !c.on;
      const picked = new Map(c.followers.map((f) => [f.name, f.qty])), base = c.base || 1;
      const put = (leader: string, stops: boolean, fs: Map<string, number>, lead = base) => n.copyCmd(['set', leader, lead, stops ? '1' : '0', ...[...fs].filter(([name]) => name !== leader).map(([name, q]) => name + ':' + q)].join('|'));
      const qtyInp = (value: number, enabled: boolean, title: string, on: (v: number) => void) => h('label', { class: 'ct-x', title }, 'size ×', h('input', { class: 'inp mini', type: 'number', min: 1, max: 100, step: 1, value, disabled: !enabled, onchange: (e: any) => { const v = Math.round(+e.target.value); if (v >= 1) on(Math.min(v, 100)); else draw(); } }));
      // The leader's own number is always 1, so a follower's number is simply how many times the leader's size it trades.
      if (edit && base !== 1) { put(c.leader, c.stops, picked, 1); return; }
      const names = [...new Set([...c.accounts, c.leader, ...c.followers.map((f) => f.name)].filter(Boolean))];
      const kids: (HTMLElement | null)[] = [];
      kids.push(h('div', { class: 'ct-state' + (c.on ? ' on' : c.level === 'error' && c.msg ? ' bad' : '') },
        h('b', null, c.on ? 'Copy trading is ON' : 'Copy trading is off'),
        h('span', null, c.on ? `Every position on ${c.leader} is repeated on the followers.` : c.level === 'error' && c.msg ? c.msg : 'Nothing is copied.')));
      if (!names.length) kids.push(h('p', null, 'NinjaTrader reported no accounts. Connect your accounts in NinjaTrader (Connections menu).'));
      else {
        kids.push(h('label', { class: 'ct-row' }, h('b', null, 'Leader'), h('select', { class: 'inp', disabled: !edit, title: 'The account you trade on', onchange: (e: any) => put(e.target.value, c.stops, picked) },
          h('option', { value: '', selected: !c.leader }, 'Choose the account you trade on'), names.map((a) => h('option', { value: a, selected: a === c.leader }, a + (c.accounts.includes(a) ? '' : ' (not connected)'))))));
        const rows = names.filter((a) => a !== c.leader).map((a) => {
          const on = picked.has(a), st = c.followers.find((f) => f.name === a)?.state || '';
          return h('div', { class: 'ct-f' + (on ? ' on' : '') },
            h('label', null, h('input', { type: 'checkbox', checked: on, disabled: !edit, onchange: (e: any) => { if (e.target.checked) picked.set(a, 1); else picked.delete(a); put(c.leader, c.stops, picked); } }), h('span', null, a + (c.accounts.includes(a) ? '' : ' (not connected)'))),
            c.on && on ? h('i', { class: 'ct-st ' + st }, st === 'ok' ? 'in line' : st === 'syncing' ? 'catching up…' : '') : null,
            qtyInp(on ? picked.get(a)! : 1, edit && on, '1 = same size as the leader, 2 = double, 3 = triple', (v) => { picked.set(a, v); put(c.leader, c.stops, picked); }));
        });
        kids.push(h('div', { class: 'ct-list' }, h('b', null, 'Followers'), rows.length ? rows : h('div', { class: 'empty' }, c.leader ? 'No other account is connected in NinjaTrader.' : 'Choose the leader first.')));
        if (c.leader && c.followers.length) kids.push(h('div', { class: 'ct-sum' }, c.followers.map((f) => h('div', null, h('b', null, f.name), f.qty === 1 ? ' trades exactly what you trade on the leader.' : ` trades ${f.qty} times what you trade on the leader (you trade 1, it trades ${f.qty}).`))));
        // Accounts only show up here once NinjaTrader is connected to them, which for several logins needs a setting first.
        const few = names.length < 2;
        const setup = h('details', { class: 'ct-help', open: few }, h('summary', null, few ? 'Only one account shows up. How to get the others in:' : 'An account is missing from the list?'),
          h('p', null, 'This list shows the accounts NinjaTrader is connected to right now. Several accounts under one login appear by themselves. For accounts with separate logins (for example two prop firm accounts), NinjaTrader has to be connected to all of them at once:'),
          h('ol', null,
            h('li', null, 'In the NinjaTrader Control Center open ', h('b', null, 'Tools → Settings'), ' (called Options in older versions).'),
            h('li', null, 'Under ', h('b', null, 'General'), ' tick ', h('b', null, 'Multi-provider'), ', click OK and restart NinjaTrader.'),
            h('li', null, 'Open ', h('b', null, 'Connections → configure'), ' and add one connection for each login: pick the provider on the left, click add, enter that login.'),
            h('li', null, 'In the ', h('b', null, 'Connections'), ' menu tick every one of them, so they are all green at the same time.'),
            h('li', null, 'Come back here: the accounts appear in the list by themselves.')),
          h('p', null, 'To practise first, add a second simulation account: in the Control Center, on the ', h('b', null, 'Accounts'), ' tab, right-click and choose ', h('b', null, 'Add Simulation Account'), '. Connecting to different brokers at the same time can need the NinjaTrader multi-broker licence; several logins at the same provider do not.'));
        if (local) kids.push(setup);
        kids.push(h('label', { class: 'ph-sw' }, h('input', { type: 'checkbox', checked: c.stops, disabled: !edit, onchange: (e: any) => put(c.leader, e.target.checked, picked) }),
          h('span', null, h('b', null, 'Repeat the leader\'s stop orders on the followers'), h('small', null, 'Recommended. The followers then have their own stop at the exchange, so they stay protected if this computer or NinjaTrader goes down.'))));
        const start = () => {
          if (!c.leader || !c.followers.length) { toast('Choose the leader and at least one follower first.', 'error'); return; }
          const open = n.accounts.find((a) => a.name === c.leader)?.positions.length;
          confirmBox('Start copy trading', `Leader: ${c.leader}. Followers: ${c.followers.map((f) => f.name + (f.qty === 1 ? ' (same size)' : ` (${f.qty}× size)`)).join(', ')}. From now on real orders are sent to the follower accounts by themselves, at market.` + (open ? ' The leader has an open position: the followers enter it right away.' : ''), 'Start copying').then((ok) => { if (ok) n.copyCmd('on'); });
        };
        const flat = () => confirmBox('Flatten everything', `This stops copying, cancels every working order and closes every position, at market, on ${[c.leader, ...c.followers.map((f) => f.name)].filter(Boolean).join(', ')}.`, 'Flatten everything').then((ok) => { if (ok) n.copyCmd('flat'); });
        kids.push(h('div', { class: 'ct-btns' },
          c.on ? (n.orders ? h('button', { class: 'btn primary', onclick: () => n.copyCmd('off') }, 'Stop copying') : null) : local ? h('button', { class: 'btn primary', onclick: start }, 'Start copying') : null,
          n.orders && (c.leader || c.followers.length) ? h('button', { class: 'btn ct-flat', onclick: flat }, 'Flatten everything') : null));
        if (!local) kids.push(h('div', { class: 'tg-hint' }, 'Copy trading is set up and started on the computer.' + (n.orders ? ' From here you can stop it or flatten everything.' : '')));
      }
      kids.push(h('div', { class: 'tg-hint' }, h('div', null, 'How it works: whenever the leader\'s position changes, each follower is brought to the same position with a market order, so a follower can fill a tick or so away from the leader. Take profit orders are not repeated: when the leader\'s take profit fills, the followers close at market.'),
        h('div', null, 'It stops by itself, leaving everything as it is, if a follower rejects an order or an account disconnects, and it is always off when NinjaTrader starts. A stop is shown here' + (tgReady() ? ' and sent to your Telegram.' : '; set up Telegram alerts to get it on your phone too.')),
        h('div', null, 'Check your prop firm\'s rules on copying between accounts before using it on funded accounts.')));
      body.replaceChildren(...(kids.filter(Boolean) as HTMLElement[]));
    };
    this.copyDraw = draw; draw();
    dialog('Copy trading', body, [{ label: 'Close', primary: true }], { width: 520, onClose: () => { this.copyDraw = null; } });
  }

  // ------------------------------------------------------------------ manual lockout
  private lockDraw: (() => void) | null = null;
  /** Lock yourself out of an account for a while. NinjaTrader's add-on keeps the lock, so a reload, another browser or the phone cannot get round it. */
  lockDialog() {
    const n = this.feeds.ninja, body = h('div', { class: 'dlg-text ph lck' });
    let acct = this.trade.account?.name || '', dur = '60', hours = 3, flat = false;
    const minsToClose = () => { const ny = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })); return ((17 * 60 - (ny.getHours() * 60 + ny.getMinutes()) + 1440) % 1440) || 1440; };
    const minutes = () => (dur === 'day' ? minsToClose() : dur === 'custom' ? Math.round(hours * 60) : +dur);
    const draw = () => {
      if (!n.connected) { body.replaceChildren(h('p', null, PHONE ? PHONE_WAIT : 'NinjaTrader is not connected. Start it (with the trade4free add-on) and this window fills in by itself.')); return; }
      if (parseFloat(n.version || '0') < BRIDGE_LOCK) {
        body.replaceChildren(h('p', null, `Locking an account out needs version ${BRIDGE_LOCK} of the NinjaTrader add-on${n.version ? ` (you have ${n.version})` : ''}.`),
          h('ol', null, h('li', null, 'Double-click ', h('b', null, 'Install.cmd'), ' in the trade4free folder.'), h('li', null, 'In NinjaTrader open ', h('b', null, 'New → NinjaScript Editor'), ', click inside it and press ', h('b', null, 'F5'), ' (or right-click and choose Compile).'), h('li', null, 'Come back here; this window updates by itself.')));
        return;
      }
      const names = n.accounts.map((a) => a.name);
      if (!names.length) { body.replaceChildren(h('p', null, 'NinjaTrader reported no accounts. Connect your accounts in NinjaTrader (Connections menu).')); return; }
      if (acct !== '*' && !names.includes(acct)) acct = names[0];
      const active = names.filter((a) => n.lockedUntil(a));
      const kids: (HTMLElement | null)[] = [];
      kids.push(h('div', { class: 'ct-state' + (active.length ? ' bad' : '') }, h('b', null, active.length ? 'Locked out now' : 'No account is locked out'),
        active.length ? h('span', null, active.map((a) => `${a} until ${lockTime(n.lockedUntil(a))}`).join(' · ')) : h('span', null, 'A locked account takes no new orders from trade4free until its time is up.')));
      if (!n.orders) { kids.push(h('div', { class: 'tg-hint' }, 'A lockout can only be started from a device that may trade.')); body.replaceChildren(...(kids.filter(Boolean) as HTMLElement[])); return; }
      kids.push(h('label', { class: 'ct-row' }, h('b', null, 'Account'), h('select', { class: 'inp', onchange: (e: any) => { acct = e.target.value; draw(); } },
        names.map((a) => h('option', { value: a, selected: a === acct }, a)), names.length > 1 ? h('option', { value: '*', selected: acct === '*' }, 'All accounts') : null)));
      const opts: [string, string][] = [['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'], ['120', '2 hours'], ['240', '4 hours'], ['day', 'Until the trading day ends (17:00 New York)'], ['1440', '24 hours'], ['custom', 'Other…']];
      kids.push(h('label', { class: 'ct-row' }, h('b', null, 'For'), h('select', { class: 'inp', onchange: (e: any) => { dur = e.target.value; draw(); } }, opts.map(([v, t]) => h('option', { value: v, selected: v === dur }, t))),
        dur === 'custom' ? h('input', { class: 'inp mini', type: 'number', min: 0.25, max: n.lockMax / 60, step: 0.25, value: hours, title: 'Hours', oninput: (e: any) => { const v = +e.target.value; if (v > 0) { hours = v; note(); } } }) : null,
        dur === 'custom' ? h('span', null, 'hours') : null));
      const until = h('div', { class: 'lck-until' });
      const note = () => { const m = Math.min(Math.max(minutes(), 1), n.lockMax); until.replaceChildren('New orders are refused until ', h('b', null, lockTime(Date.now() + m * 60000)), '.'); };
      note(); kids.push(until);
      kids.push(h('label', { class: 'ph-sw' }, h('input', { type: 'checkbox', checked: flat, onchange: (e: any) => { flat = e.target.checked; } }),
        h('span', null, h('b', null, 'Close positions and cancel orders now'), h('small', null, 'At market, on the locked account. Leave it off to let open trades run; you can still close them, cancel orders and move stops and targets while locked.'))));
      const go = () => {
        const m = Math.round(minutes());
        if (!(m >= 1)) { toast('Choose how long the lockout lasts.', 'error'); return; }
        if (m > n.lockMax) { toast(`A lockout can last ${Math.round(n.lockMax / 1440)} days at most.`, 'error'); return; }
        const who = acct === '*' ? 'ALL accounts (' + names.join(', ') + ')' : acct;
        confirmBox('Lock out', `${who}: no new orders until ${lockTime(Date.now() + m * 60000)}.` + (flat ? ' Open positions are closed at market and working orders are cancelled now.' : ' Open positions and working orders stay as they are.') + ' This cannot be undone or shortened, not even by restarting.', 'Lock out').then((ok) => { if (ok) n.lock(acct, m, flat); });
      };
      kids.push(h('div', { class: 'ct-btns' }, h('button', { class: 'btn ct-flat', onclick: go }, 'Lock out')));
      kids.push(h('div', { class: 'tg-hint' }, h('div', null, 'A lockout cannot be lifted early; it can only be made longer. NinjaTrader keeps it, so reloading, another browser, the phone or restarting NinjaTrader does not remove it.'),
        h('div', null, 'It blocks orders sent from trade4free. Orders placed inside NinjaTrader itself are not blocked. While copy trading runs, locking one account of the group locks the whole group.')));
      body.replaceChildren(...(kids.filter(Boolean) as HTMLElement[]));
    };
    this.lockDraw = draw; draw();
    dialog('Lock out', body, [{ label: 'Close', primary: true }], { width: 500, onClose: () => { this.lockDraw = null; } });
  }

  // ------------------------------------------------------------------ phone access
  /** On the phone: replace its charts with a copy of the computer's (active chart, indicators, drawings, templates). */
  copyFromComputer() {
    if (!this.feeds.ninja.connected) { toast('Not connected to your computer yet.', 'error'); return; }
    confirmBox('Copy charts from computer', 'This replaces the charts, indicators and drawings on this phone with the ones on your computer. Nothing changes on the computer.', 'Copy').then((ok) => { if (ok) { this.wantLayout = 'asked'; this.feeds.ninja.askLayout(); } });
  }
  private importLayout(json: string) {
    const why = this.wantLayout; this.wantLayout = '';
    if (!PHONE || !why) return;
    if (!json) { if (why === 'asked') toast('Open trade4free on the computer first; then try again.', 'error', 6000); return; }
    try {
      const d = JSON.parse(json), ws = d.ws as Workspace;
      if (!ws || !Array.isArray(ws.charts) || !ws.charts.length) throw new Error('empty');
      const one = ws.charts[Math.min(ws.active || 0, ws.charts.length - 1)];
      const mine: Workspace = { ...ws, charts: [one], layout: '1', tree: undefined, max: false, active: 0, side: { open: false, tab: 'watch' }, trade: { ...ws.trade, open: false }, favBar: { ...ws.favBar, show: false }, feed: 'auto' };
      this.frozen = true;
      store.set('ws', mine); store.set('drawings', d.drawings || {}); if (d.tpl) store.set('tpl', d.tpl);
      location.reload();
    } catch { this.frozen = false; if (why === 'asked') toast('The charts from the computer could not be read.', 'error'); }
  }
  /** On the computer: switch phone access on, show the pairing code, allow or forbid trading from the phone. */
  phoneDialog() {
    const n = this.feeds.ninja, body = h('div', { class: 'dlg-text ph' });
    let addr = '';
    const tailscale = (ip: string) => { const p = ip.split('.').map(Number); return p[0] === 100 && p[1] >= 64 && p[1] <= 127; };
    const draw = () => {
      const r = n.remote;
      if (!n.connected) { body.replaceChildren(h('p', null, 'NinjaTrader is not connected. Start it (with the trade4free add-on) and this window fills in by itself.')); return; }
      if (!r || parseFloat(n.version || '0') < BRIDGE_PHONE) {
        body.replaceChildren(h('p', null, `Phone access needs version ${BRIDGE_PHONE} of the NinjaTrader add-on${n.version ? ` (you have ${n.version})` : ''}.`),
          h('ol', null, h('li', null, 'Double-click ', h('b', null, 'Install.cmd'), ' in the trade4free folder.'), h('li', null, 'In NinjaTrader open ', h('b', null, 'New → NinjaScript Editor'), ', click inside it and press ', h('b', null, 'F5'), '.'), h('li', null, 'Come back here; this window updates by itself.')));
        return;
      }
      const sw = (label: string, on: boolean, fn: (v: boolean) => void, hint = '') => h('label', { class: 'ph-sw' }, h('input', { type: 'checkbox', checked: on, onchange: (e: any) => fn(e.target.checked) }), h('span', null, h('b', null, label), hint ? h('small', null, hint) : null));
      const kids: (HTMLElement | null)[] = [sw('Phone access', r.on, (v) => n.setRemote(v ? 'on' : 'off'), r.on ? '' : 'Off: only this computer can reach trade4free. Switching it on, Windows may ask once whether NinjaTrader may accept connections. Choose Allow.')];
      if (r.on) {
        const tsOnly = r.tsOnly !== false;
        kids.push(sw('Only through Tailscale', tsOnly, (v) => n.setRemote(v ? 'scope|ts' : 'scope|all'), tsOnly ? 'Recommended. The phone connects over your private, encrypted Tailscale network, from anywhere. Devices on the local network are refused.' : 'Off: any device on your home network that has the link can connect too, unencrypted.'));
        const ips = [...r.ips].filter((ip) => !tsOnly || tailscale(ip)).sort((a, b) => +tailscale(b) - +tailscale(a));
        if (!ips.includes(addr)) addr = ips[0] || '';
        const link = addr ? `http://${addr}:${r.port}/#k=${r.key}` : '';
        if (!link) kids.push(h('div', { class: 'ph-pair ph-need' }, tsOnly
          ? h('div', null, h('b', null, 'Tailscale is not running on this computer yet.'), h('ol', null,
            h('li', null, 'Install Tailscale on this computer (tailscale.com/download) and sign in.'),
            h('li', null, 'Install the Tailscale app on your phone and sign in with the same account.'),
            h('li', null, 'Press Refresh: the pairing code appears here.')),
            h('button', { class: 'btn small', onclick: () => n.setRemote('status') }, 'Refresh'))
          : h('div', null, 'This computer has no network address at the moment. Connect it to your Wi-Fi.')));
        else {
          const pick = ips.length > 1 ? h('select', { class: 'inp', onchange: (e: any) => { addr = e.target.value; draw(); } }, ips.map((ip) => h('option', { value: ip, selected: ip === addr }, ip + (tailscale(ip) ? '  ·  Tailscale: works from anywhere' : '  ·  home network: same Wi-Fi only')))) : h('div', { class: 'ph-one' }, addr + (tailscale(addr) ? '  ·  Tailscale: works from anywhere' : '  ·  home network: same Wi-Fi only'));
          const send: HTMLButtonElement = h('button', { class: 'btn small', onclick: async () => { send.disabled = true; const err = await tgSend('Open trade4free on this phone:\n' + link); send.disabled = false; toast(err ? 'Telegram: ' + err : 'Link sent to your Telegram', err ? 'error' : 'info'); } }, 'Send to my Telegram');
          kids.push(h('div', { class: 'ph-pair' },
            h('div', { class: 'ph-qr', html: qrSvg(link, 190) }),
            h('div', { class: 'ph-side' },
              h('div', null, 'Scan this with your phone camera, or open the link there:'), pick,
              h('code', { class: 'ph-link' }, link),
              h('div', { class: 'ph-btns' }, h('button', { class: 'btn small', onclick: () => { navigator.clipboard?.writeText(link).then(() => toast('Link copied'), () => toast('Could not copy', 'error')); } }, 'Copy link'), tgReady() ? send : null),
              h('div', { class: 'ph-count' + (r.phones ? ' on' : '') }, r.phones ? `${r.phones} phone${r.phones > 1 ? 's' : ''} connected` : 'No phone connected yet'))));
          kids.push(sw('Allow trading from the phone', r.trade, (v) => {
            if (!v) { n.setRemote('trade|off'); return; }
            confirmBox('Trading from the phone', 'Anyone who has the pairing link can then place, change and cancel orders on your accounts. Only switch this on if the link stays on your own phone.', 'Allow trading').then((ok) => { if (ok) n.setRemote('trade|on'); else draw(); });
          }, r.trade ? 'On: the phone can place, change and cancel orders.' : 'Off: the phone only shows charts, positions and orders.'));
          kids.push(h('div', { class: 'ph-foot' }, h('button', { class: 'btn small', onclick: () => confirmBox('New pairing key', 'Every paired phone is disconnected and has to scan the new code.', 'Make new key').then((ok) => { if (ok) n.setRemote('newkey'); }) }, 'New pairing key'),
            h('span', null, 'Lost the phone or shared the link by mistake? This locks it out.')));
        }
      }
      if (r.on) kids.push(h('details', { class: 'ct-help' }, h('summary', null, 'The phone cannot open the page?'),
        h('p', null, 'Most often Windows Firewall is blocking NinjaTrader. That happens when the Windows question about allowing NinjaTrader on the network was closed, cancelled, or could not be answered ("this setting is managed by your organization").'),
        h('p', null, 'Fix: in the trade4free folder open ', h('b', null, 'tools'), ', right-click ', h('b', null, 'allow-phone.ps1'), ' and choose ', h('b', null, 'Run with PowerShell'), '. Approve the Windows prompt. It removes the blocking rule and allows only port 47800 from your Tailscale network.'),
        h('p', null, 'Also check that Tailscale is switched on, on the computer and on the phone, with the same account.')));
      kids.push(h('div', { class: 'tg-hint' }, 'Tailscale (free) has to be running and signed in to the same account on this computer and on the phone. The computer has to stay on with NinjaTrader and trade4free running. The link contains the key: treat it like a password.'));
      body.replaceChildren(...(kids.filter(Boolean) as HTMLElement[]));
    };
    this.phoneDraw = draw; draw();
    dialog('trade4free on your phone', body, [{ label: 'Close', primary: true }], { width: 540, onClose: () => { this.phoneDraw = null; } });
    n.setRemote('status');
  }

  private tfMenu(anchor: HTMLElement) {
    const box = h('div', { class: 'tfmenu' });
    const close = popup(anchor, box);
    const input = h('input', { class: 'inp', placeholder: 'Custom: 7, 90s, 2h, 3D, 250t…', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') { const tf = parseTf(input.value); if (tf) { close(); this.setTf(tf); } else toast('Not a valid timeframe', 'error'); } } });
    box.append(input);
    for (const [name, keys] of ALL_TFS) {
      box.append(h('div', { class: 'menu-title' }, name));
      box.append(h('div', { class: 'tf-row' }, keys.map((k) => {
        const fav = this.ws.favTfs.includes(k);
        return h('div', { class: 'tf-item' + (k === this.cell.cfg.tf ? ' on' : '') }, h('button', { class: 'tf-pick', onclick: () => { close(); this.setTf(tfFromKey(k)); } }, tfLong(tfFromKey(k))),
          h('button', { class: 'tf-star' + (fav ? ' on' : ''), title: fav ? 'Remove from toolbar' : 'Add to toolbar', html: icon('star', 14), onclick: (e: MouseEvent) => { this.ws.favTfs = fav ? this.ws.favTfs.filter((x) => x !== k) : [...this.ws.favTfs, k]; (e.currentTarget as HTMLElement).classList.toggle('on'); this.save(); this.refreshTop(); close(); } }));
      })));
    }
    if (!this.small) setTimeout(() => input.focus(), 20); // on a phone the keyboard would cover the list
  }
  private feedMenu(anchor: HTMLElement) {
    const f = this.feeds, set = (m: FeedMode) => { this.ws.feed = m; f.setMode(m); this.save(); this.refreshTop(); };
    menu(anchor, [
      { title: f.ninja.connected ? `Bridge connected${f.ninja.version ? ' (v' + f.ninja.version + ')' : ''}` : 'Bridge not connected' },
      { label: 'Automatic', hint: 'NinjaTrader when available', checked: f.mode === 'auto', onClick: () => set('auto') },
      { label: 'NinjaTrader only', checked: f.mode === 'ninja', onClick: () => set('ninja') },
      { label: 'Demo data only', hint: 'simulated', checked: f.mode === 'demo', onClick: () => set('demo') },
      { sep: true }, { label: 'How to connect NinjaTrader…', icon: 'link', onClick: () => this.bridgeHelp() },
    ]);
  }
  bridgeHelp() {
    dialog('Connect NinjaTrader', h('div', { class: 'dlg-text', html: `
      <p>Live and historical data come from NinjaTrader 8 through a small add-on that runs inside it.</p>
      <ol>
        <li>Double-click <b>Install.cmd</b> in the trade4free folder. It copies the add-on into NinjaTrader and puts a shortcut on your desktop.</li>
        <li>In NinjaTrader open <b>New → NinjaScript Editor</b>, click inside it and press <b>F5</b>.</li>
        <li>Connect your account in NinjaTrader as usual (tick <b>Connect on start-up</b> in the connection's settings so it logs in by itself).</li>
        <li>This page connects by itself to <code>${BRIDGE_URL}</code>. The badge in the toolbar turns green.</li>
      </ol>
      <p>Use the <b>trade4free</b> desktop shortcut to start NinjaTrader and this page together. NinjaTrader has to stay open (it can be minimised) while you chart and trade. Until it is connected the charts show <b>simulated demo prices</b>, clearly marked as such.</p>` }), [{ label: 'Close', primary: true }], { width: 520 });
  }

  // ------------------------------------------------------------------ left toolbar
  setTool(t: string, fromChart = false) {
    this.tool = t;
    if (!fromChart || t === 'cursor') for (const c of this.cells) if (c.chart.tool !== t) c.chart.setTool(t);
    const g = TOOL_GROUPS.find((x) => x.tools.includes(t)); if (g) { this.ws.lastTools[g.id] = t; this.save(); }
    this.refreshLeft();
  }
  refreshLeft() {
    const b = (iconName: string, title: string, on: boolean, onClick: () => void) => h('button', { class: 'lbtn' + (on ? ' on' : ''), title, onclick: onClick, html: icon(iconName, 20) });
    const kids: HTMLElement[] = [b('cursor', 'Cursor (Esc)', this.tool === 'cursor', () => this.setTool('cursor'))];
    for (const g of TOOL_GROUPS) {
      const cur = this.ws.lastTools[g.id] && g.tools.includes(this.ws.lastTools[g.id]) ? this.ws.lastTools[g.id] : g.tools[0];
      const wrap: HTMLElement = h('div', { class: 'lgroup' });
      const star = (t: string) => { const on = () => this.ws.favTools.includes(t); const b: HTMLElement = h('span', { class: 'fav-star' + (on() ? ' on' : ''), title: 'Show on the floating favourites toolbar', html: icon('star', 15), onclick: (e: Event) => { e.stopPropagation(); this.ws.favTools = on() ? this.ws.favTools.filter((x) => x !== t) : [...this.ws.favTools, t]; if (this.ws.favTools.length) this.ws.favBar.show = true; b.classList.toggle('on', on()); this.save(); this.refreshFav(); } }); return b; };
      const fly = () => menu(wrap, [{ title: g.name }, ...g.tools.map((t): MenuItem => ({ label: toolDef(t)!.name, icon: t, checked: false, onClick: () => this.setTool(t), right: star(t) }))], { side: 'right' });
      wrap.append(h('button', { class: 'lbtn' + (g.tools.includes(this.tool) ? ' on' : ''), title: toolDef(cur)!.name + ' (right-click for more)', html: icon(cur, 20), onclick: () => this.setTool(cur), oncontextmenu: (e: Event) => { e.preventDefault(); fly(); } }),
        h('button', { class: 'lcaret', title: g.name, onclick: fly, html: '<svg width="6" height="10" viewBox="0 0 6 10"><path d="M1 1l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.500"/></svg>' }));
      kids.push(wrap);
    }
    const trash: HTMLElement = b('trash', 'Remove…', false, () => menu(trash, [
      { label: 'Remove all drawings', icon: 'trash', onClick: () => { this.pushUndo(); this.chart.drawings.length = 0; this.chart.select(null); this.afterDrawings(); } },
      { label: 'Remove all indicators', icon: 'trash', onClick: () => { this.pushUndo(); this.cell.cfg.indicators.length = 0; this.chart.invalidate(); this.save(); this.refreshSide(); } },
    ], { side: 'right' }));
    kids.push(h('div', { class: 'lsep' }), b('measure', 'Measure (Shift + drag)', this.tool === 'measure', () => this.setTool('measure')),
      b('magnet', 'Magnet: snap to open/high/low/close (hold Ctrl to flip)', this.ws.magnet, () => { this.ws.magnet = !this.ws.magnet; for (const c of this.cells) c.chart.magnet = this.ws.magnet; this.save(); this.refreshLeft(); }),
      b('pencil', 'Stay in drawing mode: keep the tool selected after each drawing (Esc to stop)', this.ws.stay, () => { this.ws.stay = !this.ws.stay; for (const c of this.cells) c.chart.stay = this.ws.stay; this.save(); this.refreshLeft(); toast(this.ws.stay ? 'Stay in drawing mode is on: pick a tool and keep drawing with it. Press Esc to go back to the cursor.' : 'Stay in drawing mode is off: the cursor comes back after each drawing.', 'info', 4500); }),
      b(this.lockAll ? 'lock' : 'unlock', 'Lock all drawings', this.lockAll, () => { this.lockAll = !this.lockAll; for (const c of this.cells) c.chart.lockDrawings = this.lockAll; this.refreshLeft(); }),
      b(this.hideAll ? 'eyeoff' : 'eye', 'Hide all drawings', this.hideAll, () => { this.hideAll = !this.hideAll; for (const c of this.cells) { c.chart.hideDrawings = this.hideAll; c.chart.render(); } this.refreshLeft(); }),
      trash);
    this.left.replaceChildren(...kids);
    this.refreshFav();
  }
  /** Starts dragging a floating toolbar; `done` receives its final position inside `box`. */
  private dragFloat(e: PointerEvent, el: HTMLElement, box: HTMLElement, done: (x: number, y: number) => void) {
    e.preventDefault();
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    let x = r.left - b.left, y = r.top - b.top;
    const mv = (ev: PointerEvent) => { x = clamp(ev.clientX - b.left - ox, 0, Math.max(0, b.width - r.width)); y = clamp(ev.clientY - b.top - oy, 0, Math.max(0, b.height - r.height)); el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.transform = 'none'; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('resizing'); done(Math.round(x), Math.round(y)); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); document.body.classList.add('resizing');
  }
  /** Floating toolbar with the starred drawing tools; drag it anywhere over the charts. */
  refreshFav() {
    const fb = this.ws.favBar, tools = this.ws.favTools.filter((t) => toolDef(t)), el = this.favEl;
    el.classList.toggle('hidden', !fb.show || !tools.length);
    if (!fb.show || !tools.length) return;
    el.style.left = fb.x + 'px'; el.style.top = fb.y + 'px';
    el.replaceChildren(
      h('span', { class: 'fav-grip', title: 'Drag to move', html: icon('grip', 16), onpointerdown: (e: PointerEvent) => this.dragFloat(e, el, this.centerEl, (x, y) => { fb.x = x; fb.y = y; this.save(); }) }),
      ...tools.map((t) => h('button', { class: 'lbtn' + (this.tool === t ? ' on' : ''), title: toolDef(t)!.name, html: icon(t, 20), onclick: () => this.setTool(this.tool === t ? 'cursor' : t), oncontextmenu: (e: Event) => { e.preventDefault(); this.ws.favTools = this.ws.favTools.filter((x) => x !== t); this.save(); this.refreshFav(); } })),
      h('button', { class: 'ibtn', title: 'Hide this toolbar (bring it back from the layout menu)', html: icon('x', 14), onclick: () => { fb.show = false; this.save(); this.refreshFav(); } }));
    requestAnimationFrame(() => { const b = this.centerEl.getBoundingClientRect(), r = el.getBoundingClientRect(); if (r.width && (fb.x > b.width - r.width || fb.y > b.height - r.height)) { fb.x = clamp(fb.x, 0, Math.max(0, b.width - r.width)); fb.y = clamp(fb.y, 0, Math.max(0, b.height - r.height)); el.style.left = fb.x + 'px'; el.style.top = fb.y + 'px'; } });
  }
  private afterDrawings() { this.saveDrawings(); this.renderAll(); this.refreshSide(); }

  // ------------------------------------------------------------------ bottom bar
  refreshBottom() {
    const c = this.cell; if (!c) return;
    const s = c.cfg.settings, sc = c.chart.scale('main');
    const tog = (label: string, on: boolean, title: string, fn: () => void) => h('button', { class: 'bbtn' + (on ? ' on' : ''), title, onclick: fn }, label);
    const tz: HTMLElement = h('button', { class: 'bbtn', title: 'Time zone', onclick: () => menu(tz, TIMEZONES.map(([id, name]) => ({ label: name, checked: s.timezone === id, onClick: () => this.applySettings({ timezone: id }, true) }))) }, this.clockEl, h('span', { class: 'tzname' }, (TIMEZONES.find((t) => t[0] === s.timezone) || ['', resolveZone(s.timezone)])[1]));
    this.bottom.replaceChildren(
      h('div', { class: 'ranges' }, RANGES.map(([l, d]) => h('button', { class: 'bbtn', title: d ? `Show the last ${l}` : 'Show everything loaded', onclick: () => c.chart.showLast(d * 86400000) }, l))),
      h('button', { class: 'bbtn', title: 'Jump to the latest bar (End)', onclick: () => c.chart.goLive() }, ic('live', 14)),
      h('button', { class: 'bbtn', title: 'Reset chart view (Alt+R)', onclick: () => { c.chart.resetView(); this.refreshBottom(); } }, 'Reset'),
      h('div', { class: 'grow' }), tz, h('div', { class: 'sep' }),
      tog('%', s.scaleMode === 'percent', 'Percent scale', () => this.applySettings({ scaleMode: s.scaleMode === 'percent' ? 'linear' : 'percent' })),
      tog('log', s.scaleMode === 'log', 'Logarithmic scale (Alt+L)', () => { c.chart.scales = {}; this.applySettings({ scaleMode: s.scaleMode === 'log' ? 'linear' : 'log' }); }),
      s.autoScale ? tog('auto', sc.auto, 'Keep fitting the price scale to the visible bars', () => { c.chart.setAuto(!sc.auto); this.refreshBottom(); })
        : tog('fit', false, 'Fit the price scale to the visible bars once (continuous auto-fit is off in the chart settings)', () => c.chart.fitScale('main')),
    );
    this.tick();
  }
  private tick() {
    const c = this.cell; if (!c) return;
    this.clockEl.textContent = fmtClock(Date.now(), c.cfg.settings.timezone);
    for (const x of this.cells) if (x.cfg.settings.countdown) x.chart.render();
  }

  // ------------------------------------------------------------------ side panel
  refreshSide() {
    const open = this.ws.side.open, tab = this.ws.side.tab;
    const rail = h('div', { class: 'rail' }, ([['watch', 'list', 'Watchlist'], ['alerts', 'bell', 'Alerts'], ['objects', 'layers', 'Objects']] as const).map(([id, i, title]) =>
      h('button', { class: 'lbtn' + (open && tab === id ? ' on' : ''), title, html: icon(i, 20), onclick: () => { if (open && tab === id) this.ws.side.open = false; else { this.ws.side.open = true; this.ws.side.tab = id; } this.save(); this.refreshSide(); } })));
    this.side.classList.toggle('open', open);
    this.side.style.width = open && !this.small ? (this.ws.side.w || 300) + 'px' : '';
    if (!open) { this.side.replaceChildren(rail); return; }
    const body = h('div', { class: 'side-body' });
    if (tab === 'watch') this.buildWatch(body); else if (tab === 'alerts') this.buildAlerts(body); else this.buildObjects(body);
    if (this.small) {
      const go = (id: string) => { this.ws.side.tab = id; this.refreshSide(); this.refreshTop(); };
      this.side.replaceChildren(h('div', { class: 'sheet-head' },
        ...([['watch', 'Watchlist'], ['alerts', 'Alerts'], ['objects', 'Objects']] as const).map(([id, name]) => h('button', { class: 'tr-tab' + (tab === id ? ' on' : ''), onclick: () => go(id) }, name)),
        h('div', { class: 'grow' }), h('button', { class: 'ibtn', title: 'Close', html: icon('x', 18), onclick: () => { this.ws.side.open = false; this.refreshSide(); this.refreshTop(); } })), body);
      return;
    }
    const grip = h('div', { class: 'grip-x', title: 'Drag to resize', onpointerdown: (e: PointerEvent) => { e.preventDefault(); const w0 = this.side.getBoundingClientRect().width, x0 = e.clientX; const mv = (ev: PointerEvent) => { this.ws.side.w = clamp(Math.round(w0 - (ev.clientX - x0)), 220, 640); this.side.style.width = this.ws.side.w + 'px'; }; const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('resizing'); this.save(); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); document.body.classList.add('resizing'); } });
    this.side.replaceChildren(grip, body, rail);
  }
  private resubQuotes() {
    for (const q of this.quotes.values()) q.un();
    this.quotes.clear();
    for (const sym of this.ws.watchlist) {
      const q = { last: NaN, prev: NaN, tick: 0.01, un: () => {} };
      q.un = this.feeds.active.quotes(sym, (x) => { q.last = x.last; q.prev = x.prevClose; if (x.tick) q.tick = x.tick; this.updateQuote(sym); this.checkAlerts(sym, x.last); });
      this.quotes.set(sym, q);
    }
    if (this.ws.side.open && this.ws.side.tab === 'watch') this.refreshSide();
  }
  private updateQuote(sym: string) {
    const row = this.side.querySelector(`[data-sym="${sym}"]`); if (!row) return;
    const q = this.quotes.get(sym)!, ch = q.last - q.prev, pct = q.prev ? (ch / q.prev) * 100 : 0;
    const dec = decimalsFor(q.tick);
    (row.querySelector('.w-last') as HTMLElement).textContent = isNaN(q.last) ? '—' : fmtNum(q.last, dec);
    const c = row.querySelector('.w-chg') as HTMLElement; c.textContent = isNaN(pct) || !q.prev ? '' : (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%'; c.className = 'w-chg ' + (pct >= 0 ? 'up' : 'down');
  }
  private buildWatch(body: HTMLElement) {
    body.append(h('div', { class: 'side-head' }, h('span', null, 'Watchlist'), h('button', { class: 'ibtn', title: 'Add symbol', html: icon('plus'), onclick: () => this.symbolSearch('', (s) => { if (!this.ws.watchlist.includes(s)) { this.ws.watchlist.push(s); this.save(); this.resubQuotes(); } }) })));
    const list = h('div', { class: 'wlist' });
    const cur = rootOf(this.cell.cfg.symbol);
    for (const sym of this.ws.watchlist) list.append(h('div', { class: 'wrow' + (rootOf(sym) === cur ? ' on' : ''), 'data-sym': sym, onclick: () => this.setSymbol(sym) },
      h('span', { class: 'w-sym' }, sym), h('span', { class: 'w-last' }, '—'), h('span', { class: 'w-chg' }),
      h('button', { class: 'ibtn w-del', title: 'Remove', html: icon('x', 14), onclick: (e: Event) => { e.stopPropagation(); this.ws.watchlist = this.ws.watchlist.filter((x) => x !== sym); this.save(); this.resubQuotes(); } })));
    body.append(list);
    for (const sym of this.ws.watchlist) if (this.quotes.has(sym)) this.updateQuote(sym);
  }
  private buildAlerts(body: HTMLElement) {
    body.append(h('div', { class: 'side-head' }, h('span', null, 'Alerts'), h('span', null,
      h('button', { class: 'ibtn' + (tgReady() ? ' on' : ''), title: tgReady() ? 'Alerts are sent to your phone (Telegram). Click to change.' : 'Send alerts to your phone (Telegram)', html: icon('phone'), onclick: () => this.telegramDialog() }),
      h('button', { class: 'ibtn', title: 'Add alert', html: icon('plus'), onclick: () => this.alertDialog() }))));
    if (!this.alerts.length) body.append(h('div', { class: 'empty' }, 'No alerts yet. Right-click the chart and choose “Add alert”.'));
    for (const a of this.alerts) body.append(h('div', { class: 'arow' + (a.active ? '' : ' off') },
      h('div', { class: 'a-main' }, h('b', null, `${rootOf(a.symbol)}  ${a.price}`), h('span', null, a.note || (a.active ? 'Crossing' : a.firedAt ? 'Triggered ' + new Date(a.firedAt).toLocaleTimeString() : 'Paused'))),
      h('button', { class: 'ibtn', title: a.active ? 'Pause' : 'Re-arm', html: icon(a.active ? 'pause' : 'play', 14), onclick: () => { a.active = !a.active; a.lastSide = undefined; this.alertsChanged(); } }),
      h('button', { class: 'ibtn', title: 'Delete', html: icon('x', 14), onclick: () => { this.alerts = this.alerts.filter((x) => x !== a); this.alertsChanged(); } })));
  }
  private buildObjects(body: HTMLElement) {
    const c = this.cell;
    body.append(h('div', { class: 'side-head' }, h('span', null, 'Objects · ' + c.key)));
    const row = (name: string, sel: boolean, on: () => void, btns: HTMLElement[]) => h('div', { class: 'orow' + (sel ? ' on' : ''), onclick: on }, h('span', { class: 'o-name' }, name), ...btns);
    const ib = (i: string, title: string, fn: () => void) => h('button', { class: 'ibtn', title, html: icon(i, 14), onclick: (e: Event) => { e.stopPropagation(); fn(); } });
    body.append(h('div', { class: 'menu-title' }, 'Indicators'));
    for (const inst of c.cfg.indicators) body.append(row(indicatorTitle(inst), false, () => this.indicatorSettings(c, inst), [ib(inst.visible ? 'eye' : 'eyeoff', 'Show / hide', () => { inst.visible = !inst.visible; c.chart.invalidate(inst); this.save(); this.refreshSide(); }), ib('x', 'Remove', () => this.removeIndicator(c, inst))]));
    body.append(h('div', { class: 'menu-title' }, 'Drawings'));
    if (!c.chart.drawings.length) body.append(h('div', { class: 'empty' }, 'Nothing drawn on this symbol yet.'));
    for (const d of [...c.chart.drawings].reverse()) body.append(row(toolDef(d.type)?.name || d.type, d === c.chart.selected, () => { c.chart.select(d); this.refreshSide(); }, [
      ib(d.hidden ? 'eyeoff' : 'eye', 'Show / hide', () => { d.hidden = !d.hidden; this.afterDrawings(); }), ib(d.locked ? 'lock' : 'unlock', 'Lock', () => { d.locked = !d.locked; this.afterDrawings(); }),
      ib('x', 'Remove', () => { this.pushUndo(c); c.chart.drawings.splice(c.chart.drawings.indexOf(d), 1); if (c.chart.selected === d) c.chart.select(null); this.afterDrawings(); })]));
  }

  // ------------------------------------------------------------------ alerts
  private alertsChanged() { this.saveAlerts(); this.renderAll(); if (this.ws.side.tab === 'alerts') this.refreshSide(); }
  alertDialog(price?: number) {
    const c = this.cell, n = c.chart.bars.length;
    const v = { price: +(price ?? (n ? c.chart.bars[n - 1].c : 0)).toFixed(c.chart.dec), note: '' };
    dialog(`Alert on ${c.key}`, form([{ key: 'price', label: 'Price crosses', type: 'number', step: c.info?.tickSize || 0.01 }, { key: 'note', label: 'Message', type: 'text' }], v, () => {}), [{ label: 'Cancel' }, {
      label: 'Create', primary: true, onClick: () => {
        this.alerts.push({ id: uid(), symbol: c.info?.symbol || c.cfg.symbol, price: v.price, note: v.note, active: true });
        if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
        this.alertsChanged(); toast(`Alert set at ${v.price}`);
      },
    }], { width: 360 });
  }
  checkAlerts(symbol: string, price: number) {
    const root = rootOf(symbol); let fired = false;
    for (const a of this.alerts) {
      if (!a.active || rootOf(a.symbol) !== root) continue;
      const side = Math.sign(price - a.price);
      if (a.lastSide === undefined) { a.lastSide = side; continue; }
      if (side !== 0 && side === a.lastSide) continue;
      a.active = false; a.firedAt = Date.now(); fired = true;
      const msg = `${root} crossed ${a.price}` + (a.note ? `: ${a.note}` : '');
      toast('⏰ ' + msg, 'alert', 9000); beep();
      if ('Notification' in window && Notification.permission === 'granted') try { new Notification('trade4free alert', { body: msg }); } catch { /* unsupported */ }
      this.phone('\u23f0 ' + msg);
    }
    if (fired) this.alertsChanged();
  }

  // ------------------------------------------------------------------ phone alerts (Telegram)
  private phoneWarned = 0;
  /** Copies an alert to the phone; a failure is reported at most once a minute. */
  private phone(text: string) {
    if (!tgReady()) return;
    tgSend(text).then((err) => { if (err && Date.now() - this.phoneWarned > 60000) { this.phoneWarned = Date.now(); toast('Telegram alert not sent: ' + err, 'error', 8000); } });
  }
  telegramDialog() {
    const c = tgCfg();
    const token = h('input', { class: 'inp', type: 'password', value: c.token, placeholder: '123456789:AAH…', autocomplete: 'off', spellcheck: false });
    const chat = h('input', { class: 'inp', value: c.chat, placeholder: 'filled in by “Find my chat”', spellcheck: false });
    const on = h('input', { type: 'checkbox', checked: c.on });
    const note = h('div', { class: 'tg-note' });
    const say = (msg: string, kind: '' | 'ok' | 'bad' = '') => { note.textContent = msg; note.className = 'tg-note ' + kind; };
    const cur = () => ({ token: token.value.trim(), chat: chat.value.trim(), on: on.checked });
    const busy = async (btn: HTMLButtonElement, fn: () => Promise<void>) => { btn.disabled = true; say('Working…'); try { await fn(); } catch (e: any) { say(e?.message || 'Something went wrong.', 'bad'); } btn.disabled = false; };
    const find: HTMLButtonElement = h('button', { class: 'btn small', onclick: () => busy(find, async () => {
      const name = await tgBotName(token.value), found = await tgFindChat(token.value);
      if (!found) return say(`Bot @${name} is fine, but nobody has written to it yet. Open it in Telegram, press Start, then press this again.`, 'bad');
      chat.value = found.id; tgSave(cur()); say(`Found your chat with @${name} (${found.name}).`, 'ok');
    }) }, 'Find my chat');
    const test: HTMLButtonElement = h('button', { class: 'btn small', onclick: () => busy(test, async () => {
      const err = await tgSend('\u2705 trade4free is connected. Your alerts will arrive here.', cur());
      if (err) return say(err, 'bad');
      tgSave(cur()); say('Test message sent. Check your phone.', 'ok');
    }) }, 'Send test');
    const body = h('div', { class: 'dlg-text tg' },
      h('ol', null,
        h('li', null, 'In Telegram, open a chat with ', h('b', null, '@BotFather'), ', send ', h('code', null, '/newbot'), ' and follow the two questions. It answers with a token.'),
        h('li', null, 'Paste that token here:', token),
        h('li', null, 'Open your new bot in Telegram and press ', h('b', null, 'Start'), '. Then: ', find),
        h('li', null, 'Chat ID:', chat)),
      h('label', { class: 'tg-on' }, on, 'Send alerts to Telegram'),
      h('div', { class: 'tg-row' }, test, note),
      h('div', { class: 'tg-hint' }, 'Price alerts and A+ setup alarms are copied to your phone. This computer does the watching, so trade4free has to stay open here. The token is stored only in this browser; anyone who has it can post as your bot, so do not share it.'));
    dialog('Alerts on your phone (Telegram)', body, [{ label: 'Close' }, { label: 'Save', primary: true, onClick: () => { tgSave(cur()); if (this.ws.side.tab === 'alerts') this.refreshSide(); toast(tgReady() ? 'Telegram alerts are on' : 'Telegram alerts are off'); } }], { width: 470 });
  }

  // ------------------------------------------------------------------ symbol search
  symbolSearch(prefill = '', onPick: (s: string) => void = (s) => this.setSymbol(s)) {
    let results: SymbolInfo[] = [], sel = 0, seq = 0;
    const list = h('div', { class: 'slist' });
    const input = h('input', { class: 'inp big', placeholder: 'Symbol, e.g. NQ, ES 03-27, CL', value: prefill, spellcheck: false });
    const pick = (s: string) => { d.close(); onPick(s.toUpperCase()); };
    // A future picked without typing a month is stored as its root ("NQ"), which always resolves to the front month and so rolls by itself.
    const pickR = (r: SymbolInfo) => pick(r.type === 'future' && !/\s\d/.test(input.value) ? r.symbol.split(' ')[0] : r.symbol);
    const draw = () => {
      list.replaceChildren(...results.map((r, i) => h('div', { class: 'srow' + (i === sel ? ' on' : ''), onclick: () => pickR(r) }, h('b', null, r.symbol), h('span', { class: 's-desc' }, r.description), h('span', { class: 's-ex' }, r.exchange))));
      if (!results.length) list.append(h('div', { class: 'empty' }, input.value ? 'No match. Press Enter to try this symbol anyway.' : 'Type to search'));
    };
    const run = debounce(async () => { const my = ++seq; const r = await this.feeds.active.search(input.value.trim()); if (my !== seq) return; results = r.slice(0, 60); sel = 0; draw(); }, 120);
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = Math.min(results.length - 1, sel + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const exact = results.find((r) => r.symbol.toUpperCase() === input.value.trim().toUpperCase()); if (exact) pickR(exact); else if (results[sel] && (sel > 0 || !input.value.trim() || results[sel].symbol.toUpperCase().startsWith(input.value.trim().toUpperCase()))) pickR(results[sel]); else if (input.value.trim()) pick(input.value.trim()); }
    });
    const d = dialog('Symbol search', h('div', { class: 'search' }, input, list), [], { width: 520 });
    setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 40);
    run();
  }

  // ------------------------------------------------------------------ indicators
  indicatorsDialog() {
    const list = h('div', { class: 'ilist' });
    const input = h('input', { class: 'inp big', placeholder: 'Search indicators' });
    const draw = () => {
      const q = input.value.trim().toLowerCase(); list.replaceChildren();
      for (const cat of ['Levels', 'Trend', 'Momentum', 'Volatility', 'Volume']) {
        const items = INDICATORS.filter((d) => d.cat === cat && (!q || d.name.toLowerCase().includes(q) || d.short.toLowerCase().includes(q)));
        if (!items.length) continue;
        list.append(h('div', { class: 'menu-title' }, cat));
        for (const d of items) list.append(h('div', { class: 'srow', onclick: () => { this.addIndicator(d.id); toast(`${d.name} added`); } }, h('b', null, d.name), h('span', { class: 's-ex' }, d.overlay ? 'on chart' : 'new pane')));
      }
    };
    input.addEventListener('input', draw); draw();
    dialog('Indicators', h('div', { class: 'search' }, input, list), [], { width: 480 });
  }
  addIndicator(type: string, cell = this.cell) {
    const inst = newIndicator(type); if (!inst) return;
    this.pushUndo(cell); cell.cfg.indicators.push(inst); cell.chart.invalidate(); this.save(); this.refreshSide();
  }
  removeIndicator(cell: Cell, inst: IndicatorInstance) {
    this.pushUndo(cell); const k = cell.cfg.indicators.indexOf(inst); if (k >= 0) cell.cfg.indicators.splice(k, 1);
    delete cell.cfg.paneWeights[inst.id]; cell.chart.invalidate(); this.save(); this.refreshSide();
  }
  indicatorSettings(cell: Cell, inst: IndicatorInstance) {
    const def = indicatorDef(inst.type)!, backup = pure(inst);
    const apply = () => { cell.chart.invalidate(inst); this.save(); };
    const build = () => {
      const fields: FormField[] = def.inputs.map((i) => ({ key: i.key, label: i.label, type: i.type === 'source' ? 'select' : i.type, options: i.type === 'source' ? SOURCES : i.options, min: i.min, max: i.max, step: i.step,
        ...(i.type === 'symbol' ? { auto: smtAuto(cell.key), pick: (done: (v: string) => void) => this.symbolSearch('', done) } : {}) }));
      const body = h('div', { class: 'tabs-body' });
      if (fields.length) body.append(h('div', { class: 'f-section' }, 'Inputs'), form(fields, inst.inputs, apply));
      const style = h('div', { class: 'style-rows' });
      for (const p of def.plots) {
        const st = inst.styles[p.key];
        const row = h('div', { class: 'style-row' }, h('label', { class: 'f-check' }, h('input', { type: 'checkbox', checked: st.visible, onchange: (e: any) => { st.visible = e.target.checked; apply(); } }), h('span', null, p.label)));
        if (st.palette) st.palette.forEach((col, k) => row.append(colorButton(col, (c) => { st.palette![k] = c; apply(); })));
        else row.append(colorButton(st.color, (c) => { st.color = c; apply(); }));
        if (p.type === 'line' || p.type === 'step' || p.type === 'dots') {
          row.append(h('select', { class: 'inp mini', title: 'Width', onchange: (e: any) => { st.width = +e.target.value; apply(); } }, [1, 1.5, 2, 3, 4].map((n) => h('option', { value: n, selected: n === st.width }, n + ' px'))));
          if (p.type !== 'dots') row.append(h('select', { class: 'inp mini', title: 'Style', onchange: (e: any) => { st.dash = +e.target.value; apply(); } }, ['Solid', 'Dashed', 'Dotted'].map((n, k) => h('option', { value: k, selected: k === st.dash }, n))));
        }
        style.append(row);
      }
      for (const f of def.fills || []) {
        const fs = inst.fills[f.key];
        style.append(h('div', { class: 'style-row' }, h('label', { class: 'f-check' }, h('input', { type: 'checkbox', checked: fs.visible, onchange: (e: any) => { fs.visible = e.target.checked; apply(); } }), h('span', null, f.label)),
          colorButton(fs.color, (c) => { fs.color = c; apply(); }), fs.color2 ? colorButton(fs.color2, (c) => { fs.color2 = c; apply(); }) : null));
      }
      inst.levels.forEach((l, k) => style.append(h('div', { class: 'style-row' }, h('label', { class: 'f-check' }, h('input', { type: 'checkbox', checked: l.visible, onchange: (e: any) => { l.visible = e.target.checked; apply(); } }), h('span', null, 'Level ' + (k + 1))),
        h('input', { class: 'inp mini', type: 'number', step: 'any', value: l.value, oninput: (e: any) => { const n = parseFloat(e.target.value); if (!isNaN(n)) { l.value = n; apply(); } } }), colorButton(l.color, (c) => { l.color = c; apply(); }))));
      if (style.children.length) body.append(h('div', { class: 'f-section' }, 'Style'), style);
      return body;
    };
    const holder = h('div', null, build());
    let ok = false;
    this.pushUndo(cell);
    dialog(def.name, holder, [
      { label: 'Defaults', left: true, onClick: () => { const f = newIndicator(inst.type)!; inst.inputs = f.inputs; inst.styles = f.styles; inst.fills = f.fills; inst.levels = f.levels; apply(); holder.replaceChildren(build()); return false; } },
      { label: 'Cancel' }, { label: 'OK', primary: true, onClick: () => { ok = true; } },
    ], { width: 460, onClose: () => { if (!ok) { Object.assign(inst, backup); apply(); } this.refreshSide(); } });
  }

  // ------------------------------------------------------------------ drawings
  onSelect(cell: Cell, d: Drawing | null) {
    this.dtb?.remove(); this.dtb = null;
    if (this.ws.side.open && this.ws.side.tab === 'objects') this.refreshSide();
    if (!d) return;
    const def = toolDef(d.type); if (!def) return;
    const ch = () => { this.saveDrawings(); this.renderAll(); };
    const bar: HTMLElement = h('div', { class: 'dtb' }, h('span', { class: 'fav-grip', title: 'Drag to move', html: icon('grip', 16), onpointerdown: (e: PointerEvent) => this.dragFloat(e, bar, cell.el, (x, y) => { this.ws.dtbPos = { x, y }; this.save(); }), ondblclick: () => { delete this.ws.dtbPos; this.save(); bar.style.left = ''; bar.style.top = ''; bar.style.transform = ''; } }), h('span', { class: 'dtb-name' }, def.name));
    if (this.ws.dtbPos) { bar.style.left = this.ws.dtbPos.x + 'px'; bar.style.top = this.ws.dtbPos.y + 'px'; bar.style.transform = 'none'; }
    for (const f of def.fields) {
      if (f.type === 'color' && d.style[f.key]) bar.append(colorButton(d.style[f.key], (c) => { d.style[f.key] = c; ch(); }, f.label));
      else if (f.type === 'width') bar.append(h('select', { class: 'inp mini', title: 'Line width', onchange: (e: any) => { d.style[f.key] = +e.target.value; ch(); } }, [1, 2, 3, 4, 5, 6].map((n) => h('option', { value: n, selected: n === d.style[f.key] }, n + ' px'))));
      else if (f.type === 'dash') bar.append(h('select', { class: 'inp mini', title: 'Line style', onchange: (e: any) => { d.style[f.key] = +e.target.value; ch(); } }, ['Solid', 'Dashed', 'Dotted'].map((n, k) => h('option', { value: k, selected: k === (d.style[f.key] || 0) }, n))));
    }
    const ib = (i: string, title: string, fn: () => void, on = false) => h('button', { class: 'ibtn' + (on ? ' on' : ''), title, html: icon(i, 16), onclick: fn });
    if (def.fields.some((f) => f.key === 'text')) bar.append(ib('text', 'Edit text', () => this.editText(cell, d)));
    bar.append(ib('gear', 'Settings (double-click the drawing)', () => this.drawingSettings(cell, d)),
      ib(d.locked ? 'lock' : 'unlock', 'Lock', () => { d.locked = !d.locked; ch(); this.onSelect(cell, d); }, !!d.locked),
      ib('copy', 'Clone (Ctrl+C, Ctrl+V)', () => this.cloneDrawing(cell, d)),
      ib('trash', 'Remove (Del)', () => cell.chart.deleteSelected()));
    cell.el.append(bar); this.dtb = bar;
    if (this.ws.dtbPos) requestAnimationFrame(() => { const b = cell.el.getBoundingClientRect(), r = bar.getBoundingClientRect(); if (r.width) { bar.style.left = clamp(this.ws.dtbPos!.x, 0, Math.max(0, b.width - r.width)) + 'px'; bar.style.top = clamp(this.ws.dtbPos!.y, 0, Math.max(0, b.height - r.height)) + 'px'; } });
  }
  cloneDrawing(cell: Cell, d: Drawing) {
    const c = cell.chart, n: Drawing = pure(d); n.id = uid();
    const dt = c.step * Math.max(2, Math.round(30 / c.bs)), m = c.main, dp = c.pOf(m, m.top + 20) - c.pOf(m, m.top + 40);
    n.points = n.points.map((p) => ({ t: p.t + dt, p: p.p + (c.s.invert ? -dp : dp) * -1 }));
    this.pushUndo(cell); c.drawings.push(n); c.select(n); this.afterDrawings();
  }
  async editText(cell: Cell, d: Drawing) {
    const t = await promptText('Text', d.style.text || '', { multiline: true });
    if (t == null) return;
    d.style.text = t; this.saveDrawings(); this.renderAll();
  }
  drawingSettings(cell: Cell, d: Drawing) {
    const def = toolDef(d.type)!, backup = pure(d), ch = () => { this.renderAll(); };
    const coords = h('div', { class: 'form' });
    if (d.points.length <= 4) d.points.forEach((p, i) => coords.append(h('label', { class: 'f-label' }, `Price ${i + 1}`), h('div', { class: 'f-ctl' }, h('input', { class: 'inp num', type: 'number', step: cell.info?.tickSize || 'any', value: +p.p.toFixed(cell.chart.dec + 2), oninput: (e: any) => { const n = parseFloat(e.target.value); if (!isNaN(n)) { p.p = n; ch(); } } }))));
    const tpls = this.tpl.tool[d.type] || {};
    const tplBtn: HTMLElement = h('button', { class: 'btn small', onclick: () => menu(tplBtn, [
      { label: 'Save as default for this tool', icon: 'star', onClick: () => { this.tpl.toolDefaults[d.type] = pure(d.style); this.saveTpl(); toast('Saved as default'); } },
      { label: 'Reset tool default', onClick: () => { delete this.tpl.toolDefaults[d.type]; this.saveTpl(); toast('Default reset'); } },
      { label: 'Save as template…', icon: 'plus', onClick: async () => { const n = await promptText('Template name'); if (!n) return; (this.tpl.tool[d.type] ||= {})[n] = pure(d.style); this.saveTpl(); toast('Template saved'); } },
      Object.keys(tpls).length ? { title: 'Apply template' } : null,
      ...Object.keys(tpls).map((n): MenuItem => ({ label: n, onClick: () => { d.style = { ...d.style, ...pure(tpls[n]) }; ch(); win.close(); this.drawingSettings(cell, d); } })),
    ], { keep: true }) }, 'Templates ▾');
    let ok = false;
    this.pushUndo(cell);
    const isPos = d.type === 'long' || d.type === 'short';
    let content: HTMLElement;
    if (isPos) {
      const tabsEl = h('div', { class: 'cs-tabs' }), bodyEl = h('div');
      let tab = 'Inputs';
      const drawTab = () => { tabsEl.replaceChildren(...['Inputs', 'Style'].map((n) => h('button', { class: 'tr-tab' + (n === tab ? ' on' : ''), onclick: () => { tab = n; drawTab(); } }, n))); bodyEl.replaceChildren(tab === 'Inputs' ? this.positionInputs(cell, d, ch) : form(def.fields as FormField[], d.style, ch)); };
      drawTab();
      content = h('div', null, tabsEl, bodyEl, h('div', { class: 'tpl-row' }, tplBtn));
    } else content = h('div', null, form(def.fields as FormField[], d.style, ch), coords.children.length ? h('div', { class: 'f-section' }, 'Coordinates') : null, coords, h('div', { class: 'tpl-row' }, tplBtn));
    const win = dialog(def.name, content,
      [{ label: 'Cancel' }, { label: 'OK', primary: true, onClick: () => { ok = true; } }], { width: 420, onClose: () => { if (!ok) { d.style = backup.style; d.points = backup.points; } this.saveDrawings(); this.renderAll(); if (cell.chart.selected === d) this.onSelect(cell, d); } });
  }

  /** Inputs of a long / short position drawing: account, risk, size, entry, target and stop (ticks and price stay in step). */
  private positionInputs(cell: Cell, d: Drawing, ch: () => void): HTMLElement {
    const P = d.points, st = d.style, tick = cell.info?.tickSize || 0.01, pv = cell.info?.pointValue || 1, dec = cell.chart.dec, k = d.type === 'long' ? 1 : -1;
    for (const [key, val] of Object.entries({ account: 25000, risk: 200, riskUnit: 'USD', autoQty: false, qty: 1 })) if (st[key] == null) st[key] = val;
    const r = (p: number) => +(Math.round(p / tick) * tick).toFixed(dec + 2);
    const ticksOf = (i: number) => Math.round(Math.abs(P[i].p - P[0].p) / tick);
    const num = (value: number, step: number | string, on: (n: number) => void, min?: number): HTMLInputElement => { const el: HTMLInputElement = h('input', { class: 'inp num', type: 'number', step, min, value, oninput: () => { const n = parseFloat(el.value); if (!isNaN(n)) { on(n); sync(el); } } }); return el; };
    const usd = (v: number) => '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const account = num(st.account, 100, (n) => (st.account = Math.max(0, n)), 0);
    const risk = num(st.risk, 'any', (n) => (st.risk = Math.max(0, n)), 0);
    const unit = h('select', { class: 'inp', style: { width: '74px' }, onchange: () => { st.riskUnit = unit.value; sync(); } }, ['USD', '%'].map((u) => h('option', { value: u, selected: st.riskUnit === u }, u)));
    const qty = num(st.qty, 1, (n) => (st.qty = Math.max(1, Math.round(n))), 1);
    const auto = h('input', { type: 'checkbox', checked: !!st.autoQty, onchange: () => { st.autoQty = auto.checked; sync(); } });
    const entry = num(r(P[0].p), tick, (n) => { const t = ticksOf(2), s = ticksOf(1); P[0].p = n; P[3].p = n; P[2].p = r(n + k * t * tick); P[1].p = r(n - k * s * tick); });
    const tpT = num(ticksOf(2), 1, (n) => (P[2].p = r(P[0].p + k * Math.max(1, Math.round(n)) * tick)), 1);
    const tpP = num(r(P[2].p), tick, (n) => (P[2].p = n));
    const slT = num(ticksOf(1), 1, (n) => (P[1].p = r(P[0].p - k * Math.max(1, Math.round(n)) * tick)), 1);
    const slP = num(r(P[1].p), tick, (n) => (P[1].p = n));
    const summary = h('div', { class: 'pos-sum' });
    const sync = (skip?: HTMLElement) => {
      const set = (el: HTMLInputElement, v: number) => { if (el !== skip) el.value = String(v); };
      set(tpT, ticksOf(2)); set(tpP, r(P[2].p)); set(slT, ticksOf(1)); set(slP, r(P[1].p)); set(entry, r(P[0].p));
      const stopDist = Math.abs(P[1].p - P[0].p), q = positionQty(st, stopDist, pv), riskUsd = stopDist * pv * q, rewUsd = Math.abs(P[2].p - P[0].p) * pv * q;
      qty.disabled = !!st.autoQty; if (st.autoQty) qty.value = String(q);
      const pct = (v: number) => (st.account > 0 ? ` (${((v / st.account) * 100).toFixed(2)}% of account)` : '');
      const wrong = (P[2].p - P[0].p) * k <= 0 || (P[0].p - P[1].p) * k <= 0;
      const budget = st.riskUnit === '%' ? (st.account * st.risk) / 100 : st.risk, over = st.autoQty && stopDist * pv > budget;
      const lines: (HTMLElement | null)[] = [
        h('div', null, 'Contracts ', h('b', null, String(q)), st.autoQty ? ' (from your risk)' : ''),
        h('div', null, 'If stopped ', h('b', { class: 'down' }, '\u2212' + usd(riskUsd)), pct(riskUsd)),
        h('div', null, 'If target hit ', h('b', { class: 'up' }, '+' + usd(rewUsd)), pct(rewUsd)),
        h('div', null, 'Reward / risk ', h('b', null, stopDist ? (Math.abs(P[2].p - P[0].p) / stopDist).toFixed(2) : '\u2014')),
        over ? h('div', { class: 'down' }, `One contract already risks ${usd(stopDist * pv)} at this stop, more than your ${usd(budget)} risk.`) : null,
        wrong ? h('div', { class: 'down' }, `For a ${d.type} position the target belongs ${k > 0 ? 'above' : 'below'} the entry and the stop ${k > 0 ? 'below' : 'above'} it.`) : null];
      summary.replaceChildren(...lines.filter((x): x is HTMLElement => !!x));
      ch();
    };
    const row = (label: string, ...ctl: HTMLElement[]) => [h('label', { class: 'f-label' }, label), h('div', { class: 'f-ctl pos-ctl' }, ...ctl)];
    const root = h('div', { class: 'form' },
      ...row('Account size', account), ...row('Risk', risk, unit),
      ...row('Contracts', qty), h('label', { class: 'f-check wide' }, auto, h('span', null, 'Size the position from the risk')),
      ...row('Entry price', entry),
      h('div', { class: 'f-section wide' }, 'Profit level'), ...row('Ticks', tpT), ...row('Price', tpP),
      h('div', { class: 'f-section wide' }, 'Stop level'), ...row('Ticks', slT), ...row('Price', slP),
      h('div', { class: 'wide' }, summary));
    sync();
    return root;
  }

  contextMenu(cell: Cell, ev: MouseEvent, at: { price: number; time: number; drawing: Drawing | null; onAxis: boolean }) {
    const c = cell.chart, s = cell.cfg.settings, d = at.drawing, price = +at.price.toFixed(c.dec);
    const tick = cell.info?.tickSize || 0; const snapped = tick ? +(Math.round(at.price / tick) * tick).toFixed(c.dec) : price;
    let items: (MenuItem | null)[];
    if (d) {
      const arr = c.drawings, k = arr.indexOf(d);
      items = [
        { label: 'Settings…', icon: 'gear', onClick: () => this.drawingSettings(cell, d) },
        { label: 'Clone', icon: 'copy', onClick: () => this.cloneDrawing(cell, d) },
        { label: d.locked ? 'Unlock' : 'Lock', icon: d.locked ? 'unlock' : 'lock', onClick: () => { d.locked = !d.locked; this.afterDrawings(); } },
        { label: 'Hide', icon: 'eyeoff', onClick: () => { d.hidden = true; c.select(null); this.afterDrawings(); } },
        { label: 'Bring to front', onClick: () => { arr.splice(k, 1); arr.push(d); this.afterDrawings(); } },
        { label: 'Send to back', onClick: () => { arr.splice(k, 1); arr.unshift(d); this.afterDrawings(); } },
        d.type === 'hline' || d.type === 'hray' ? { label: `Add alert at ${fmtNum(d.points[0].p, c.dec)}`, icon: 'bell', onClick: () => this.alertDialog(d.points[0].p) } : null,
        { sep: true }, { label: 'Remove', icon: 'trash', danger: true, hint: 'Del', onClick: () => c.deleteSelected() },
      ];
    } else if (at.onAxis) {
      const mode = (m: ChartSettings['scaleMode']) => () => { c.scales = {}; this.applySettings({ scaleMode: m }); };
      items = [
        s.autoScale ? { label: 'Auto-fit price scale', checked: c.scale('main').auto, onClick: () => { c.setAuto(!c.scale('main').auto); this.refreshBottom(); } } : { label: 'Fit price scale now', onClick: () => c.fitScale('main') },
        { label: 'Keep auto-fitting continuously', checked: s.autoScale, onClick: () => { this.applySettings({ autoScale: !s.autoScale }, true); for (const x of this.cells) x.chart.fitScale('main'); this.refreshBottom(); } },
        { sep: true }, { label: 'Regular', checked: s.scaleMode === 'linear', onClick: mode('linear') }, { label: 'Logarithmic', checked: s.scaleMode === 'log', onClick: mode('log') }, { label: 'Percent', checked: s.scaleMode === 'percent', onClick: mode('percent') },
        { sep: true }, { label: 'Invert scale', checked: s.invert, hint: 'Alt+I', onClick: () => this.applySettings({ invert: !s.invert }) },
        { label: 'Countdown to bar close', checked: s.countdown, onClick: () => this.applySettings({ countdown: !s.countdown }) },
        { label: 'Indicator value labels', checked: s.indLabels, onClick: () => this.applySettings({ indLabels: !s.indLabels }) },
      ];
    } else {
      items = [
        ...this.trade.menuItems(snapped, fmtNum(snapped, c.dec)),
        { label: 'Reset chart view', hint: 'Alt+R', onClick: () => { c.resetView(); this.refreshBottom(); } },
        { sep: true },
        { label: `Add alert at ${fmtNum(snapped, c.dec)}`, icon: 'bell', onClick: () => this.alertDialog(snapped) },
        { label: `Draw horizontal line at ${fmtNum(snapped, c.dec)}`, icon: 'hline', onClick: () => { this.pushUndo(cell); c.drawings.push({ id: uid(), type: 'hline', points: [{ t: at.time, p: snapped }], style: { ...pure(toolDef('hline')!.style), ...(this.tpl.toolDefaults.hline || {}) } }); this.afterDrawings(); } },
        { label: `Copy price ${fmtNum(snapped, c.dec)}`, icon: 'copy', onClick: () => navigator.clipboard?.writeText(String(snapped)) },
        this.clip ? { label: 'Paste drawing', hint: 'Ctrl+V', onClick: () => this.paste() } : null,
        { sep: true },
        { label: 'Session breaks', checked: s.sessionBreaks, onClick: () => this.applySettings({ sessionBreaks: !s.sessionBreaks }) },
        { label: 'High / low markers', checked: s.hiLoMarks, onClick: () => this.applySettings({ hiLoMarks: !s.hiLoMarks }) },
        { label: 'Remove all drawings', icon: 'trash', disabled: !c.drawings.length, onClick: () => { this.pushUndo(cell); c.drawings.length = 0; c.select(null); this.afterDrawings(); } },
        { label: 'Remove all indicators', icon: 'trash', disabled: !cell.cfg.indicators.length, onClick: () => { this.pushUndo(cell); cell.cfg.indicators.length = 0; c.invalidate(); this.save(); this.refreshSide(); } },
        { sep: true },
        { label: 'Split chart right', icon: 'splith', onClick: () => this.splitActive('h') }, { label: 'Split chart down', icon: 'splitv', onClick: () => this.splitActive('v') },
        this.cells.length > 1 ? { label: this.ws.max ? 'Restore all charts' : 'Maximise chart', icon: 'fullscreen', hint: 'Alt+Enter', onClick: () => this.toggleMax() } : null,
        this.cells.length > 1 ? { label: 'Close chart', icon: 'x', onClick: () => this.closeActive() } : null,
        { sep: true }, { label: 'Chart settings…', icon: 'gear', onClick: () => this.chartSettings() },
      ];
    }
    menu({ x: ev.clientX, y: ev.clientY }, items);
  }
  private paste() {
    if (!this.clip) return;
    const d: Drawing = pure(this.clip); d.id = uid();
    const c = this.chart, t0 = this.clip.points[0]?.t ?? 0, shift = c.tOfI(c.iOf(c.W * 0.6)) - t0;
    if (rootOf((this.clip as any).sym || '') !== this.cell.key || Math.abs(shift) < c.step * 3) d.points = d.points.map((p) => ({ t: p.t + c.step * 4, p: p.p }));
    delete (d as any).sym;
    this.pushUndo(); c.drawings.push(d); c.select(d); this.afterDrawings();
  }

  // ------------------------------------------------------------------ chart settings
  chartSettings(startTab = 'Candles') {
    const cell = this.cell, s = cell.cfg.settings, backup = clone(s), ui0 = clone(this.ws.ui);
    const TABS: Record<string, FormField[]> = {
      Candles: [
        { key: 'chartType', label: 'Chart type', type: 'select', options: CHART_TYPES },
        { key: '_a', label: 'Colours', type: 'section' },
        { key: 'up', label: 'Up body', type: 'color' }, { key: 'down', label: 'Down body', type: 'color' },
        { key: 'upBorder', label: 'Up border', type: 'color' }, { key: 'downBorder', label: 'Down border', type: 'color' },
        { key: 'upWick', label: 'Up wick', type: 'color' }, { key: 'downWick', label: 'Down wick', type: 'color' },
        { key: 'colorByPrev', label: 'Colour bars by previous close', type: 'bool' },
        { key: '_b', label: 'Shape', type: 'section' },
        { key: 'showBody', label: 'Body', type: 'bool' }, { key: 'showBorder', label: 'Borders', type: 'bool' }, { key: 'showWick', label: 'Wicks', type: 'bool' },
        { key: 'bodyWidth', label: 'Body width %', type: 'int', min: 10, max: 100 }, { key: 'bodyOpacity', label: 'Body opacity %', type: 'int', min: 5, max: 100 },
        { key: 'borderWidth', label: 'Border width', type: 'width' }, { key: 'wickWidth', label: 'Wick width', type: 'width' },
        { key: '_c', label: 'Line, area and baseline charts', type: 'section' },
        { key: 'lineColor', label: 'Line colour', type: 'color' }, { key: 'lineWidth', label: 'Line width', type: 'width' },
        { key: 'areaTop', label: 'Area top', type: 'color' }, { key: 'areaBottom', label: 'Area bottom', type: 'color' },
        { key: 'baseUp', label: 'Baseline above', type: 'color' }, { key: 'baseDown', label: 'Baseline below', type: 'color' }, { key: 'baseLevel', label: 'Baseline level %', type: 'int', min: 0, max: 100 },
      ],
      Lines: [
        { key: '_a', label: 'Last price', type: 'section' },
        { key: 'priceLine', label: 'Last price line', type: 'bool' }, { key: 'priceLabel', label: 'Last price label on scale', type: 'bool' }, { key: 'countdown', label: 'Countdown to bar close', type: 'bool' },
        { key: 'priceLineAuto', label: 'Colour follows the candle', type: 'bool' }, { key: 'priceLineColor', label: 'Fixed colour', type: 'color' },
        { key: 'priceLineDash', label: 'Line style', type: 'dash' }, { key: 'priceLineWidth', label: 'Line width', type: 'width' },
        { key: '_b', label: 'Reference lines (intraday)', type: 'section' },
        { key: 'prevCloseLine', label: 'Previous day close', type: 'bool' }, { key: 'prevCloseColor', label: 'Colour', type: 'color' },
        { key: 'dayHiLo', label: 'Today\'s high and low', type: 'bool' }, { key: 'dayHiLoColor', label: 'Colour', type: 'color' },
        { key: 'hiLoMarks', label: 'High / low markers of the visible range', type: 'bool' },
        { key: '_c', label: 'Trading', type: 'section' },
        { key: 'buyColor', label: 'Buy / long lines', type: 'color' }, { key: 'sellColor', label: 'Sell / short lines', type: 'color' },
      ],
      Scales: [
        { key: 'scaleMode', label: 'Price scale', type: 'select', options: [['linear', 'Regular'], ['log', 'Logarithmic'], ['percent', 'Percent']] }, { key: 'invert', label: 'Invert scale', type: 'bool' },
        { key: 'autoScale', label: 'Keep auto-fitting the price scale (off: fitted once, then it stays put)', type: 'bool' },
        { key: 'indLabels', label: 'Indicator value labels on scale', type: 'bool' },
        { key: 'marginTop', label: 'Top margin %', type: 'int', min: 0, max: 45 }, { key: 'marginBottom', label: 'Bottom margin %', type: 'int', min: 0, max: 45 }, { key: 'rightBars', label: 'Right margin (bars)', type: 'int', min: 0, max: 500 },
        { key: 'timezone', label: 'Time zone', type: 'select', options: TIMEZONES },
        { key: '_a', label: 'Text', type: 'section' },
        { key: 'font', label: 'Font', type: 'select', options: Object.entries(FONTS).map(([k, v]) => [k, v[0]] as [string, string]) }, { key: 'fontSize', label: 'Font size', type: 'int', min: 8, max: 20 },
        { key: 'text', label: 'Scale text', type: 'color' }, { key: 'axisLine', label: 'Scale and pane lines', type: 'color' },
      ],
      Canvas: [
        { key: 'bg', label: 'Background', type: 'color' }, { key: 'bgGradient', label: 'Gradient background', type: 'bool' }, { key: 'bg2', label: 'Gradient bottom', type: 'color' },
        { key: '_a', label: 'Grid', type: 'section' },
        { key: 'showGridV', label: 'Vertical grid', type: 'bool' }, { key: 'gridV', label: 'Vertical colour', type: 'color' },
        { key: 'showGridH', label: 'Horizontal grid', type: 'bool' }, { key: 'gridH', label: 'Horizontal colour', type: 'color' },
        { key: 'gridDash', label: 'Grid style', type: 'dash' }, { key: 'gridWidth', label: 'Grid width', type: 'width' },
        { key: '_b', label: 'Crosshair', type: 'section' },
        { key: 'crosshairMode', label: 'Lines', type: 'select', options: [['cross', 'Both'], ['vertical', 'Vertical only'], ['horizontal', 'Horizontal only'], ['none', 'Labels only']] },
        { key: 'crosshair', label: 'Colour', type: 'color' }, { key: 'crosshairDash', label: 'Style', type: 'dash' }, { key: 'crosshairWidth', label: 'Width', type: 'width' }, { key: 'crosshairLabel', label: 'Label background', type: 'color' },
        { key: '_c', label: 'Sessions', type: 'section' },
        { key: 'sessionBreaks', label: 'Session break lines', type: 'bool' }, { key: 'sessionColor', label: 'Break line colour', type: 'color' },
        { key: 'ethShade', label: 'Shade outside New York regular hours', type: 'bool' }, { key: 'ethColor', label: 'Shade colour', type: 'color' },
        { key: '_d', label: 'Watermark', type: 'section' },
        { key: 'watermark', label: 'Show watermark', type: 'bool' }, { key: 'watermarkColor', label: 'Colour', type: 'color' },
        { key: 'watermarkText', label: 'Custom text (empty = symbol)', type: 'text' }, { key: 'watermarkSize', label: 'Size %', type: 'int', min: 20, max: 200 }, { key: 'watermarkDesc', label: 'Show the symbol description', type: 'bool' },
      ],
      'Status line': [
        { key: 'legendOHLC', label: 'OHLC values', type: 'bool' }, { key: 'legendChange', label: 'Bar change', type: 'bool' }, { key: 'legendValues', label: 'Indicator values', type: 'bool' },
        { key: 'legendSize', label: 'Text size', type: 'int', min: 9, max: 18 },
      ],
    };
    const names = [...Object.keys(TABS), 'Themes', 'Interface'];
    let tab = names.includes(startTab) ? startTab : 'Candles', ok = false;
    const head = h('div', { class: 'cs-tabs' }), body = h('div', { class: 'cs-body' });
    const changed = (k?: string) => { if (k === 'scaleMode') cell.chart.scales = {}; if (k === 'autoScale') cell.chart.fitScale('main', false); cell.chart.render(); this.renderAll(); };
    const draw = () => {
      head.replaceChildren(...names.map((n) => h('button', { class: 'tr-tab' + (n === tab ? ' on' : ''), onclick: () => { tab = n; draw(); } }, n)));
      if (tab === 'Themes') {
        body.replaceChildren(h('div', { class: 'dlg-text' }, 'A theme changes colours only. Your candle shape, lines and other choices stay as they are.'),
          h('div', { class: 'cs-themes' }, THEMES.map(([name, t]) => h('button', { class: 'cs-theme', onclick: () => { Object.assign(s, clone(t)); changed(); toast(`Theme applied: ${name}`); } },
            h('span', { class: 'cs-prev', style: { background: t.bgGradient ? `linear-gradient(${t.bg}, ${t.bg2})` : t.bg } }, [[t.up, 30, 12], [t.down, 44, 20], [t.up, 26, 30], [t.up, 38, 16], [t.down, 30, 26]].map(([c, ht, top]) => h('i', { style: { background: c, height: ht + '%', marginTop: top + '%' } }))),
            h('b', null, name)))),
          h('button', { class: 'btn small', style: { marginTop: '12px' }, onclick: () => { const keep = { chartType: s.chartType, timezone: s.timezone, scaleMode: s.scaleMode }; Object.assign(s, clone(DARK), this.ws.theme === 'light' ? clone(LIGHT) : {}, keep); changed(); toast('All chart settings reset to defaults'); } }, 'Reset every chart setting to defaults'));
      } else if (tab === 'Interface') {
        const ui = this.ws.ui;
        body.replaceChildren(form([
          { key: 'accent', label: 'Accent colour (buttons, highlights)', type: 'color' },
          { key: 'compact', label: 'Compact toolbars', type: 'bool' },
        ], ui as any, () => this.applyUi()), h('button', { class: 'btn small', style: { marginTop: '12px' }, onclick: () => { this.ws.ui = defaultUi(); this.applyUi(); draw(); } }, 'Reset interface'));
      } else body.replaceChildren(form(TABS[tab], s as any, changed));
    };
    draw();
    dialog('Chart settings', h('div', null, head, body), [
      { label: 'Apply to all charts', left: true, onClick: () => { for (const c of this.cells) if (c !== cell) { Object.assign(c.cfg.settings, clone(s)); c.chart.render(); } toast('Applied to all charts'); return false; } },
      { label: 'Save as template…', left: true, onClick: () => { promptText('Template name').then((n) => { if (n) { this.tpl.chart[n] = clone(s); this.saveTpl(); toast('Chart template saved'); } }); return false; } },
      { label: 'Cancel' }, { label: 'OK', primary: true, onClick: () => { ok = true; } },
    ], { width: 560, onClose: () => { if (!ok) { Object.assign(s, backup); this.ws.ui = ui0; this.applyUi(); } cell.chart.render(); this.renderAll(); this.save(); this.refreshTop(); this.refreshBottom(); } });
  }
  /** Applies the interface preferences (accent colour, density). */
  applyUi() {
    const ui = this.ws.ui, st = document.documentElement.style, def = defaultUi();
    if (ui.accent && ui.accent !== def.accent) { st.setProperty('--accent', ui.accent); document.body.style.setProperty('--accent', ui.accent); } else { st.removeProperty('--accent'); document.body.style.removeProperty('--accent'); }
    document.body.classList.toggle('compact', !!ui.compact);
    this.left.classList.toggle('hidden', !!ui.hideLeft); this.bottom.classList.toggle('hidden', !!ui.hideBottom);
    for (const c of this.cells) c.chart.resize();
    this.save();
  }

  // ------------------------------------------------------------------ templates and layouts
  private templatesMenu(anchor: HTMLElement) {
    const del = (fn: () => void) => h('button', { class: 'ibtn', title: 'Delete', html: icon('x', 14), onclick: (e: Event) => { e.stopPropagation(); fn(); closePopups(); } });
    const c = this.cell;
    menu(anchor, [
      { title: 'Chart templates (colours and style)' },
      { label: 'Save current chart as template…', icon: 'plus', onClick: async () => { const n = await promptText('Chart template name'); if (n) { this.tpl.chart[n] = clone(c.cfg.settings); this.saveTpl(); toast('Chart template saved'); } } },
      ...Object.keys(this.tpl.chart).map((n): MenuItem => ({ label: n, onClick: () => { const tz = c.cfg.settings.timezone; this.applySettings({ ...clone(this.tpl.chart[n]), timezone: tz }); }, right: del(() => { delete this.tpl.chart[n]; this.saveTpl(); }) })),
      { sep: true }, { title: 'Indicator templates' },
      { label: 'Save indicator set…', icon: 'plus', disabled: !c.cfg.indicators.length, onClick: async () => { const n = await promptText('Indicator template name'); if (n) { this.tpl.ind[n] = pure(c.cfg.indicators); this.saveTpl(); toast('Indicator template saved'); } } },
      ...Object.keys(this.tpl.ind).map((n): MenuItem => ({ label: n, hint: this.tpl.ind[n].length + ' indicators', onClick: () => { this.pushUndo(); c.cfg.indicators.length = 0; c.cfg.indicators.push(...pure(this.tpl.ind[n]).map((i) => ({ ...i, id: uid() })).filter(repairIndicator)); c.chart.invalidate(); this.save(); this.refreshSide(); }, right: del(() => { delete this.tpl.ind[n]; this.saveTpl(); }) })),
      { sep: true },
      { label: 'Reset chart to default style', onClick: () => this.applySettings({ ...clone(DARK), ...(this.ws.theme === 'light' ? LIGHT : {}), timezone: c.cfg.settings.timezone }) },
      { sep: true },
      { label: 'Export all settings, drawings and journal', icon: 'download', onClick: () => download('trade4free-backup.json', JSON.stringify({ ws: pure(this.ws), tpl: pure(this.tpl), drawings: pure(this.dstore), alerts: this.alerts, journal: this.journal.data }, null, 1)) },
      { label: 'Import backup…', icon: 'upload', onClick: () => this.importBackup() },
    ]);
  }
  private importBackup() {
    const inp = h('input', { type: 'file', accept: '.json,application/json' });
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (!data.ws || !Array.isArray(data.ws.charts)) throw new Error('not a backup');
        if (!(await confirmBox('Import backup', 'This replaces your current layout, templates, drawings and alerts' + (data.journal ? ', and your journal.' : '.'), 'Import'))) return;
        store.set('ws', data.ws); store.set('tpl', data.tpl || {}); store.set('drawings', data.drawings || {}); store.set('alerts', data.alerts || []); if (data.journal) this.journal.replace(data.journal);
        this.save = (() => {}) as any; this.saveDrawings = (() => {}) as any; location.reload();
      } catch { toast('That file is not a trade4free backup', 'error'); }
    };
    inp.click();
  }
  private layoutMenu(anchor: HTMLElement) {
    const box = h('div', { class: 'laymenu' });
    const close = popup(anchor, box);
    box.append(h('div', { class: 'menu-title' }, 'Layout'), h('div', { class: 'lay-grid' }, LAYOUTS.map((l) =>
      h('button', { class: 'lay-btn' + (l.id === this.ws.layout ? ' on' : ''), title: l.name, onclick: () => { close(); this.setLayout(l.id); } }, h('div', { class: 'lay-mini' }, miniOf(l.spec))))));
    const sel = (n: number) => h('select', { class: 'inp mini' }, [1, 2, 3, 4].map((v) => h('option', { value: v, selected: v === n }, String(v))));
    const rowsSel = sel(2), colsSel = sel(3);
    box.append(h('div', { class: 'lay-custom' }, h('span', null, 'Custom grid'), rowsSel, h('span', null, 'rows ×'), colsSel, h('span', null, 'columns'), h('button', { class: 'btn small', onclick: () => { close(); this.setLayout('custom', gridSpec(+rowsSel.value, +colsSel.value)); } }, 'Apply')));
    const item = (label: string, ic2: string, fn: () => void, hint = '', disabled = false) => h('button', { class: 'menu-item', disabled, onclick: () => { close(); fn(); } }, h('span', { class: 'menu-ic', html: icon(ic2, 16) }), h('span', { class: 'menu-label' }, label), hint ? h('span', { class: 'menu-hint' }, hint) : null);
    box.append(h('div', { class: 'menu-title' }, 'Selected chart'),
      item('Split right', 'splith', () => this.splitActive('h')), item('Split down', 'splitv', () => this.splitActive('v')),
      item(this.ws.max ? 'Restore all charts' : 'Maximise', 'fullscreen', () => this.toggleMax(), 'Alt+Enter', this.cells.length < 2),
      item('Close chart', 'x', () => this.closeActive(), '', this.cells.length < 2),
      h('div', { class: 'muted pad' }, 'Drag the line between two charts to resize them; double-click it to even them out.'));
    box.append(h('div', { class: 'menu-title' }, 'Panels'));
    box.append(h('label', { class: 'f-check pad' }, h('input', { type: 'checkbox', checked: this.ws.favBar.show, onchange: (e: any) => { this.ws.favBar.show = e.target.checked; this.save(); this.refreshFav(); } }), h('span', null, 'Floating favourites toolbar')));
    for (const [k, label] of [['hideLeft', 'Drawing toolbar'], ['hideBottom', 'Bottom bar']] as const)
      box.append(h('label', { class: 'f-check pad' }, h('input', { type: 'checkbox', checked: !this.ws.ui[k], onchange: (e: any) => { this.ws.ui[k] = !e.target.checked; this.applyUi(); } }), h('span', null, label)));
    box.append(h('div', { class: 'menu-title' }, 'Sync across charts'));
    for (const [k, label] of [['symbol', 'Symbol'], ['interval', 'Timeframe'], ['crosshair', 'Crosshair'], ['time', 'Visible time range']] as const)
      box.append(h('label', { class: 'f-check pad' }, h('input', { type: 'checkbox', checked: this.ws.sync[k], onchange: (e: any) => { this.ws.sync[k] = e.target.checked; this.save(); } }), h('span', null, label)));
    box.append(h('div', { class: 'menu-title' }, 'Saved layouts'), h('button', { class: 'menu-item', onclick: async () => { close(); const n = await promptText('Layout name'); if (n) { this.tpl.layouts[n] = pure(this.ws); this.saveTpl(); toast('Layout saved'); } } }, h('span', { class: 'menu-ic', html: icon('plus', 16) }), h('span', { class: 'menu-label' }, 'Save current layout…')));
    for (const n of Object.keys(this.tpl.layouts)) box.append(h('button', { class: 'menu-item', onclick: () => { close(); const feed = this.ws.feed, wl = this.ws.watchlist; this.ws = { ...defaultWs(), ...pure(this.tpl.layouts[n]), feed, watchlist: wl }; this.stopReplay(); this.buildCells(); this.refreshTop(); this.refreshLeft(); this.refreshSide(); this.refreshBottom(); this.save(); } },
      h('span', { class: 'menu-ic' }), h('span', { class: 'menu-label' }, n), h('span', { class: 'ibtn', title: 'Delete', html: icon('x', 14), onclick: (e: Event) => { e.stopPropagation(); delete this.tpl.layouts[n]; this.saveTpl(); close(); } })));
  }

  /** Why a symbol that NinjaTrader knows has no candles: the data connection does not carry that market. Names the futures of the same market where there are any. */
  noData(info: SymbolInfo): string {
    const FUT: Record<string, string> = {
      XAUUSD: 'GC or MGC (gold futures)', XAGUSD: 'SI or SIL (silver futures)', XPTUSD: 'PL (platinum futures)', XCUUSD: 'HG or MHG (copper futures)',
      EURUSD: '6E or M6E', GBPUSD: '6B or M6B', USDJPY: '6J', AUDUSD: '6A or M6A', USDCAD: '6C', USDCHF: '6S', NZDUSD: '6N',
      BTCUSD: 'MBT or BTC (bitcoin futures)', ETHUSD: 'MET or ETH (ether futures)',
      NAS100: 'NQ or MNQ', US100: 'NQ or MNQ', USTEC: 'NQ or MNQ', SPX500: 'ES or MES', US500: 'ES or MES', US30: 'YM or MYM', US2000: 'RTY or M2K', USOIL: 'CL or MCL', WTI: 'CL or MCL', UKOIL: 'BZ', NATGAS: 'NG',
    };
    const sym = info.symbol.toUpperCase(), n = this.feeds.ninja, conn = n.conns.filter((c) => c.status === 'Connected').map((c) => c.name).join(', ');
    if (this.feeds.isDemo) return 'No data';
    const alt = FUT[sym.replace(/[^A-Z0-9]/g, '')];
    const NL = String.fromCharCode(10);
    return `No candles for ${info.symbol}.` + NL + (conn ? `Your NinjaTrader connection (${conn}) does not send data for this market.` : 'No NinjaTrader data connection is connected.') + (alt ? NL + `Try ${alt} instead.` : info.type && info.type !== 'future' ? NL + 'A futures connection only carries futures.' : '');
  }

  // ------------------------------------------------------------------ backtest account
  backtestDialog() {
    const bt = this.trade.bt, body = h('div', { class: 'dlg-text bt' }), state = h('div', { class: 'ct-state' });
    const money = (v: number) => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const parseComm = (text: string) => { const out: Record<string, number> = {}; for (const part of text.split(/[,;\n]+/)) { const m = /^\s*([A-Za-z0-9]+)\s*[=: ]\s*\$?(\d+(?:\.\d+)?)\s*$/.exec(part); if (m) out[m[1].toUpperCase()] = +m[2]; } return out; };
    const v: Record<string, any> = { ...bt.cfg, commText: Object.keys(bt.cfg.commBy).map((k) => k + ' ' + bt.cfg.commBy[k]).join(', ') };
    const draw = () => {
      const a = bt.accounts[0], st = bt.status;
      state.className = 'ct-state' + (st.failed || st.paused ? ' bad' : '');
      state.replaceChildren(
        h('b', null, st.failed ? 'Failed: ' + st.failed.toLowerCase() : st.paused ? 'Paused: daily loss limit reached' : 'Balance ' + money(a.netliq)),
        h('span', null, `Result since the last reset: ${money(st.net)}, after ${money(st.commPaid)} commission on ${st.fills} fill${st.fills === 1 ? '' : 's'}.` + (st.floor != null ? ` The account fails below ${money(st.floor)}.` : '')));
    };
    const fields: FormField[] = [
      { key: '_a', label: 'Account', type: 'section' },
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'balance', label: 'Starting balance ($)', type: 'number', min: 100, step: 1000 },
      { key: '_c', label: 'Costs', type: 'section' },
      { key: 'comm', label: 'Commission and fees per contract, per side ($)', type: 'number', min: 0, step: 0.01 },
      { key: 'commText', label: 'Different for some symbols (symbol and dollars, comma between)', type: 'textarea' },
      { key: 'slip', label: 'Slippage on market and stop orders (ticks)', type: 'int', min: 0, max: 50 },
      { key: '_f', label: 'Fills', type: 'section' },
      { key: 'limitThrough', label: 'A limit order fills only when price trades one tick through it (a touch is not enough)', type: 'bool' },
      { key: 'both', label: 'One candle reaches both stop loss and take profit', type: 'select', options: [['stop', 'Stop loss first (cautious)'], ['candle', 'Follow the candle (up candle: low first)'], ['target', 'Take profit first']] },
      { key: '_r', label: 'Account rules, as at a prop firm (0 = off)', type: 'section' },
      { key: 'maxQty', label: 'Largest position (contracts)', type: 'int', min: 0, max: 500 },
      { key: 'dailyLoss', label: 'Daily loss limit ($): pauses trading until the next day', type: 'number', min: 0, step: 100 },
      { key: 'dd', label: 'Maximum drawdown ($): fails the account', type: 'number', min: 0, step: 100 },
      { key: 'ddType', label: 'The drawdown is measured from', type: 'select', options: [['trailing', 'The highest balance, open profit included (trailing)'], ['eod', 'The highest end-of-day balance'], ['static', 'The starting balance (fixed)']] },
      { key: 'ddLock', label: 'A trailing drawdown stops rising once it reaches the starting balance', type: 'bool' },
      { key: 'target', label: 'Profit target ($): tells you when it is reached', type: 'number', min: 0, step: 100 },
    ];
    const f = form(fields, v, (k, val) => {
      if (k === 'commText') bt.setCfg({ commBy: parseComm(String(val)) });
      else if (k === 'name') bt.setCfg({ name: String(val).trim() || 'Backtest' });
      else bt.setCfg({ [k]: val } as any);
      // A new starting balance applies at once while the account has not traded yet; otherwise at the next reset.
      if (k === 'balance' && !bt.status.fills && !bt.busy) bt.reset();
      draw(); this.trade.build();
    });
    draw();
    // Where the backtest starts: the active chart, at a date and time of your choosing.
    const cell = this.cell, local = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const cur = this.btOn ? this.btT : store.get<number>('btStart', 0) || Date.now() - 7 * 86400000;
    const when = h('input', { class: 'inp', type: 'datetime-local', value: local(cur), max: local(Date.now()), title: 'In the time zone of this computer' }) as HTMLInputElement;
    const start = () => { const t = new Date(when.value).getTime(); if (!isFinite(t)) { toast('Choose a start date and time.', 'error'); return false; } this.replayGoto(t); return true; };
    const session = h('div', { class: 'form' },
      h('div', { class: 'f-section wide' }, 'Session'),
      h('label', { class: 'f-label' }, this.btOn ? 'Active chart' : 'Starts on'), h('div', { class: 'f-ctl' }, h('b', null, `${cell.info?.symbol || cell.cfg.symbol}, ${tfLabel(cell.tf)} chart`)),
      h('label', { class: 'f-label' }, this.btOn ? 'Jump to date and time' : 'Start at date and time'), h('div', { class: 'f-ctl' }, when));
    body.append(state, session, f, h('p', { class: 'muted' }, 'Every chart in the layout follows the backtest, and you can change symbol, timeframe and layout while it runs; the active chart sets the size of a step. Minute charts reach back several years, second charts some months. This account only exists in a backtest. Its orders are filled from the replayed candles and never reach NinjaTrader. Its trades are kept in the journal under this name, apart from your real trades. A candle shows only its open, high, low and close, so fills inside one candle are an estimate: one-minute candles give the most exact results.'));
    dialog(this.btOn ? 'Backtest settings' : 'Backtest', body, [
      { label: 'Reset account', danger: true, left: true, onClick: () => {
        const n = this.journal.count(bt.cfg.name);
        confirmBox('Reset the backtest account', `The balance goes back to ${money(bt.cfg.balance)}, open positions and orders are removed` + (n ? `, and the ${n} recorded fill${n === 1 ? '' : 's'} of this account are deleted from the journal.` : '.') + ' Your real trades are not touched.', 'Reset').then((ok) => { if (!ok) return; this.journal.removeAccount(bt.cfg.name); bt.reset(); draw(); this.trade.build(); toast('Backtest account reset.'); });
        return false;
      } },
      this.btOn ? { label: 'End backtest', onClick: () => this.stopReplay() } : { label: 'Cancel' },
      this.btOn ? { label: 'Close' } : null,
      { label: this.btOn ? 'Jump to date' : 'Start backtest', primary: true, onClick: start }].filter(Boolean) as DialogButton[], { width: 580 });
  }

  // ------------------------------------------------------------------ replay
  toggleReplay() {
    const c = this.chart;
    if (c.replayOn || c.replayPicking) { const wasBt = this.btOn; this.stopReplay(); if (!wasBt) return; }
    if (c.bars.length < 10) return;
    c.replayPicking = true; c.render(); toast('Click the bar where the replay should start'); this.refreshReplay(); this.refreshTop();
  }
  stopReplay() {
    clearInterval(this.replayTimer); this.replayTimer = null;
    this.trade?.bt.end(); this.btOn = false; this.btT = 0;
    for (const f of this.btFine.values()) f.sub?.unsubscribe();
    this.btFine.clear(); this.btView.clear(); this.btInfo.clear(); this.btFed.clear();
    for (const c of this.cells) if (c.chart.replayOn || c.chart.replayPicking) c.chart.replayStop();
    this.refreshReplay(); this.refreshTop(); this.trade?.build();
  }
  /** One candle forward: in a backtest every chart moves with the clock, in a plain replay just this chart. */
  replayAdvance(): boolean {
    if (this.btOn) return this.btStep();
    const c = this.chart;
    if (!c.replayOn || !c.replayStep()) return false;
    this.replayNote();
    return true;
  }
  private replayNote() {
    const c = this.chart, zone = this.cell.cfg.settings.timezone || 'local';
    this.replayInfo.textContent = this.btOn ? fmtDateTime(this.btT, zone, false) : c.replayPicking ? 'Click a bar to start' : c.bars.length ? fmtDateTime(c.bars[c.bars.length - 1].t, zone, false) : '';
  }

  // ------------------------------------------------------------------ backtest session
  // One clock (btT). Every chart in the layout shows its candles up to the clock; a candle that has not finished by then is
  // built from one-minute candles, so nothing of the future shows. The active chart sets the size of a step.
  private btCan(tf: Timeframe) { return tf.unit === 'second' || tf.unit === 'minute'; }
  /** Starts a backtest at a date and time (or moves a running one there, which closes what is open). */
  async replayGoto(t: number) {
    const cell = this.cell;
    if (!(t > 0)) return;
    if (!cell.sub || !cell.sub.range) { toast('A backtest needs NinjaTrader data. Connect NinjaTrader first.', 'error', 8000); return; }
    if (!this.btCan(cell.tf)) { toast('A backtest runs on second, minute and hour charts. Change the timeframe of the active chart first.', 'error', 8000); return; }
    if (t > Date.now()) { toast('That date is in the future.', 'error'); return; }
    this.stopReplay();
    this.btOn = true; this.btT = Math.floor(t / 60000) * 60000; store.set('btStart', t);
    for (const c of this.cells) this.btAttach(c);
    this.refreshReplay(); this.refreshTop(); this.trade.build();
  }
  /** Puts a chart on the backtest clock. Called for every chart when the backtest starts, and again whenever a chart has loaded
   *  another symbol or timeframe: its live candles are put aside and the stretch around the clock is loaded instead. */
  btAttach(cell: Cell) {
    if (!this.btOn) return;
    const c = cell.chart, v = { state: 'loading' as 'loading' | 'ready' | 'failed', count: 0, partial: false };
    this.btView.set(cell, v); cell.ended = false;
    if (!cell.info || !cell.sub) return; // still loading its live candles: called again when they arrive
    if (!this.btCan(cell.tf) || !cell.sub.range) { v.state = 'failed'; c.replayHold('This timeframe cannot be shown during a backtest. Choose a second, minute or hour timeframe.'); return; }
    c.replayHold(`Loading ${cell.info.symbol} ${tfLabel(cell.tf)} at the backtest date…`);
    this.btInfo.set(cell.info.symbol, cell.info);
    this.btLoad(cell, v);
  }
  private async btLoad(cell: Cell, v: { state: 'loading' | 'ready' | 'failed'; count: number; partial: boolean }) {
    const c = cell.chart, sub = cell.sub!, info = cell.info!;
    let bars: Bar[] | null = null, past = 0;
    // A weekend or holiday just before the date leaves too little to look back on, so widen once.
    for (const k of [1, 4]) {
      bars = await sub.range!(this.btT - cell.span(2500) * k, this.btT + cell.span(1500));
      if (!this.btOn || cell.sub !== sub || this.btView.get(cell) !== v) return;
      past = bars ? bars.filter((b) => b.t < this.btT).length : 0;
      if (past >= 200) break;
    }
    if (!bars || past < 2) {
      v.state = 'failed';
      const msg = `NinjaTrader has no ${tfLabel(cell.tf)} candles of ${info.symbol} for this date. Second charts reach back some months, minute charts several years.`;
      c.replayHold(msg); if (cell === this.cell) toast(msg, 'error', 10000);
      return;
    }
    c.replayWindow(bars, 1);
    v.state = 'ready';
    this.btFineNeed(info.symbol);
    this.btShow(cell);
    // The account needs a price for a symbol it has not seen yet.
    if (!this.btFed.has(info.symbol) && c.bars.length) { this.trade.bt.feed(info, c.bars[c.bars.length - 1], true); this.btFed.set(info.symbol, this.btT); }
    this.replayNote(); this.trade.update();
  }
  /** Shows a chart as it stood at the backtest clock. */
  btShow(cell: Cell) {
    const v = this.btView.get(cell), c = cell.chart;
    if (!this.btOn || !v || v.state !== 'ready' || !c.windowed || !cell.info) return;
    const T = this.btT, a = c.all, step = tfMs(cell.tf);
    let lo = 0, hi = a.length - 1, p = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m].t < T) { p = m; lo = m + 1; } else hi = m - 1; }
    if (p < 1) return;
    const end = Math.min(a[p].t + step, p + 1 < a.length ? a[p + 1].t : Infinity);
    let count = p + 1, last: Bar | undefined;
    v.partial = false;
    if (end > T) {
      // This candle has not finished by the clock: show only what one-minute candles say had happened in it so far.
      const seen = step > 60000 ? this.btFineGet(cell.info.symbol, a[p].t, T) : null;
      if (seen && seen.length) {
        last = { t: a[p].t, o: seen[0].o, h: -Infinity, l: Infinity, c: seen[seen.length - 1].c, v: 0 };
        for (const b of seen) { if (b.h > last.h) last.h = b.h; if (b.l < last.l) last.l = b.l; last.v += b.v; }
        v.partial = true;
      } else count = p;
    }
    v.count = count; c.replayShow(count, last);
    if (a.length - p < 300 && !cell.ended) cell.extend().then((ok) => { if (!ok && !cell.extending && a.length - v.count < 2) cell.ended = true; });
  }
  /** The one-minute candles of a symbol that lie wholly inside a time span; null while they are not loaded. */
  private btFineGet(symbol: string, from: number, to: number): Bar[] | null {
    const f = this.btFine.get(symbol);
    if (!f || !f.bars.length || f.from > from || f.to < to) return null;
    return f.bars.filter((b) => b.t >= from && b.t + 60000 <= to);
  }
  /** Makes sure the one-minute candles of a symbol are loaded around the clock, and some days ahead of it. */
  private btFineNeed(symbol: string) {
    const day = 86400000, T = this.btT;
    let f = this.btFine.get(symbol);
    const ask = (e: NonNullable<typeof f>, from: number, to: number, merge: boolean) => {
      if (!e.sub || !e.sub.range) { e.failed = true; e.loading = false; return; }
      e.loading = true;
      e.sub.range(from, to).then((b) => {
        if (this.btFine.get(symbol) !== e) return;
        e.loading = false;
        if (!b) { e.failed = true; return; }
        if (merge && e.bars.length) { const last = e.bars[e.bars.length - 1].t; for (const x of b) if (x.t > last) e.bars.push(x); e.to = to; }
        else { e.bars = b; e.from = from; e.to = to; }
        e.failed = false;
        for (const c of this.cells) if (c.info?.symbol === symbol) this.btShow(c);
      });
    };
    if (!f) {
      const e = { sub: null as Subscription | null, bars: [] as Bar[], from: 0, to: 0, loading: true, failed: false };
      this.btFine.set(symbol, e);
      let asked = false;
      e.sub = this.feeds.active.subscribe(symbol, { unit: 'minute', n: 1 }, {
        onHistory: () => { if (asked || this.btFine.get(symbol) !== e) return; asked = true; ask(e, this.btT - 2 * day, this.btT + 4 * day, false); },
        onBar: () => {}, onError: () => { e.failed = true; e.loading = false; },
      });
      return;
    }
    if (f.loading) return;
    if (T < f.from + day / 2 || T > f.to) ask(f, T - 2 * day, T + 4 * day, false);
    else if (T > f.to - day) ask(f, f.to - day, f.to + 5 * day, true);
  }
  /** One step of the backtest: the clock moves to the end of the active chart's next candle, the account sees what happened
   *  in between (one-minute candles where there are any), and every chart is redrawn at the new clock. */
  private btStep(): boolean {
    const d = this.cell, v = this.btView.get(d), c = d.chart, bt = this.trade.bt;
    if (!v || v.state === 'loading') return true; // the active chart is still loading: wait, keep playing
    if (v.state !== 'ready' || !d.info) return false;
    const a = c.all, step = tfMs(d.tf), T = this.btT, sym = d.info.symbol;
    const idx = v.partial ? v.count - 1 : v.count;
    if (idx >= a.length) { if (d.ended) return false; d.extend().then((ok) => { if (!ok) d.ended = true; }); return true; }
    let T2 = Math.min(a[idx].t + step, idx + 1 < a.length ? a[idx + 1].t : Infinity);
    if (!(T2 > T)) T2 = T + step;
    const fedTo = this.btFed.get(sym) ?? T, f = this.btFine.get(sym);
    const fine = step >= 60000 ? this.btFineGet(sym, fedTo, T2) : null, whole = !v.partial && a[idx].t >= fedTo;
    // Part of this candle has been seen already and its one-minute candles are still on their way: wait for them.
    if (!fine && !whole && !(f && f.failed)) { this.btFineNeed(sym); return true; }
    this.btT = T2;
    let fed = false;
    if (fine && fine.length) { for (const b of fine) bt.feed(d.info, b, false); fed = true; }
    else if (whole) { bt.feed(d.info, a[idx], false); fed = true; }
    this.btFed.set(sym, T2);
    for (const [s2, info] of this.btInfo) {
      if (s2 === sym) continue;
      const fb = this.btFineGet(s2, this.btFed.get(s2) ?? T, T2);
      if (fb && fb.length) { for (const b of fb) bt.feed(info, b, false); this.btFed.set(s2, fb[fb.length - 1].t + 60000); }
    }
    for (const cell of this.cells) this.btShow(cell);
    // No candle reached the account for the active symbol (a quiet minute): at least keep its price in step with the chart.
    if (!fed && c.bars.length) bt.feed(d.info, c.bars[c.bars.length - 1], true);
    for (const s2 of this.btInfo.keys()) this.btFineNeed(s2);
    this.replayNote();
    return true;
  }
  refreshReplay() {
    const c = this.chart, on = this.btOn || c.replayOn || c.replayPicking;
    this.replayBar.classList.toggle('hidden', !on);
    if (!on) { clearInterval(this.replayTimer); this.replayTimer = null; return; }
    const playing = !!this.replayTimer;
    const play = () => { if (this.replayTimer) { clearInterval(this.replayTimer); this.replayTimer = null; } else if (c.replayOn || this.btOn) this.replayTimer = setInterval(() => { if (!this.replayAdvance()) { clearInterval(this.replayTimer); this.replayTimer = null; this.refreshReplay(); } }, 1000 / this.replaySpeed); this.refreshReplay(); };
    const controls = [
      h('button', { class: 'ibtn', title: playing ? 'Pause' : 'Play', disabled: !(c.replayOn || this.btOn), html: icon(playing ? 'pause' : 'play', 16), onclick: play }),
      h('button', { class: 'ibtn', title: 'Forward one bar (→)', disabled: !(c.replayOn || this.btOn), html: icon('step', 16), onclick: () => this.replayAdvance() }),
      h('select', { class: 'inp mini', title: 'Speed', onchange: (e: any) => { this.replaySpeed = +e.target.value; if (this.replayTimer) { play(); play(); } } }, [0.5, 1, 2, 5, 10, 25].map((n) => h('option', { value: n, selected: n === this.replaySpeed }, n + ' bars/s'))),
      this.replayInfo];
    if (this.btOn) this.replayBar.replaceChildren(
      h('b', null, 'Backtest'), ...controls,
      h('div', { class: 'grow' }),
      this.ws.trade.open ? '' : h('button', { class: 'btn small', title: 'Open the trading panel to place backtest orders', onclick: () => this.trade.toggle() }, 'Trade'),
      h('button', { class: 'btn small', title: 'Start date, balance, commissions, slippage and rules', onclick: () => this.backtestDialog() }, 'Backtest settings'),
      h('button', { class: 'btn small', onclick: () => this.stopReplay() }, 'End backtest'));
    else this.replayBar.replaceChildren(
      h('b', null, 'Replay'),
      h('button', { class: 'btn small', onclick: () => { clearInterval(this.replayTimer); this.replayTimer = null; c.replayStop(); c.replayPicking = true; c.render(); this.refreshReplay(); } }, 'Pick bar'),
      ...controls,
      h('button', { class: 'btn small', onclick: () => this.stopReplay() }, 'Exit'));
    this.replayNote();
    this.refreshTop();
  }

  // ------------------------------------------------------------------ export
  async screenshot(copy: boolean) {
    const c = this.cell, canvas = c.chart.toCanvas();
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    if (copy) { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Image copied'); } catch { toast('Copy is blocked by the browser, downloading instead', 'error'); download(`trade4free-${c.key}.png`, blob); } }
    else download(`trade4free-${c.key}-${tfLabel(c.tf)}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.png`, blob);
  }
  exportCsv() {
    const c = this.cell;
    const rows = ['time,open,high,low,close,volume', ...c.chart.bars.map((b) => `${new Date(b.t).toISOString()},${b.o},${b.h},${b.l},${b.c},${b.v}`)];
    download(`${c.key}-${tfLabel(c.tf)}.csv`, rows.join('\n'), 'text/csv');
  }

  // ------------------------------------------------------------------ keyboard
  private onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('.dlg-back')) return;
    const c = this.chart, k = e.key, ctrl = e.ctrlKey || e.metaKey;
    const done = () => e.preventDefault();
    if (e.altKey && k === 'Enter') { this.toggleMax(); return done(); }
    if (k === 'Escape') { if (c.replayPicking) this.stopReplay(); else c.cancel(); return done(); }
    if (k === 'Delete' || (k === 'Backspace' && c.selected)) { c.deleteSelected(); return done(); }
    if (k === 'Enter' && c.draft) { c.finishDraft(); return done(); }
    if (ctrl && k.toLowerCase() === 'z') { e.shiftKey ? this.doRedo() : this.doUndo(); return done(); }
    if (ctrl && k.toLowerCase() === 'y') { this.doRedo(); return done(); }
    if (ctrl && k.toLowerCase() === 'c' && c.selected) { this.clip = pure(c.selected); (this.clip as any).sym = this.cell.key; toast('Drawing copied'); return done(); }
    if (ctrl && k.toLowerCase() === 'v' && this.clip) { this.paste(); return done(); }
    if (ctrl) return;
    if (e.altKey) {
      const map: Record<string, () => void> = {
        t: () => this.setTool('trend'), h: () => this.setTool('hline'), v: () => this.setTool('vline'), c: () => this.setTool('cross'), f: () => this.setTool('fib'), j: () => this.setTool('hray'),
        r: () => { c.resetView(); this.refreshBottom(); }, i: () => this.applySettings({ invert: !c.s.invert }), l: () => { c.scales = {}; this.applySettings({ scaleMode: c.s.scaleMode === 'log' ? 'linear' : 'log' }); },
        a: () => this.alertDialog(), s: () => this.screenshot(false),
      };
      const fn = map[k.toLowerCase()]; if (fn) { fn(); done(); }
      return;
    }
    if (k === 'ArrowLeft') { c.scroll(e.shiftKey ? -20 : -3); return done(); }
    if (k === 'ArrowRight') { if (c.replayOn) this.replayAdvance(); else c.scroll(e.shiftKey ? 20 : 3); return done(); }
    if (k === 'ArrowUp' || k === '+' || k === '=') { c.zoom(1.2); return done(); }
    if (k === 'ArrowDown' || k === '-') { c.zoom(1 / 1.2); return done(); }
    if (k === 'End') { c.goLive(); return done(); }
    if (k === '/') { this.indicatorsDialog(); return done(); }
    if (/^[0-9]$/.test(k)) { this.tfPrompt(k); return done(); }
    if (/^[a-zA-Z]$/.test(k)) { this.symbolSearch(k.toUpperCase()); return done(); }
  }
  private tfPrompt(first: string) {
    const input = h('input', { class: 'inp big', value: first });
    const hint = h('div', { class: 'muted' }, 'Enter to apply. Examples: 5, 90s, 2h, 1D, 1W, 500t');
    const box = h('div', { class: 'tfprompt' }, h('div', { class: 'menu-title' }, 'Change timeframe'), input, hint);
    const close = popup({ x: innerWidth / 2 - 130, y: innerHeight / 3 }, box);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const tf = parseTf(input.value); if (tf) { close(); this.setTf(tf); } else { hint.textContent = 'Not a valid timeframe'; } } });
    setTimeout(() => { input.focus(); input.setSelectionRange(1, 1); }, 10);
  }
}

let audio: AudioContext | null = null;
function primeAudio() { try { audio = audio || new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch { /* no audio */ } }
function beep() {
  try {
    audio = audio || new AudioContext();
    for (const [i, f] of [880, 1320].entries()) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.16;
      o.frequency.value = f; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.32);
    }
  } catch { /* audio not available */ }
}
