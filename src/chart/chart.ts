import { Alert, Bar, SymbolInfo, Timeframe, isIntraday, tfLabel, tfMs } from '../types';
import { clamp, decimalsFor, fmtCompact, fmtCountdown, fmtDateTime, fmtNum, MONTHS, niceStep, tradingDay, tzOffset, withAlpha } from '../util';
import { IndicatorInstance, indicatorDef, indicatorTitle } from './indicators';
import { Drawing, DPoint, DView, XY, drawProfile, newDrawing, toolDef, volumeProfile } from './drawings';
import { icon } from '../ui/icons';

export type ChartType = 'candles' | 'hollow' | 'heikin' | 'bars' | 'line' | 'markers' | 'step' | 'area' | 'baseline' | 'columns' | 'hilo';
export const CHART_TYPES: [ChartType, string][] = [['candles', 'Candles'], ['hollow', 'Hollow candles'], ['heikin', 'Heikin Ashi'], ['bars', 'Bars'], ['line', 'Line'], ['markers', 'Line with markers'], ['step', 'Step line'], ['area', 'Area'], ['baseline', 'Baseline'], ['columns', 'Columns'], ['hilo', 'High-low']];

export interface ChartSettings {
  chartType: ChartType;
  bg: string; bgGradient: boolean; bg2: string;
  gridV: string; gridH: string; showGridV: boolean; showGridH: boolean;
  text: string; axisLine: string; fontSize: number;
  crosshair: string; crosshairDash: number;
  up: string; down: string; upBorder: string; downBorder: string; upWick: string; downWick: string;
  showBody: boolean; showBorder: boolean; showWick: boolean; colorByPrev: boolean;
  lineColor: string; lineWidth: number; areaTop: string; areaBottom: string;
  baseUp: string; baseDown: string; baseLevel: number;
  priceLine: boolean; priceLabel: boolean; countdown: boolean; hiLoMarks: boolean;
  sessionBreaks: boolean; sessionColor: string;
  watermark: boolean; watermarkColor: string;
  scaleMode: 'linear' | 'log' | 'percent'; invert: boolean;
  marginTop: number; marginBottom: number; rightBars: number;
  timezone: string;
  legendOHLC: boolean; legendChange: boolean; legendValues: boolean; indLabels: boolean;
  bodyWidth: number; wickWidth: number; borderWidth: number; bodyOpacity: number;
  priceLineAuto: boolean; priceLineColor: string; priceLineDash: number; priceLineWidth: number;
  prevCloseLine: boolean; prevCloseColor: string; dayHiLo: boolean; dayHiLoColor: string;
  font: string; gridDash: number; gridWidth: number;
  crosshairMode: 'cross' | 'vertical' | 'horizontal' | 'none'; crosshairWidth: number; crosshairLabel: string;
  watermarkText: string; watermarkSize: number; watermarkDesc: boolean;
  ethShade: boolean; ethColor: string;
  legendSize: number; buyColor: string; sellColor: string;
  /** true: the price scale keeps re-fitting to the visible bars. false: it is fitted once and then stays where you put it. */
  autoScale: boolean;
}
export const DARK: ChartSettings = {
  chartType: 'candles',
  bg: '#0e1116', bgGradient: false, bg2: '#151a23',
  gridV: 'rgba(255,255,255,0.045)', gridH: 'rgba(255,255,255,0.045)', showGridV: true, showGridH: true,
  text: '#a3acbd', axisLine: 'rgba(255,255,255,0.10)', fontSize: 11,
  crosshair: '#7d8698', crosshairDash: 1,
  up: '#2ebd85', down: '#f6465d', upBorder: '#2ebd85', downBorder: '#f6465d', upWick: '#2ebd85', downWick: '#f6465d',
  showBody: true, showBorder: true, showWick: true, colorByPrev: false,
  lineColor: '#4c9dff', lineWidth: 2, areaTop: 'rgba(76,157,255,0.35)', areaBottom: 'rgba(76,157,255,0.02)',
  baseUp: '#2ebd85', baseDown: '#f6465d', baseLevel: 50,
  priceLine: true, priceLabel: true, countdown: true, hiLoMarks: false,
  sessionBreaks: false, sessionColor: 'rgba(76,157,255,0.35)',
  watermark: true, watermarkColor: 'rgba(255,255,255,0.045)',
  scaleMode: 'linear', invert: false,
  marginTop: 10, marginBottom: 8, rightBars: 10,
  timezone: 'local',
  legendOHLC: true, legendChange: true, legendValues: true, indLabels: false,
  bodyWidth: 74, wickWidth: 1, borderWidth: 1, bodyOpacity: 100,
  priceLineAuto: true, priceLineColor: '#f5b83d', priceLineDash: 2, priceLineWidth: 1,
  prevCloseLine: false, prevCloseColor: '#8a93a6', dayHiLo: false, dayHiLoColor: '#8a93a6',
  font: 'sans', gridDash: 0, gridWidth: 1,
  crosshairMode: 'cross', crosshairWidth: 1, crosshairLabel: '#3a4254',
  watermarkText: '', watermarkSize: 100, watermarkDesc: true,
  ethShade: false, ethColor: 'rgba(76,157,255,0.07)',
  legendSize: 12, buyColor: '#1f9d6f', sellColor: '#d6455a',
  autoScale: false,
};
/** Colour themes: each changes colours only, never behaviour. */
export const THEMES: [string, Partial<ChartSettings>][] = [
  ['Default dark', { bg: '#0e1116', bg2: '#151a23', bgGradient: false, gridV: 'rgba(255,255,255,0.045)', gridH: 'rgba(255,255,255,0.045)', text: '#a3acbd', axisLine: 'rgba(255,255,255,0.10)', crosshair: '#7d8698', watermarkColor: 'rgba(255,255,255,0.045)', up: '#2ebd85', down: '#f6465d', upBorder: '#2ebd85', downBorder: '#f6465d', upWick: '#2ebd85', downWick: '#f6465d' }],
  ['Classic teal / red', { bg: '#131722', bg2: '#131722', bgGradient: false, gridV: 'rgba(240,243,250,0.06)', gridH: 'rgba(240,243,250,0.06)', text: '#b2b5be', axisLine: 'rgba(240,243,250,0.12)', crosshair: '#9598a1', watermarkColor: 'rgba(240,243,250,0.05)', up: '#26a69a', down: '#ef5350', upBorder: '#26a69a', downBorder: '#ef5350', upWick: '#26a69a', downWick: '#ef5350' }],
  ['Midnight blue', { bg: '#0a1024', bg2: '#131c3d', bgGradient: true, gridV: 'rgba(120,150,255,0.07)', gridH: 'rgba(120,150,255,0.07)', text: '#9fb0d8', axisLine: 'rgba(120,150,255,0.18)', crosshair: '#8ea2d6', watermarkColor: 'rgba(120,150,255,0.07)', up: '#3ddc97', down: '#ff5c7a', upBorder: '#3ddc97', downBorder: '#ff5c7a', upWick: '#3ddc97', downWick: '#ff5c7a' }],
  ['Blue / red', { bg: '#0e1116', bg2: '#151a23', bgGradient: false, gridV: 'rgba(255,255,255,0.045)', gridH: 'rgba(255,255,255,0.045)', text: '#a3acbd', axisLine: 'rgba(255,255,255,0.10)', crosshair: '#7d8698', watermarkColor: 'rgba(255,255,255,0.045)', up: '#2f7cff', down: '#f23645', upBorder: '#2f7cff', downBorder: '#f23645', upWick: '#2f7cff', downWick: '#f23645' }],
  ['Black and white', { bg: '#000000', bg2: '#000000', bgGradient: false, gridV: 'rgba(255,255,255,0.06)', gridH: 'rgba(255,255,255,0.06)', text: '#b5b5b5', axisLine: 'rgba(255,255,255,0.16)', crosshair: '#9a9a9a', watermarkColor: 'rgba(255,255,255,0.05)', up: '#ffffff', down: '#5f6672', upBorder: '#ffffff', downBorder: '#8b93a1', upWick: '#ffffff', downWick: '#8b93a1' }],
  ['High contrast', { bg: '#000000', bg2: '#000000', bgGradient: false, gridV: 'rgba(255,255,255,0.10)', gridH: 'rgba(255,255,255,0.10)', text: '#ffffff', axisLine: 'rgba(255,255,255,0.35)', crosshair: '#ffffff', watermarkColor: 'rgba(255,255,255,0.06)', up: '#00e676', down: '#ff3d3d', upBorder: '#00e676', downBorder: '#ff3d3d', upWick: '#00e676', downWick: '#ff3d3d' }],
  ['Light', { bg: '#ffffff', bg2: '#eef2f8', bgGradient: false, gridV: 'rgba(15,23,42,0.06)', gridH: 'rgba(15,23,42,0.06)', text: '#4a5364', axisLine: 'rgba(15,23,42,0.14)', crosshair: '#6b7385', watermarkColor: 'rgba(15,23,42,0.05)', up: '#12a06b', down: '#e23c52', upBorder: '#12a06b', downBorder: '#e23c52', upWick: '#12a06b', downWick: '#e23c52' }],
  ['Paper', { bg: '#f6f1e5', bg2: '#ece4d2', bgGradient: true, gridV: 'rgba(80,60,30,0.08)', gridH: 'rgba(80,60,30,0.08)', text: '#5c5142', axisLine: 'rgba(80,60,30,0.2)', crosshair: '#7a6c58', watermarkColor: 'rgba(80,60,30,0.06)', up: '#2b7a4b', down: '#b8402f', upBorder: '#1f5c38', downBorder: '#8f2f22', upWick: '#1f5c38', downWick: '#8f2f22' }],
];
export const FONTS: Record<string, [string, string]> = {
  sans: ['Sans (default)', `"Inter", "Segoe UI", system-ui, -apple-system, sans-serif`],
  mono: ['Monospace', `"JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace`],
  narrow: ['Condensed', `"Roboto Condensed", "Arial Narrow", "Segoe UI", sans-serif`],
  serif: ['Serif', `Georgia, "Times New Roman", serif`],
};
export const LIGHT: Partial<ChartSettings> = {
  bg: '#ffffff', bg2: '#eef2f8', gridV: 'rgba(15,23,42,0.06)', gridH: 'rgba(15,23,42,0.06)', text: '#4a5364', axisLine: 'rgba(15,23,42,0.14)',
  crosshair: '#6b7385', watermarkColor: 'rgba(15,23,42,0.05)', up: '#12a06b', down: '#e23c52', upBorder: '#12a06b', downBorder: '#e23c52', upWick: '#12a06b', downWick: '#e23c52',
};

export interface TradeLine { key: string; price: number; color: string; text: string; drag: boolean; dash?: boolean }
export interface TradeMark { t: number; price: number; buy: boolean; link?: { t: number; price: number; win: boolean } }
export interface ChartCallbacks {
  /** Journal fills to mark on the chart; a link draws entry-to-exit. */
  getTradeMarks?(): TradeMark[];
  getTradeLines?(): TradeLine[];
  onTradeLineMove?(key: string, price: number): void;
  onTradeLineClose?(key: string): void;
  onChange?(what: 'drawings' | 'indicators' | 'settings' | 'view'): void;
  onBeforeChange?(): void;
  onSelect?(d: Drawing | null): void;
  onNeedMore?(): void;
  onCrosshair?(t: number | null): void;
  onRange?(tLeft: number, tRight: number): void;
  onContext?(ev: MouseEvent, at: { price: number; time: number; drawing: Drawing | null; onAxis: boolean }): void;
  onIndicator?(inst: IndicatorInstance, action: 'settings' | 'remove' | 'toggle'): void;
  onToolDone?(): void;
  onActivate?(): void;
  onReplayPick?(index: number): void;
  onEditText?(d: Drawing): void;
  onDrawingSettings?(d: Drawing): void;
  onSymbolClick?(): void;
  getAlerts?(): Alert[];
  getToolDefaults?(tool: string): Record<string, any> | undefined;
  isDemo?(): boolean;
  /** Candles of a second symbol on this chart's timeframe, for indicators that compare two markets. */
  getAuxBars?(symbol: string): Bar[] | null;
}

interface Pane { id: string; top: number; h: number; lo: number; hi: number; log: boolean; inst?: IndicatorInstance }
interface Scale { auto: boolean; lo: number; hi: number }

const DAY = 86400000;
const p2 = (n: number) => (n < 10 ? '0' + n : '' + n);
const DASH = [[], [5, 4], [2, 3]];

export class Chart {
  el: HTMLElement; base: HTMLCanvasElement; over: HTMLCanvasElement; ctx: CanvasRenderingContext2D; octx: CanvasRenderingContext2D; legend: HTMLElement;
  cb: ChartCallbacks = {};
  s: ChartSettings;
  all: Bar[] = []; bars: Bar[] = []; private src: Bar[] = []; private srcVer = -1;
  info: SymbolInfo = { symbol: '', description: '', exchange: '', type: '', tickSize: 0.01, pointValue: 1 };
  tf: Timeframe = { unit: 'minute', n: 5 };
  indicators: IndicatorInstance[] = [];
  drawings: Drawing[] = [];
  paneWeights: Record<string, number> = {};
  scales: Record<string, Scale> = {};
  bs = 8; ro = 10;
  cssW = 0; cssH = 0; W = 0; axisW = 64; timeH = 26; dpr = 1;
  panes: Pane[] = [];
  dataVer = 0; dec = 2; step = 60000;
  tool = 'cursor'; draft: Drawing | null = null; measure: Drawing | null = null; selected: Drawing | null = null; hover: Drawing | null = null;
  magnet = false; stay = false; hideDrawings = false; lockDrawings = false;
  replayOn = false; replayPicking = false;
  /** Replay of a loaded stretch of the past: the live candles wait here and keep updating until the replay ends. */
  private liveAll: Bar[] | null = null;
  get windowed() { return !!this.liveAll; }
  status = 'Loading…';
  extT: number | null = null;
  private mouse = { x: -1, y: -1, in: false };
  /** Ctrl flips the magnet; remembered from the last pointer event so the preview matches the click. */
  private ctrl = false;
  /** Where the magnet put the point last time (screen position), for the small ring that shows it. */
  private snapAt: { x: number; y: number } | null = null;
  private drag: any = null;
  // touch: fingers on the chart, the long-press timer, and a crosshair left standing after a long press
  private touches = new Map<number, { x: number; y: number }>();
  private hold: any = 0; private pinned = false; private lastTouch = 0;
  private dirty = false; private legendKey = ''; private volMax = 0; private from = 0; private to = -1;
  private ro_: ResizeObserver;
  private moreAsked = 0;
  private tHits: { key: string; x0: number; x1: number; xc: number; y: number; drag: boolean; price: number }[] = [];

  constructor(parent: HTMLElement, settings: ChartSettings) {
    this.s = settings;
    this.el = document.createElement('div'); this.el.className = 'chart'; this.el.tabIndex = -1;
    this.base = document.createElement('canvas'); this.over = document.createElement('canvas'); this.over.className = 'chart-over';
    this.legend = document.createElement('div'); this.legend.className = 'legend';
    this.el.append(this.base, this.over, this.legend);
    parent.append(this.el);
    this.ctx = this.base.getContext('2d')!; this.octx = this.over.getContext('2d')!;
    this.ro_ = new ResizeObserver(() => this.resize()); this.ro_.observe(this.el);
    const o = this.over;
    o.addEventListener('pointerdown', (e) => this.onDown(e));
    o.addEventListener('pointermove', (e) => this.onMove(e));
    o.addEventListener('pointerup', (e) => this.onUp(e));
    o.addEventListener('pointercancel', (e) => this.onUp(e));
    o.addEventListener('pointerleave', () => { if (this.pinned) return; this.mouse.in = false; this.cb.onCrosshair?.(null); this.renderOver(); this.updateLegend(); });
    o.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    o.addEventListener('dblclick', (e) => this.onDbl(e));
    o.addEventListener('contextmenu', (e) => this.onCtx(e));
    this.legend.addEventListener('click', (e) => this.onLegendClick(e));
    this.legend.addEventListener('pointerdown', () => this.cb.onActivate?.());
    this.resize();
  }
  destroy() { this.ro_.disconnect(); this.el.remove(); }

  // ------------------------------------------------------------------ data
  setData(bars: Bar[], info: SymbolInfo, tf: Timeframe, keepView = false) {
    this.all = bars; this.bars = bars; this.replayOn = false; this.liveAll = null; this.info = info; this.tf = tf;
    this.dec = decimalsFor(info.tickSize); this.status = bars.length ? '' : 'No data';
    this.calcStep(); this.dataVer++;
    if (!keepView) { this.ro = this.s.rightBars; this.scales = {}; this.selected = null; this.draft = null; this.measure = null; this.cb.onSelect?.(null); }
    this.moreAsked = 0;
    this.render();
  }
  private calcStep() {
    const n = this.bars.length, ms = tfMs(this.tf);
    this.step = ms || (n > 1 ? Math.max(1, (this.bars[n - 1].t - this.bars[0].t) / (n - 1)) : 60000);
  }
  updateBar(bar: Bar, isNew: boolean) {
    const a = this.liveAll || this.all, n = a.length;
    // Second and minute bars have stable open times, so match on time: live ticks may open a bar before the feed confirms it.
    if (n && (this.tf.unit === 'second' || this.tf.unit === 'minute')) {
      if (bar.t > a[n - 1].t) isNew = true;
      else {
        // An older candle: replace it, or put it in its place when the chart never had it (data paused for a few minutes and
        // a live tick opened a newer candle first). Without this the candles in between would be lost and leave a gap.
        let k = n - 1; while (k >= 0 && k > n - 3000 && a[k].t > bar.t) k--;
        if (k >= 0 && a[k].t === bar.t) a[k] = bar;
        else if (k > n - 3000) { a.splice(k + 1, 0, bar); if (!this.replayOn && this.ro < -0.5) this.ro -= 1; }
        isNew = false;
        if (bar.t < a[a.length - 1].t) { if (!this.replayOn) { this.dataVer++; this.render(); } return; }
      }
    }
    if (isNew || !n) { a.push(bar); if (!this.replayOn && this.ro < -0.5) this.ro -= 1; }
    else a[n - 1] = bar;
    if (!this.replayOn) { this.dataVer++; this.render(); }
  }
  prepend(older: Bar[]) {
    if (!older.length) return;
    const first = this.all.length ? this.all[0].t : Infinity;
    older = older.filter((b) => b.t < first);
    if (!older.length) return;
    this.all = older.concat(this.all);
    this.bars = this.replayOn ? older.concat(this.bars) : this.all;
    this.dataVer++; this.render();
  }
  /** Says why the chart is empty (only shown while there are no candles). */
  note(status: string) { this.status = status; this.render(); }
  clear(status: string) { this.replayOn = false; this.replayPicking = false; this.liveAll = null; this.all = []; this.bars = []; this.status = status; this.dataVer++; this.render(); }

  // ------------------------------------------------------------------ replay
  replayStart(idx: number) { this.replayOn = true; this.replayPicking = false; this.bars = this.all.slice(0, clamp(idx, 1, this.all.length - 1) + 1); this.ro = Math.max(this.ro, this.s.rightBars); this.dataVer++; this.render(); }
  replayStep(): boolean { if (!this.replayOn || this.bars.length >= this.all.length) return false; this.bars.push(this.all[this.bars.length]); this.dataVer++; this.render(); return true; }
  replayStop() {
    this.replayOn = false; this.replayPicking = false;
    if (this.liveAll) { this.all = this.liveAll; this.liveAll = null; this.ro = this.s.rightBars; this.scales = {}; }
    this.bars = this.all; this.dataVer++; this.render();
  }
  /** Replays a stretch of the past that was loaded for it (`bars`), starting at `idx`. The live candles come back when the replay stops. */
  replayWindow(bars: Bar[], idx: number) {
    if (!this.liveAll) this.liveAll = this.all;
    this.all = bars; this.ro = this.s.rightBars; this.scales = {};
    this.replayStart(idx);
  }
  /** Backtest: puts the live candles aside and shows a message until the stretch around the backtest clock is loaded. */
  replayHold(status: string) {
    if (!this.liveAll) this.liveAll = this.all;
    this.all = []; this.bars = []; this.replayOn = true; this.replayPicking = false; this.status = status; this.dataVer++; this.render();
  }
  /** Backtest: shows the first `count` loaded candles; `last` stands in for the newest one while that candle is unfinished. */
  replayShow(count: number, last?: Bar) {
    if (!this.replayOn) return;
    count = clamp(count, 0, this.all.length);
    this.bars = this.all.slice(0, count);
    if (last && count) this.bars[count - 1] = last;
    this.status = ''; this.dataVer++; this.render();
  }
  /** Replaces the newest replayed candle (an unfinished candle that has now finished). */
  replayPatch(bar: Bar) { const n = this.bars.length; if (!this.replayOn || !n) return; this.bars[n - 1] = bar; this.all[n - 1] = bar; this.dataVer++; this.render(); }
  /** More candles after the end of the replayed stretch. */
  appendWindow(bars: Bar[]) {
    if (!this.liveAll || !this.all.length) return;
    const last = this.all[this.all.length - 1].t;
    for (const b of bars) if (b.t > last) this.all.push(b);
  }

  // ------------------------------------------------------------------ coordinates
  xOf(i: number) { return this.W - (this.bars.length - 1 + this.ro - i + 0.5) * this.bs; }
  iOf(x: number) { return this.bars.length - 1 + this.ro + 0.5 - (this.W - x) / this.bs; }
  tOfI(i: number): number {
    const b = this.bars, n = b.length;
    if (!n) return Date.now();
    if (i <= 0) return b[0].t + i * this.step;
    if (i >= n - 1) return b[n - 1].t + (i - (n - 1)) * this.step;
    const k = Math.floor(i);
    return b[k].t + (b[k + 1].t - b[k].t) * (i - k);
  }
  iOfT(t: number): number {
    const b = this.bars, n = b.length;
    if (!n) return 0;
    if (t >= b[n - 1].t) return n - 1 + (t - b[n - 1].t) / this.step;
    if (t <= b[0].t) return (t - b[0].t) / this.step;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m].t <= t) lo = m; else hi = m; }
    const d = b[hi].t - b[lo].t;
    return lo + (d > 0 ? (t - b[lo].t) / d : 0);
  }
  yOf(p: Pane, v: number) {
    const t = p.log ? Math.log(Math.max(v, 1e-12)) : v;
    const f = (t - p.lo) / (p.hi - p.lo);
    return p.top + (p.id === 'main' && this.s.invert ? f : 1 - f) * p.h;
  }
  pOf(p: Pane, y: number) {
    let f = (y - p.top) / p.h;
    if (!(p.id === 'main' && this.s.invert)) f = 1 - f;
    const t = p.lo + f * (p.hi - p.lo);
    return p.log ? Math.exp(t) : t;
  }
  paneAt(y: number): Pane | null { for (const p of this.panes) if (y >= p.top && y < p.top + p.h) return p; return null; }
  get main(): Pane { return this.panes[0]; }
  fmtP(v: number) { return fmtNum(v, this.dec); }
  get font() { return (FONTS[this.s.font] || FONTS.sans)[1]; }
  private get daily() { return !isIntraday(this.tf); }
  fmtT(t: number) { return fmtDateTime(t, this.s.timezone, this.daily, this.tf.unit === 'second' || this.tf.unit === 'tick'); }
  private fmtPane(p: Pane, v: number) {
    if (!p.inst) return this.fmtP(v);
    const d = indicatorDef(p.inst.type)!;
    return d.compact ? fmtCompact(v) : fmtNum(v, d.precision ?? this.dec);
  }
  view(ctx = this.ctx): DView {
    const m = this.main;
    return {
      ctx, W: this.W, top: m.top, H: m.h, bars: this.bars, info: this.info, tf: this.tf,
      x: (t) => this.xOf(this.iOfT(t)), y: (p) => this.yOf(m, p), tOf: (x) => this.tOfI(this.iOf(x)), pOf: (y) => this.pOf(m, y),
      iOfT: (t) => this.iOfT(t), xOfI: (i) => this.xOf(i), fmtP: (p) => this.fmtP(p), fmtT: (t) => this.fmtT(t),
      text: this.s.text, bg: this.s.bg, font: this.font, fontSize: this.s.fontSize,
      aux: (sym) => this.cb.getAuxBars?.(sym) ?? null,
    };
  }

  // ------------------------------------------------------------------ view control
  private clampView() {
    this.bs = clamp(this.bs, 0.4, 240);
    const n = this.bars.length, vis = this.W / this.bs;
    this.ro = clamp(this.ro, -(n - 1) + Math.min(5, vis * 0.2), Math.max(vis - 3, 3));
  }
  zoom(f: number, x = this.W - this.ro * this.bs) {
    const i0 = this.iOf(x);
    this.bs = clamp(this.bs * f, 0.4, 240);
    this.ro = i0 - (this.bars.length - 1) - 0.5 + (this.W - x) / this.bs;
    this.clampView(); this.viewChanged();
  }
  scroll(barsN: number) { this.ro -= barsN; this.clampView(); this.viewChanged(); }
  private viewChanged() { this.render(); const a = this.tOfI(this.iOf(0)), b = this.tOfI(this.iOf(this.W)); this.cb.onRange?.(a, b); }
  resetView() { this.bs = 8; this.ro = this.s.rightBars; this.scales = {}; this.render(); }
  goLive() { this.ro = this.s.rightBars; this.render(); }
  setRange(tFrom: number, tTo: number, silent = false) {
    const a = this.iOfT(tFrom), b = this.iOfT(tTo);
    if (!(b > a)) return;
    this.bs = clamp(this.W / (b - a), 0.4, 240);
    this.ro = b - (this.bars.length - 1) - 0.5;
    this.clampView();
    if (silent) this.render(); else this.viewChanged();
  }
  /** Show the last `ms` of data (0 = everything loaded). */
  showLast(ms: number) {
    const n = this.bars.length; if (!n) return;
    const tTo = this.bars[n - 1].t, tFrom = ms ? Math.max(this.bars[0].t, tTo - ms) : this.bars[0].t;
    const a = this.iOfT(tFrom), b = n - 1 + 3;
    this.bs = clamp(this.W / Math.max(5, b - a), 0.4, 240); this.ro = 3; this.fitScale('main', false);
    this.clampView(); this.viewChanged();
  }
  /** Indicator panes always follow their data; the price pane only does when continuous auto-fit is switched on. A new scale (hi = lo) is fitted once on the next draw. */
  scale(id: string): Scale { return this.scales[id] || (this.scales[id] = { auto: id !== 'main' || this.s.autoScale, lo: 0, hi: 0 }); }
  /** Fits a scale to the visible bars: continuously when allowed, otherwise just this once. */
  fitScale(id = 'main', draw = true) { const sc = this.scale(id); if (id !== 'main' || this.s.autoScale) sc.auto = true; else { sc.auto = false; sc.lo = sc.hi = 0; } if (draw) this.render(); }
  /** With continuous auto-fit off, widens the price scale just enough to show these prices (ignores ones far away). */
  reveal(prices: number[]) {
    const m = this.panes[0]; if (!m || this.s.autoScale || !this.bars.length) return;
    const sc = this.scale('main'); if (sc.auto || !(sc.hi > sc.lo)) return;
    const log = this.s.scaleMode === 'log', r = sc.hi - sc.lo; let lo = sc.lo, hi = sc.hi;
    for (const price of prices) {
      if (!(price > 0)) continue;
      const v = log ? Math.log(price) : price;
      if (v > sc.hi + 3 * r || v < sc.lo - 3 * r) continue;
      if (v > hi - r * 0.04) hi = v + r * 0.08;
      if (v < lo + r * 0.04) lo = v - r * 0.08;
    }
    if (lo !== sc.lo || hi !== sc.hi) { sc.lo = lo; sc.hi = hi; this.render(); }
  }
  setAuto(on: boolean) { if (on) this.fitScale('main'); else { this.scale('main').auto = false; this.render(); } }

  // ------------------------------------------------------------------ rendering
  resize() {
    const r = this.el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.cssW = Math.floor(r.width); this.cssH = Math.floor(r.height); this.dpr = window.devicePixelRatio || 1;
    for (const c of [this.base, this.over]) { c.width = Math.round(this.cssW * this.dpr); c.height = Math.round(this.cssH * this.dpr); c.style.width = this.cssW + 'px'; c.style.height = this.cssH + 'px'; }
    this.draw();
  }
  render() { if (this.dirty) return; this.dirty = true; requestAnimationFrame(() => { this.dirty = false; this.draw(); }); }

  private layout() {
    const ids: { id: string; inst?: IndicatorInstance }[] = [{ id: 'main' }];
    for (const i of this.indicators) { const d = indicatorDef(i.type); if (d && !d.overlay) ids.push({ id: i.id, inst: i }); }
    const H = this.cssH - this.timeH;
    let total = 0; const w = ids.map((x) => { const v = this.paneWeights[x.id] ?? (x.id === 'main' ? 3.4 : 1); total += v; return v; });
    let y = 0;
    this.panes = ids.map((x, k) => { const h = k === ids.length - 1 ? H - y : Math.round((H * w[k]) / total); const p: Pane = { id: x.id, inst: x.inst, top: y, h, lo: 0, hi: 1, log: x.id === 'main' && this.s.scaleMode === 'log' }; y += h; return p; });
    this.W = this.cssW - this.axisW;
  }
  private calcIndicators() {
    for (const inst of this.indicators) {
      if (inst._ver === this.dataVer && inst._out) continue;
      const def = indicatorDef(inst.type); if (!def) continue;
      try { inst._out = def.calc(this.bars, inst.inputs, { tf: this.tf }); } catch (e) { inst._out = {}; console.warn('indicator', inst.type, e); }
      inst._ver = this.dataVer;
    }
  }
  /** Comparison data arrived or gained a candle: indicators that use it are recalculated. */
  auxChanged() { this.dataVer++; this.render(); }
  invalidate(inst?: IndicatorInstance) { if (inst) inst._ver = -1; else for (const i of this.indicators) i._ver = -1; this.legendKey = ''; this.render(); }

  private heikin(): Bar[] {
    const b = this.bars, out: Bar[] = new Array(b.length);
    for (let i = 0; i < b.length; i++) {
      const x = b[i], c = (x.o + x.h + x.l + x.c) / 4, o = i ? (out[i - 1].o + out[i - 1].c) / 2 : (x.o + x.c) / 2;
      out[i] = { t: x.t, o, h: Math.max(x.h, o, c), l: Math.min(x.l, o, c), c, v: x.v };
    }
    return out;
  }

  private computeScales(from: number, to: number) {
    const s = this.s, b = this.src;
    for (const p of this.panes) {
      const sc = this.scale(p.id);
      if (sc.auto || !(sc.hi > sc.lo)) {
        let lo = Infinity, hi = -Infinity;
        if (p.id === 'main') {
          const closeOnly = ['line', 'markers', 'step', 'area', 'baseline', 'columns'].includes(s.chartType);
          for (let i = from; i <= to; i++) { const x = b[i]; const h = closeOnly ? x.c : x.h, l = closeOnly ? x.c : x.l; if (h > hi) hi = h; if (l < lo) lo = l; }
          // Keep positions, orders and the order preview in view, unless they are far from the visible prices.
          const tl = hi >= lo ? this.cb.getTradeLines?.() : null;
          if (tl && tl.length) { const r = Math.max(hi - lo, Math.abs(hi) * 0.0005); let h2 = hi, l2 = lo; for (const t of tl) { const v = t.price; if (v > hi + 3 * r || v < lo - 3 * r) continue; if (v > h2) h2 = v; if (v < l2) l2 = v; } hi = h2; lo = l2; }
        } else if (p.inst && p.inst._out) {
          const def = indicatorDef(p.inst.type)!;
          for (const pl of def.plots) {
            if (!p.inst.styles[pl.key]?.visible) continue;
            const a = p.inst._out[pl.key]; if (!a) continue;
            for (let i = from; i <= to && i < a.length; i++) { const v = a[i]; if (v === v) { if (v > hi) hi = v; if (v < lo) lo = v; } }
            if (pl.type === 'hist' || pl.type === 'columns') { if (0 > hi) hi = 0; if (0 < lo) lo = 0; }
          }
          for (const l of p.inst.levels) if (l.visible) { if (l.value > hi) hi = l.value; if (l.value < lo) lo = l.value; }
        }
        if (!(hi >= lo) || !isFinite(lo)) { lo = 0; hi = 1; }
        if (p.log) { lo = Math.log(Math.max(lo, 1e-12)); hi = Math.log(Math.max(hi, 1e-12)); }
        if (hi === lo) { const pad = Math.abs(hi) * 0.01 || 1; hi += pad; lo -= pad; }
        const r = hi - lo, mt = p.id === 'main' ? s.marginTop / 100 : 0.12, mb = p.id === 'main' ? s.marginBottom / 100 : 0.12;
        const inv = p.id === 'main' && s.invert;
        sc.lo = lo - r * (inv ? mt : mb); sc.hi = hi + r * (inv ? mb : mt);
      }
      p.lo = sc.lo; p.hi = sc.hi;
    }
  }

  private priceTicks(p: Pane): { v: number; label: string }[] {
    const out: { v: number; label: string }[] = [], gap = Math.max(30, this.s.fontSize * 3.6), n = Math.max(2, Math.floor(p.h / gap));
    if (p.log) {
      const seen = new Set<string>();
      for (let k = 0; k <= n; k++) { const raw = Math.exp(p.lo + ((p.hi - p.lo) * k) / n), st = niceStep(raw * 0.01); const v = Math.round(raw / st) * st, key = v.toPrecision(8); if (!seen.has(key)) { seen.add(key); out.push({ v, label: this.fmtP(v) }); } }
      return out;
    }
    if (p.id === 'main' && this.s.scaleMode === 'percent' && this.from <= this.to) {
      const base = this.src[this.from].c, pl = (p.lo / base - 1) * 100, ph = (p.hi / base - 1) * 100, st = niceStep((ph - pl) / n);
      for (let v = Math.ceil(pl / st) * st; v <= ph; v += st) out.push({ v: base * (1 + v / 100), label: (v > 0 ? '+' : '') + v.toFixed(st < 0.1 ? 3 : 2) + '%' });
      return out;
    }
    const st = niceStep((p.hi - p.lo) / n);
    for (let v = Math.ceil(p.lo / st) * st; v <= p.hi; v += st) out.push({ v, label: this.fmtPane(p, Math.abs(v) < st / 1e6 ? 0 : v) });
    return out;
  }

  private local(t: number) { return this.daily ? t : t + tzOffset(t, this.s.timezone); }
  private tickWeight(a: number, b: number): number {
    const da = Math.floor(a / DAY), db = Math.floor(b / DAY);
    if (da !== db) {
      const A = new Date(a), B = new Date(b);
      if (A.getUTCFullYear() !== B.getUTCFullYear()) return 100;
      if (A.getUTCMonth() !== B.getUTCMonth()) return 90;
      return B.getUTCDay() < A.getUTCDay() || db - da >= 7 ? 85 : 80;
    }
    const U: [number, number][] = [[12 * 3600e3, 70], [6 * 3600e3, 66], [4 * 3600e3, 63], [2 * 3600e3, 60], [3600e3, 56], [1800e3, 50], [900e3, 46], [600e3, 42], [300e3, 38], [60e3, 30], [30e3, 24], [15e3, 20], [5e3, 16], [1e3, 12]];
    for (const [u, w] of U) if (Math.floor(a / u) !== Math.floor(b / u)) return w;
    return 1;
  }
  private timeTicks(from: number): { x: number; label: string; bold: boolean }[] {
    const n = this.bars.length; if (!n) return [];
    const last = Math.ceil(this.iOf(this.W)), c: { x: number; w: number; lt: number }[] = [];
    let prev = this.local(this.tOfI(from - 1));
    for (let i = from; i <= last; i++) { const lt = this.local(i < n ? this.bars[i].t : this.tOfI(i)); c.push({ x: this.xOf(i), w: this.tickWeight(prev, lt), lt }); prev = lt; }
    c.sort((a, b) => b.w - a.w || a.x - b.x);
    const gap = this.s.fontSize * 7, placed: number[] = [], out: { x: number; label: string; bold: boolean }[] = [];
    for (const k of c) {
      if (k.w <= 1 && placed.length > 60) break;
      if (k.x < 10 || k.x > this.W - 10) continue;
      let ok = true; for (const px of placed) if (Math.abs(px - k.x) < gap) { ok = false; break; }
      if (!ok) continue;
      placed.push(k.x);
      const d = new Date(k.lt);
      const label = k.w >= 100 ? '' + d.getUTCFullYear() : k.w >= 90 ? MONTHS[d.getUTCMonth()] : k.w >= 80 ? '' + d.getUTCDate() : `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` + (k.w < 30 ? ':' + p2(d.getUTCSeconds()) : '');
      out.push({ x: k.x, label, bold: k.w >= 80 && !this.daily || k.w >= 90 });
    }
    return out;
  }

  private draw() {
    const ctx = this.ctx, s = this.s;
    if (!this.cssW) return;
    this.layout();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (s.bgGradient) { const g = ctx.createLinearGradient(0, 0, 0, this.cssH); g.addColorStop(0, s.bg); g.addColorStop(1, s.bg2); ctx.fillStyle = g; } else ctx.fillStyle = s.bg;
    ctx.fillRect(0, 0, this.cssW, this.cssH);
    const n = this.bars.length, W = this.W, H = this.cssH - this.timeH;
    ctx.font = `${s.fontSize}px ${this.font}`;
    if (!n) {
      ctx.fillStyle = s.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      // The message may have several lines, and long lines wrap to the width of the chart.
      const lines: string[] = [], maxW = Math.max(120, this.cssW - 48);
      for (const para of (this.status || 'No data').split(String.fromCharCode(10))) {
        let cur = '';
        for (const w of para.split(' ')) { const next = cur ? cur + ' ' + w : w; if (cur && ctx.measureText(next).width > maxW) { lines.push(cur); cur = w; } else cur = next; }
        lines.push(cur);
      }
      const lh = Math.round(s.fontSize * 1.55);
      lines.forEach((ln, k) => ctx.fillText(ln, this.cssW / 2, this.cssH / 2 + (k - (lines.length - 1) / 2) * lh));
      this.buildLegend(); this.updateLegend(); this.octx.setTransform(1, 0, 0, 1, 0, 0); this.octx.clearRect(0, 0, this.over.width, this.over.height); return;
    }
    this.clampView();
    if (this.srcVer !== this.dataVer || (s.chartType === 'heikin') !== (this.src !== this.bars)) { this.src = s.chartType === 'heikin' ? this.heikin() : this.bars; this.srcVer = this.dataVer; }
    this.calcIndicators();
    const from = Math.max(0, Math.floor(this.iOf(0))), to = Math.min(n - 1, Math.ceil(this.iOf(W)));
    this.from = from; this.to = to;
    this.computeScales(from, to);
    if (from < 30 && !this.replayOn && Date.now() - this.moreAsked > 1500) { this.moreAsked = Date.now(); this.cb.onNeedMore?.(); }

    // watermark
    const m = this.main;
    if (s.watermark && this.info.symbol) {
      ctx.fillStyle = s.watermarkColor; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const size = Math.min(110, W / 7) * (s.watermarkSize / 100); ctx.font = `700 ${size}px ${this.font}`;
      ctx.fillText(s.watermarkText || `${this.info.symbol.split(' ')[0]} · ${tfLabel(this.tf)}`, W / 2, m.top + m.h / 2, W - 20);
      if (s.watermarkDesc && !s.watermarkText) { ctx.font = `500 ${size * 0.26}px ${this.font}`; ctx.fillText(this.info.description || '', W / 2, m.top + m.h / 2 + size * 0.72); }
    }
    ctx.font = `${s.fontSize}px ${this.font}`;

    // grid + time axis ticks
    const tt = this.timeTicks(from);
    this.legend.style.fontSize = s.legendSize + 'px';
    // shade everything outside New York regular hours (09:30-16:00)
    if (s.ethShade && !this.daily && to - from < 4000) {
      ctx.fillStyle = s.ethColor;
      let x0 = NaN;
      for (let i = from; i <= to + 1; i++) {
        let out = false;
        if (i <= to) { const d = new Date(this.bars[i].t + tzOffset(this.bars[i].t, 'America/New_York')), mm = d.getUTCHours() * 60 + d.getUTCMinutes(), wd = d.getUTCDay(); out = wd === 0 || wd === 6 || mm < 570 || mm >= 960; }
        if (out && x0 !== x0) x0 = this.xOf(i) - this.bs / 2;
        else if (!out && x0 === x0) { ctx.fillRect(x0, 0, this.xOf(i) - this.bs / 2 - x0, H); x0 = NaN; }
      }
    }
    ctx.lineWidth = s.gridWidth; ctx.setLineDash(DASH[s.gridDash] || []);
    if (s.showGridV) { ctx.strokeStyle = s.gridV; ctx.beginPath(); for (const t of tt) { const x = Math.round(t.x) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H); } ctx.stroke(); }
    const ticks = this.panes.map((p) => this.priceTicks(p));
    if (s.showGridH) { ctx.strokeStyle = s.gridH; ctx.beginPath(); this.panes.forEach((p, k) => { for (const t of ticks[k]) { const y = Math.round(this.yOf(p, t.v)) + 0.5; if (y > p.top + 2 && y < p.top + p.h - 2) { ctx.moveTo(0, y); ctx.lineTo(W, y); } } }); ctx.stroke(); }
    ctx.lineWidth = 1; ctx.setLineDash([]);
    if (s.sessionBreaks && !this.daily && to - from < 4000) {
      ctx.strokeStyle = s.sessionColor; ctx.setLineDash([3, 4]); ctx.beginPath();
      let pd = tradingDay(this.bars[Math.max(0, from - 1)].t);
      for (let i = from; i <= to; i++) { const d = tradingDay(this.bars[i].t); if (d !== pd) { const x = Math.round(this.xOf(i) - this.bs / 2) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H); pd = d; } }
      ctx.stroke(); ctx.setLineDash([]);
    }

    // panes
    for (const p of this.panes) {
      ctx.save(); ctx.beginPath(); ctx.rect(0, p.top, W, p.h); ctx.clip();
      if (p.id === 'main') {
        for (const inst of this.indicators) { const d = indicatorDef(inst.type); if (d && d.bottom && inst.visible) this.drawBottom(inst, p, from, to); }
        for (const inst of this.indicators) { const d = indicatorDef(inst.type); if (d && d.custom && inst.visible) { if (d.render) { ctx.save(); try { d.render(this.view(ctx), inst, from, to, this.step); } catch (e) { console.warn(e); } ctx.restore(); } else this.drawVpvr(inst, p, from, to); } }
        this.drawSeries(p, from, to);
        for (const inst of this.indicators) { const d = indicatorDef(inst.type); if (d && d.overlay && !d.bottom && !d.custom && inst.visible) this.drawPlots(inst, p, from, to); }
        if (s.hiLoMarks) this.drawHiLo(p, from, to);
        this.drawRefLines(p, false);
        this.drawTradeMarks(p, from, to);
        this.drawAlerts(p, false);
        this.drawTradeLines(p, false);
        if (!this.hideDrawings) this.drawDrawings(ctx);
        this.drawPriceLine(p, false);
      } else if (p.inst && p.inst.visible) this.drawPlots(p.inst, p, from, to);
      ctx.restore();
    }

    // axes
    ctx.fillStyle = s.bg; ctx.fillRect(W, 0, this.axisW, this.cssH); ctx.fillRect(0, H, this.cssW, this.timeH);
    ctx.strokeStyle = s.axisLine; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.beginPath();
    ctx.moveTo(W + 0.5, 0); ctx.lineTo(W + 0.5, H); ctx.moveTo(0, H + 0.5); ctx.lineTo(this.cssW, H + 0.5);
    for (const p of this.panes) if (p.top > 0) { ctx.moveTo(0, p.top + 0.5); ctx.lineTo(this.cssW, p.top + 0.5); }
    ctx.stroke();
    ctx.font = `${s.fontSize}px ${this.font}`; ctx.fillStyle = s.text; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    let maxW = 0;
    this.panes.forEach((p, k) => { for (const t of ticks[k]) { const y = this.yOf(p, t.v); const w = ctx.measureText(t.label).width; if (w > maxW) maxW = w; if (y > p.top + 8 && y < p.top + p.h - 8) ctx.fillText(t.label, W + 8, y); } });
    ctx.textAlign = 'center';
    for (const t of tt) { ctx.font = `${t.bold ? '600 ' : ''}${s.fontSize}px ${this.font}`; ctx.fillStyle = s.text; ctx.fillText(t.label, t.x, H + this.timeH / 2 + 1); }
    ctx.font = `${s.fontSize}px ${this.font}`;

    // axis labels
    if (s.indLabels) for (const inst of this.indicators) {
      const d = indicatorDef(inst.type); if (!d || !inst.visible || !inst._out || d.bottom || d.custom) continue;
      const p = d.overlay ? m : this.panes.find((x) => x.id === inst.id); if (!p) continue;
      for (const pl of d.plots) { const st = inst.styles[pl.key], a = inst._out[pl.key]; if (!st?.visible || !a || pl.type === 'hist' || pl.type === 'columns') continue; const v = a[Math.min(n - 1, a.length - 1)]; if (v === v) this.axisLabel(p, v, st.color, this.fmtPane(p, v)); }
    }
    if (!this.hideDrawings) for (const d of this.drawings) { if (d.hidden) continue; const def = toolDef(d.type); if (def?.axis) for (const a of def.axis(d)) this.axisLabel(m, a.p, a.color, this.fmtP(a.p)); }
    this.drawRefLines(m, true);
    this.drawAlerts(m, true);
    this.drawTradeLines(m, true);
    this.drawPriceLine(m, true);

    const want = Math.max(52, Math.ceil(maxW) + 18);
    if (Math.abs(want - this.axisW) > 3) { this.axisW = want; this.render(); }
    this.buildLegend(); this.updateLegend(); this.renderOver();
  }

  private axisLabel(p: Pane, v: number, bg: string, text: string, sub?: string) {
    const ctx = this.ctx, y = this.yOf(p, v), h = this.s.fontSize + 8 + (sub ? this.s.fontSize + 2 : 0);
    if (y < p.top - 2 || y > p.top + p.h + 2) return;
    const top = clamp(Math.round(y - (sub ? (this.s.fontSize + 8) / 2 : h / 2)), p.top, p.top + p.h - h);
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(this.W + 1, top, this.axisW - 2, h, 3); ctx.fill();
    ctx.fillStyle = contrast(bg); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `${this.s.fontSize}px ${this.font}`;
    ctx.fillText(text, this.W + 8, top + (this.s.fontSize + 8) / 2 + 0.5);
    if (sub) ctx.fillText(sub, this.W + 8, top + this.s.fontSize + 8 + this.s.fontSize / 2);
  }

  private isUp(i: number) { const b = this.src; return this.s.colorByPrev && i > 0 ? b[i].c >= b[i - 1].c : b[i].c >= b[i].o; }

  private drawSeries(p: Pane, from: number, to: number) {
    const ctx = this.ctx, s = this.s, b = this.src, type = s.chartType, bs = this.bs, y = (v: number) => this.yOf(p, v);
    ctx.setLineDash([]); ctx.lineWidth = 1;
    if (type === 'candles' || type === 'hollow' || type === 'heikin' || type === 'hilo' || type === 'columns') {
      let bw = Math.max(1, Math.floor(bs * clamp(s.bodyWidth, 10, 100) / 100)); if (bw % 2 === 0) bw -= 1; bw = Math.max(1, bw);
      const half = (bw - 1) / 2, thin = bw < 3;
      for (const up of [true, false]) {
        const base = up ? s.up : s.down, body = s.bodyOpacity < 100 ? withAlpha(base, s.bodyOpacity / 100) : base, border = up ? s.upBorder : s.downBorder, wick = up ? s.upWick : s.downWick;
        if (type === 'columns') { ctx.fillStyle = withAlpha(body, 0.75); for (let i = from; i <= to; i++) if (this.isUp(i) === up) { const x = Math.round(this.xOf(i)), yc = Math.round(y(b[i].c)); ctx.fillRect(x - half, yc, bw, p.top + p.h - yc); } continue; }
        if (type === 'hilo') { ctx.fillStyle = body; for (let i = from; i <= to; i++) if (this.isUp(i) === up) { const x = Math.round(this.xOf(i)), yh = Math.round(y(b[i].h)), yl = Math.round(y(b[i].l)); ctx.fillRect(x - half, Math.min(yh, yl), bw, Math.max(1, Math.abs(yl - yh))); } continue; }
        if (s.showWick || thin) {
          ctx.strokeStyle = thin ? base : wick; ctx.lineWidth = thin ? 1 : Math.min(s.wickWidth, Math.max(1, bw - 2)); const wo = ctx.lineWidth % 2 ? 0.5 : 0; ctx.beginPath();
          for (let i = from; i <= to; i++) if (this.isUp(i) === up) { const x = Math.round(this.xOf(i)) + wo; ctx.moveTo(x, Math.round(y(b[i].h))); ctx.lineTo(x, Math.round(y(b[i].l)) + (b[i].h === b[i].l ? 1 : 0)); }
          ctx.stroke(); ctx.lineWidth = 1;
        }
        if (thin) continue;
        const hollow = type === 'hollow' && up; const lw = Math.min(s.borderWidth, Math.max(1, Math.floor(bw / 3))), lo2 = lw / 2; ctx.lineWidth = lw;
        for (let i = from; i <= to; i++) if (this.isUp(i) === up) {
          const x = Math.round(this.xOf(i)) - half, yo = Math.round(y(b[i].o)), yc = Math.round(y(b[i].c)), top = Math.min(yo, yc), h = Math.max(1, Math.abs(yc - yo));
          if (hollow) { ctx.fillStyle = s.bg; ctx.fillRect(x, top, bw, h); ctx.strokeStyle = border; ctx.strokeRect(x + lo2, top + lo2, bw - lw, Math.max(0, h - lw)); continue; }
          if (s.showBody) { ctx.fillStyle = body; ctx.fillRect(x, top, bw, h); }
          else { ctx.fillStyle = s.bg; ctx.fillRect(x, top, bw, h); }
          if ((s.showBorder && (border !== body || lw > 1)) || !s.showBody) { ctx.strokeStyle = border; ctx.strokeRect(x + lo2, top + lo2, bw - lw, Math.max(0, h - lw)); }
        }
        ctx.lineWidth = 1;
      }
      return;
    }
    if (type === 'bars') {
      const tick = Math.max(1, Math.floor(bs * 0.32));
      ctx.lineWidth = bs > 14 ? 2 : 1;
      for (const up of [true, false]) {
        ctx.strokeStyle = up ? s.up : s.down; ctx.beginPath();
        for (let i = from; i <= to; i++) if (this.isUp(i) === up) {
          const x = Math.round(this.xOf(i)) + 0.5, yo = Math.round(y(b[i].o)) + 0.5, yc = Math.round(y(b[i].c)) + 0.5;
          ctx.moveTo(x, Math.round(y(b[i].h))); ctx.lineTo(x, Math.round(y(b[i].l)));
          if (bs >= 3) { ctx.moveTo(x - tick, yo); ctx.lineTo(x, yo); ctx.moveTo(x, yc); ctx.lineTo(x + tick, yc); }
        }
        ctx.stroke();
      }
      ctx.lineWidth = 1; return;
    }
    // line family
    const a = Math.max(0, from - 1), z = Math.min(b.length - 1, to + 1);
    const path = () => {
      ctx.beginPath();
      for (let i = a; i <= z; i++) {
        const x = this.xOf(i), yy = y(b[i].c);
        if (i === a) ctx.moveTo(x, yy); else if (type === 'step') { ctx.lineTo(x, y(b[i - 1].c)); ctx.lineTo(x, yy); } else ctx.lineTo(x, yy);
      }
    };
    ctx.lineJoin = 'round'; ctx.lineWidth = s.lineWidth;
    if (type === 'area') {
      path(); ctx.lineTo(this.xOf(z), p.top + p.h); ctx.lineTo(this.xOf(a), p.top + p.h); ctx.closePath();
      const g = ctx.createLinearGradient(0, p.top, 0, p.top + p.h); g.addColorStop(0, s.areaTop); g.addColorStop(1, s.areaBottom); ctx.fillStyle = g; ctx.fill();
    }
    if (type === 'baseline') {
      const by = p.top + p.h * (1 - s.baseLevel / 100);
      for (const upper of [true, false]) {
        ctx.save(); ctx.beginPath(); if (upper) ctx.rect(0, p.top, this.W, by - p.top); else ctx.rect(0, by, this.W, p.top + p.h - by); ctx.clip();
        const col = upper ? s.baseUp : s.baseDown;
        path(); ctx.lineTo(this.xOf(z), by); ctx.lineTo(this.xOf(a), by); ctx.closePath(); ctx.fillStyle = withAlpha(col, 0.16); ctx.fill();
        path(); ctx.strokeStyle = col; ctx.stroke(); ctx.restore();
      }
      ctx.strokeStyle = s.axisLine; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(by) + 0.5); ctx.lineTo(this.W, Math.round(by) + 0.5); ctx.stroke(); ctx.setLineDash([]);
      return;
    }
    path(); ctx.strokeStyle = s.lineColor; ctx.stroke();
    if (type === 'markers' && bs > 5) { ctx.fillStyle = s.lineColor; for (let i = from; i <= to; i++) { ctx.beginPath(); ctx.arc(this.xOf(i), y(b[i].c), Math.min(4, s.lineWidth + 1.2), 0, 7); ctx.fill(); } }
    ctx.lineWidth = 1;
  }

  private drawBottom(inst: IndicatorInstance, p: Pane, from: number, to: number) {
    const out = inst._out; if (!out) return;
    const def = indicatorDef(inst.type)!, ctx = this.ctx, zone = p.h * 0.2, base = p.top + p.h;
    let max = 0; const v0 = out[def.plots[0].key]; if (!v0) return;
    for (let i = from; i <= to; i++) if (v0[i] > max) max = v0[i];
    this.volMax = max; if (!max) return;
    let bw = Math.max(1, Math.floor(this.bs * 0.74)); if (bw % 2 === 0) bw = Math.max(1, bw - 1);
    const half = (bw - 1) / 2;
    for (const pl of def.plots) {
      const st = inst.styles[pl.key], a = out[pl.key]; if (!st?.visible || !a) continue;
      if (pl.type === 'columns') {
        const col = out[pl.key + '#'], pal = st.palette || [st.color];
        for (let c = 0; c < pal.length; c++) { ctx.fillStyle = pal[c]; for (let i = from; i <= to; i++) if ((col ? col[i] : 0) === c) { const h = Math.max(1, Math.round((a[i] / max) * zone)); ctx.fillRect(Math.round(this.xOf(i)) - half, base - h, bw, h); } }
      } else {
        ctx.strokeStyle = st.color; ctx.lineWidth = st.width; ctx.setLineDash(DASH[st.dash] || []); ctx.beginPath(); let pen = false;
        for (let i = Math.max(0, from - 1); i <= to + 1 && i < a.length; i++) { const v = a[i]; if (v !== v) { pen = false; continue; } const x = this.xOf(i), y = base - (v / max) * zone; if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; } }
        ctx.stroke(); ctx.setLineDash([]);
      }
    }
  }

  private drawVpvr(inst: IndicatorInstance, p: Pane, from: number, to: number) {
    if (to <= from) return;
    const i = inst.inputs, st = inst.styles, pr = volumeProfile(this.bars, from, to, i.rows, i.va), w = (this.W * i.width) / 100;
    drawProfile(this.ctx, pr, (v) => this.yOf(p, v), i.right ? this.W : 0, w, i.right ? -1 : 1, st.up?.visible ? st.up.color : 'transparent', st.dn?.visible ? st.dn.color : 'transparent', st.poc?.visible ? st.poc.color : 'transparent', i.right ? 0 : this.W);
  }

  private drawPlots(inst: IndicatorInstance, p: Pane, from: number, to: number) {
    const out = inst._out; if (!out) return;
    const def = indicatorDef(inst.type)!, ctx = this.ctx, y = (v: number) => this.yOf(p, v), W = this.W;
    const end = Math.ceil(this.iOf(W)) + 1;
    // levels
    for (const l of inst.levels) if (l.visible) { const yy = Math.round(y(l.value)) + 0.5; ctx.strokeStyle = l.color; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke(); }
    ctx.setLineDash([]);
    // fills
    for (const f of def.fills || []) {
      const fs = inst.fills[f.key]; if (!fs?.visible) continue;
      const A = out[f.a], B = out[f.b]; if (!A || !B) continue;
      const a0 = Math.max(0, from - 1), z = Math.min(A.length - 1, B.length - 1, end);
      let start = -1;
      const flush = (s0: number, e: number, col: string) => {
        if (e <= s0) return;
        ctx.beginPath(); for (let i = s0; i <= e; i++) { const x = this.xOf(i); if (i === s0) ctx.moveTo(x, y(A[i])); else ctx.lineTo(x, y(A[i])); }
        for (let i = e; i >= s0; i--) ctx.lineTo(this.xOf(i), y(B[i]));
        ctx.closePath(); ctx.fillStyle = col; ctx.fill();
      };
      let cur = true;
      for (let i = a0; i <= z + 1; i++) {
        const ok = i <= z && A[i] === A[i] && B[i] === B[i], side = ok ? A[i] >= B[i] : cur;
        if (ok && start < 0) { start = i; cur = side; }
        else if (start >= 0 && (!ok || (fs.color2 && side !== cur))) { flush(start, ok ? i : i - 1, cur || !fs.color2 ? fs.color : fs.color2); start = ok ? i : -1; cur = side; }
      }
    }
    let bw = Math.max(1, Math.floor(this.bs * 0.7)); if (bw % 2 === 0) bw = Math.max(1, bw - 1);
    const half = (bw - 1) / 2;
    for (const pl of def.plots) {
      const st = inst.styles[pl.key], a = out[pl.key]; if (!st?.visible || !a) continue;
      const a0 = Math.max(0, from - 1), z = Math.min(a.length - 1, end);
      if (pl.type === 'hist' || pl.type === 'columns') {
        const col = out[pl.key + '#'], pal = st.palette || [st.color], y0 = Math.round(y(0));
        for (let c = 0; c < pal.length; c++) { ctx.fillStyle = pal[c]; for (let i = from; i <= z; i++) { const v = a[i]; if (v !== v || (col ? col[i] : 0) !== c) continue; const yy = Math.round(y(v)); ctx.fillRect(Math.round(this.xOf(i)) - half, Math.min(yy, y0), bw, Math.max(1, Math.abs(yy - y0))); } }
        continue;
      }
      if (pl.type === 'dots') { ctx.fillStyle = st.color; const r = Math.max(1, Math.min(st.width + 0.5, this.bs * 0.35)); for (let i = from; i <= z; i++) { const v = a[i]; if (v === v) { ctx.beginPath(); ctx.arc(this.xOf(i), y(v), r, 0, 7); ctx.fill(); } } continue; }
      ctx.strokeStyle = st.color; ctx.lineWidth = st.width; ctx.setLineDash(DASH[st.dash] || []); ctx.lineJoin = 'round'; ctx.beginPath();
      let pen = false, pv = NaN;
      for (let i = a0; i <= z; i++) {
        const v = a[i];
        if (v !== v) { pen = false; continue; }
        const x = this.xOf(i), yy = y(v);
        if (pl.type === 'step') { if (pen && v === pv) ctx.lineTo(x + this.bs / 2, yy); else { ctx.moveTo(x - this.bs / 2, yy); ctx.lineTo(x + this.bs / 2, yy); pen = true; } pv = v; }
        else if (pen) ctx.lineTo(x, yy); else { ctx.moveTo(x, yy); pen = true; }
      }
      ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.lineWidth = 1;
  }

  private drawHiLo(p: Pane, from: number, to: number) {
    const b = this.src, ctx = this.ctx; let hi = from, lo = from;
    for (let i = from; i <= to; i++) { if (b[i].h > b[hi].h) hi = i; if (b[i].l < b[lo].l) lo = i; }
    ctx.font = `${this.s.fontSize}px ${this.font}`; ctx.fillStyle = this.s.text; ctx.strokeStyle = this.s.text; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
    const mark = (i: number, v: number) => { const x = this.xOf(i), y = this.yOf(p, v), right = x < this.W / 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (right ? 22 : -22), y); ctx.stroke(); ctx.textAlign = right ? 'left' : 'right'; ctx.fillText(this.fmtP(v), x + (right ? 26 : -26), y); };
    mark(hi, b[hi].h); mark(lo, b[lo].l);
  }

  private drawPriceLine(p: Pane, axis: boolean) {
    const s = this.s, b = this.src, n = b.length; if (!n) return;
    const last = b[n - 1], col = s.priceLineAuto ? (this.isUp(n - 1) ? s.up : s.down) : s.priceLineColor, ctx = this.ctx;
    if (!axis) {
      if (!s.priceLine) return;
      const y = Math.round(this.yOf(p, last.c)) + 0.5;
      ctx.strokeStyle = col; ctx.lineWidth = s.priceLineWidth; ctx.setLineDash(DASH[s.priceLineDash] || []); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.W, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      return;
    }
    if (!s.priceLabel) return;
    let sub: string | undefined;
    const ms = tfMs(this.tf);
    if (s.countdown && ms && !this.replayOn && this.tf.unit !== 'month') { const rem = this.bars[n - 1].t + ms - Date.now(); if (rem > -ms && rem < ms * 1.5) sub = fmtCountdown(rem); }
    this.axisLabel(p, last.c, col, this.fmtP(last.c), sub);
  }

  /** Previous trading day's close and the current day's high / low. */
  private refCache: { ver: number; prev: number; hi: number; lo: number } = { ver: -1, prev: NaN, hi: NaN, lo: NaN };
  private drawRefLines(p: Pane, axis: boolean) {
    const s = this.s, b = this.bars, n = b.length;
    if ((!s.prevCloseLine && !s.dayHiLo) || this.daily || !n) return;
    const c = this.refCache;
    if (c.ver !== this.dataVer) {
      const today = tradingDay(b[n - 1].t); let hi = -Infinity, lo = Infinity, prev = NaN;
      for (let i = n - 1; i >= 0; i--) { if (tradingDay(b[i].t) !== today) { prev = b[i].c; break; } if (b[i].h > hi) hi = b[i].h; if (b[i].l < lo) lo = b[i].l; }
      c.ver = this.dataVer; c.prev = prev; c.hi = hi; c.lo = lo;
    }
    const ctx = this.ctx, lines: [number, string, string][] = [];
    if (s.prevCloseLine && c.prev === c.prev) lines.push([c.prev, s.prevCloseColor, 'Prev close']);
    if (s.dayHiLo) lines.push([c.hi, s.dayHiLoColor, 'Day high'], [c.lo, s.dayHiLoColor, 'Day low']);
    for (const [v, col, label] of lines) {
      if (axis) { this.axisLabel(p, v, col, this.fmtP(v)); continue; }
      const y = Math.round(this.yOf(p, v)) + 0.5;
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.W, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.font = `${s.fontSize}px ${this.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(label, 6, y - 2);
    }
  }

  private drawAlerts(p: Pane, axis: boolean) {
    const list = this.cb.getAlerts?.(); if (!list) return;
    const root = this.info.symbol.split(' ')[0], ctx = this.ctx;
    for (const a of list) {
      if (a.symbol.split(' ')[0] !== root) continue;
      const col = a.active ? '#f5b83d' : '#6b7385';
      if (axis) { this.axisLabel(p, a.price, col, this.fmtP(a.price)); continue; }
      const y = Math.round(this.yOf(p, a.price)) + 0.5;
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([6, 3, 1, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.W, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.font = `${this.s.fontSize}px ${this.font}`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText('⏰ ' + (a.note || 'Alert'), this.W - 6, y - 2);
    }
  }

  private drawTradeMarks(p: Pane, from: number, to: number) {
    const list = this.cb.getTradeMarks?.(); if (!list || !list.length || !this.bars.length) return;
    const ctx = this.ctx, t0 = this.bars[Math.max(0, from)].t, t1 = this.bars[Math.min(this.bars.length - 1, to)].t + this.step, xAt = (t: number) => this.xOf(Math.floor(this.iOfT(t) + 1e-6));
    for (const m of list) {
      if (m.link && !(m.link.t < t0 || m.t > t1)) {
        ctx.strokeStyle = m.link.win ? '#2ebd85' : '#f6465d'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(xAt(m.t), this.yOf(p, m.price)); ctx.lineTo(xAt(m.link.t), this.yOf(p, m.link.price)); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    for (const m of list) {
      if (m.t < t0 || m.t > t1) continue;
      const x = xAt(m.t), y = this.yOf(p, m.price), r = 5, d = m.buy ? 1 : -1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - r, y + d * r * 1.7); ctx.lineTo(x + r, y + d * r * 1.7); ctx.closePath();
      ctx.fillStyle = m.buy ? '#3b9dff' : '#ff7a45'; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  /** Positions and working orders of the trading account, drawn as tagged price lines. */
  private drawTradeLines(p: Pane, axis: boolean) {
    const list = this.cb.getTradeLines?.();
    if (!axis) this.tHits = [];
    if (!list || !list.length) return;
    const ctx = this.ctx, d = this.drag;
    for (const t of list) {
      const price = d && d.k === 'tline' && d.key === t.key && d.moved ? d.price : t.price;
      if (axis) { this.axisLabel(p, price, t.color, this.fmtP(price)); continue; }
      const y = Math.round(this.yOf(p, price)) + 0.5;
      if (y < p.top - 10 || y > p.top + p.h + 10) continue;
      ctx.strokeStyle = t.color; ctx.lineWidth = 1; ctx.setLineDash(t.dash ? [5, 4] : []); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.W, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = `600 ${this.s.fontSize}px ${this.font}`;
      const hh = this.s.fontSize + 9, tw = ctx.measureText(t.text).width + 14, x1 = this.W - 70, xc = x1 - hh, x0 = xc - tw;
      ctx.fillStyle = t.color; ctx.beginPath(); ctx.roundRect(x0, y - hh / 2, x1 - x0, hh, 3); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.beginPath(); ctx.roundRect(xc, y - hh / 2, hh, hh, [0, 3, 3, 0]); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t.text, x0 + 7, y + 0.5);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; const cx = xc + hh / 2, r = 3.5; ctx.beginPath(); ctx.moveTo(cx - r, y - r); ctx.lineTo(cx + r, y + r); ctx.moveTo(cx + r, y - r); ctx.lineTo(cx - r, y + r); ctx.stroke();
      this.tHits.push({ key: t.key, x0, x1, xc, y, drag: t.drag, price: t.price });
    }
  }
  private hitTrade(x: number, y: number) {
    for (let i = this.tHits.length - 1; i >= 0; i--) { const t = this.tHits[i]; if (x >= t.x0 && x <= t.x1 && Math.abs(y - t.y) <= 11) return t; }
    return null;
  }

  // ------------------------------------------------------------------ drawings
  private pts(d: Drawing, extra?: DPoint): XY[] {
    const m = this.main, out: XY[] = [];
    for (const q of d.points) out.push({ x: this.xOf(this.iOfT(q.t)), y: this.yOf(m, q.p) });
    if (extra) out.push({ x: this.xOf(this.iOfT(extra.t)), y: this.yOf(m, extra.p) });
    return out;
  }
  private drawOne(ctx: CanvasRenderingContext2D, v: DView, d: Drawing, extra?: DPoint) {
    const def = toolDef(d.type); if (!def) return;
    const p = this.pts(d, extra); if (!p.length) return;
    ctx.save();
    try { def.draw(d, p, v, d === this.selected); } catch (e) { /* keep rendering */ }
    ctx.restore();
    if (d === this.selected || d === this.draft) {
      const hs = d === this.draft ? p : def.handles ? def.handles(d, p, v) : p;
      ctx.setLineDash([]); ctx.lineWidth = 1.5;
      for (const h of hs) { ctx.beginPath(); ctx.arc(h.x, h.y, 5, 0, 7); ctx.fillStyle = this.s.bg; ctx.fill(); ctx.strokeStyle = '#4c9dff'; ctx.stroke(); }
    } else if (d === this.hover) {
      ctx.setLineDash([]); ctx.lineWidth = 1;
      const hs = def.handles ? def.handles(d, p, v) : p;
      for (const h of hs) { ctx.beginPath(); ctx.arc(h.x, h.y, 3.5, 0, 7); ctx.fillStyle = this.s.bg; ctx.fill(); ctx.strokeStyle = '#8a93a6'; ctx.stroke(); }
    }
  }
  private drawDrawings(ctx: CanvasRenderingContext2D) {
    const v = this.view(ctx);
    for (const d of this.drawings) if (!d.hidden) this.drawOne(ctx, v, d);
    if (this.measure) this.drawOne(ctx, v, this.measure);
  }
  private pointAt(x: number, y: number, snapBar: boolean, e?: { ctrlKey: boolean }): DPoint {
    const m = this.main; let i = this.iOf(x); let p = this.pOf(m, clamp(y, m.top, m.top + m.h));
    if (e) this.ctrl = !!e.ctrlKey;
    if (snapBar) i = Math.round(i);
    this.snapAt = null;
    if (this.magnet !== this.ctrl && snapBar) {
      // The nearest high, low, open or close of any candle within reach, not only the candle straight under the cursor.
      // Sideways distance counts one and a half times, so the candle under the cursor wins unless a neighbour is clearly nearer;
      // wick ends win over open and close when both are about as near.
      const R = 20, n = this.bars.length;
      const k0 = Math.max(0, Math.round(this.iOf(x - R))), k1 = Math.min(n - 1, Math.round(this.iOf(x + R)));
      let bd = R, bk = -1, bp = 0;
      for (let k = k0; k <= k1; k++) {
        const b = this.bars[k], dx = Math.abs(this.xOf(k) - x) * 1.5;
        if (dx >= bd) continue;
        const c = [b.h, b.l, b.o, b.c];
        for (let j = 0; j < 4; j++) { const d = Math.hypot(dx, this.yOf(m, c[j]) - y) * (j < 2 ? 1 : 1.3); if (d < bd) { bd = d; bk = k; bp = c[j]; } }
      }
      if (bk >= 0) { i = bk; p = bp; this.snapAt = { x: this.xOf(bk), y: this.yOf(m, bp) }; }
    }
    const tick = this.info.tickSize;
    if (tick > 0 && snapBar) p = +(Math.round(p / tick) * tick).toFixed(this.dec + 2);
    return { t: this.tOfI(i), p };
  }
  private hitDrawing(x: number, y: number): Drawing | null {
    if (this.hideDrawings) return null;
    const m = this.main; if (y < m.top || y > m.top + m.h || x > this.W) return null;
    const v = this.view();
    for (let k = this.drawings.length - 1; k >= 0; k--) {
      const d = this.drawings[k]; if (d.hidden) continue;
      const def = toolDef(d.type); if (!def) continue;
      try { if (def.hit(d, this.pts(d), x, y, v)) return d; } catch { /* ignore */ }
    }
    return null;
  }
  private hitHandle(d: Drawing, x: number, y: number): number {
    const def = toolDef(d.type)!, p = this.pts(d), hs = def.handles ? def.handles(d, p, this.view()) : p;
    for (let i = 0; i < hs.length; i++) if (Math.hypot(hs[i].x - x, hs[i].y - y) < 9) return i;
    return -1;
  }
  setTool(t: string) { this.tool = t; this.draft = null; this.over.style.cursor = t === 'cursor' ? '' : 'crosshair'; this.render(); }
  select(d: Drawing | null) { if (this.selected === d) return; this.selected = d; this.cb.onSelect?.(d); this.render(); }
  deleteSelected() { const d = this.selected; if (!d) return; this.cb.onBeforeChange?.(); const k = this.drawings.indexOf(d); if (k >= 0) this.drawings.splice(k, 1); this.select(null); this.cb.onChange?.('drawings'); this.render(); }
  cancel(): boolean {
    if (this.draft) { this.draft = null; this.render(); return true; }
    if (this.tool !== 'cursor') { this.setTool('cursor'); this.cb.onToolDone?.(); return true; }
    if (this.measure) { this.measure = null; this.render(); return true; }
    if (this.selected) { this.select(null); return true; }
    return false;
  }
  finishDraft() {
    const d = this.draft; if (!d) return;
    const def = toolDef(d.type)!;
    this.draft = null;
    if (def.points === 0 && d.points.length < 2) { this.render(); return; }
    if (def.init) def.init(d, this.view());
    if (def.transient) this.measure = d;
    else { this.cb.onBeforeChange?.(); this.drawings.push(d); this.cb.onChange?.('drawings'); this.select(d); if (def.asksText) this.cb.onEditText?.(d); }
    if (!this.stay || def.transient) { this.tool = 'cursor'; this.over.style.cursor = ''; this.cb.onToolDone?.(); }
    this.render();
  }

  // ------------------------------------------------------------------ input
  private pos(e: MouseEvent) { const r = this.over.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  private onDown(e: PointerEvent) {
    this.cb.onActivate?.();
    if (e.button !== 0) return;
    const { x, y } = this.pos(e), H = this.cssH - this.timeH;
    this.over.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      this.lastTouch = Date.now(); clearTimeout(this.hold);
      if (e.isPrimary) this.touches.clear();
      if (this.pinned) { this.pinned = false; this.mouse.in = false; this.cb.onCrosshair?.(null); this.renderOver(); this.updateLegend(); }
      this.touches.set(e.pointerId, { x, y });
      if (this.touches.size >= 2) { this.startPinch(); return; }
    }
    if (!this.bars.length) return;
    if (y >= H) { this.drag = { k: 'time', x0: x, bs0: this.bs }; return; }
    for (let i = 1; i < this.panes.length; i++) if (Math.abs(y - this.panes[i].top) < 4) { this.drag = { k: 'div', i, y0: y, a: this.panes[i - 1].h, b: this.panes[i].h }; return; }
    const pane = this.paneAt(y); if (!pane) return;
    if (x >= this.W) { const sc = this.scale(pane.id); sc.auto = false; this.drag = { k: 'price', pane, y0: y, lo: pane.lo, hi: pane.hi }; this.cb.onChange?.('view'); return; }
    if (this.replayPicking) { this.cb.onReplayPick?.(clamp(Math.round(this.iOf(x)), 1, this.bars.length - 1)); return; }
    if (this.measure) { this.measure = null; this.render(); }
    let tool = this.tool;
    if (tool === 'cursor' && e.shiftKey && pane.id === 'main') { tool = this.tool = 'measure'; }
    if (tool !== 'cursor') {
      if (pane.id !== 'main') return;
      const def = toolDef(tool)!;
      const pt = this.pointAt(x, y, def.points !== -1, e);
      if (!this.draft) {
        this.draft = newDrawing(tool, this.cb.getToolDefaults?.(tool)); this.draft.points = [pt];
        if (def.points === -1) { this.drag = { k: 'brush' }; return; }
        if (def.points === 1) { this.finishDraft(); return; }
        this.drag = { k: 'place', x0: x, y0: y };
      } else {
        this.draft.points.push(pt);
        if (def.points > 0 && this.draft.points.length >= def.points) this.finishDraft();
      }
      this.render(); return;
    }
    if (pane.id === 'main') {
      const th = this.hitTrade(x, y);
      if (th) { if (x >= th.xc) this.cb.onTradeLineClose?.(th.key); else if (th.drag) this.drag = { k: 'tline', key: th.key, price: th.price, y0: y, moved: false }; return; }
    }
    if (pane.id === 'main' && !this.lockDrawings) {
      const sel = this.selected;
      if (sel && !sel.locked) { const h = this.hitHandle(sel, x, y); if (h >= 0) { this.cb.onBeforeChange?.(); this.drag = { k: 'handle', d: sel, h, moved: false }; return; } }
      const d = this.hitDrawing(x, y);
      if (d) { this.select(d); if (!d.locked) { this.drag = { k: 'move', d, x0: x, y0: y, orig: this.pts(d), moved: false }; } return; }
    } else if (pane.id === 'main') { const d = this.hitDrawing(x, y); if (d) { this.select(d); return; } }
    this.select(null);
    this.drag = { k: 'pan', x0: x, y0: y, ro: this.ro, pane, lo: pane.lo, hi: pane.hi };
    this.over.style.cursor = 'grabbing';
    if (e.pointerType === 'touch') {
      // Holding a finger still turns the drag into a crosshair; letting go without moving opens the chart menu.
      const d = this.drag;
      this.hold = setTimeout(() => {
        if (this.drag !== d || d.far) return;
        d.k = 'cross'; this.pinned = true; this.mouse = { x: d.x0, y: d.y0, in: true };
        try { navigator.vibrate?.(12); } catch { /* not supported */ }
        this.cb.onCrosshair?.(this.tOfI(Math.round(this.iOf(d.x0)))); this.renderOver(); this.updateLegend();
      }, 420);
    }
  }

  /** Second finger down: zoom the time axis around the point between the fingers, and pan with them. */
  private startPinch() {
    clearTimeout(this.hold);
    const k = this.drag?.k;
    if ((k && k !== 'pan' && k !== 'cross') || this.draft) return; // a drawing is being placed or moved
    const [a, b] = [...this.touches.values()];
    this.pinned = false; this.mouse.in = false;
    this.drag = { k: 'pinch', dist: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)), bs0: this.bs, mx: (a.x + b.x) / 2 };
    this.cb.onCrosshair?.(null); this.renderOver(); this.updateLegend();
  }
  private pinch() {
    const d = this.drag, pts = [...this.touches.values()]; if (pts.length < 2) return;
    const [a, b] = pts, mx = (a.x + b.x) / 2, dist = Math.max(24, Math.hypot(a.x - b.x, a.y - b.y));
    this.ro -= (mx - d.mx) / this.bs; d.mx = mx;
    this.zoom((d.bs0 * dist) / d.dist / this.bs, Math.min(mx, this.W));
  }

  private onMove(e: PointerEvent) {
    const { x, y } = this.pos(e), touch = e.pointerType === 'touch';
    if (touch && this.touches.has(e.pointerId)) this.touches.set(e.pointerId, { x, y });
    const d = this.drag;
    if (d && d.k === 'pinch') { this.pinch(); return; }
    this.mouse = { x, y, in: !(touch && d && d.k === 'pan') }; this.ctrl = e.ctrlKey;
    if (d && (d.k === 'pan' || d.k === 'cross') && !d.far && Math.hypot(x - d.x0, y - d.y0) > 8) d.far = true;
    if (d && d.k !== 'cross') {
      if (d.k === 'pan') {
        this.ro = d.ro - (x - d.x0) / this.bs;
        const sc = this.scale(d.pane.id);
        if (!sc.auto) { const dv = ((y - d.y0) / d.pane.h) * (d.hi - d.lo) * (d.pane.id === 'main' && this.s.invert ? -1 : 1); sc.lo = d.lo + dv; sc.hi = d.hi + dv; }
        this.clampView(); this.viewChanged();
      } else if (d.k === 'time') { this.zoom(Math.exp((d.x0 - x) * 0.006) * d.bs0 / this.bs, this.W - Math.max(0, this.ro) * this.bs); }
      else if (d.k === 'price') { const f = Math.exp((y - d.y0) * 0.005), mid = (d.lo + d.hi) / 2, half = ((d.hi - d.lo) / 2) * f; const sc = this.scale(d.pane.id); sc.lo = mid - half; sc.hi = mid + half; this.render(); }
      else if (d.k === 'div') { const dy = clamp(y - d.y0, -d.a + 40, d.b - 40), ha = d.a + dy, hb = d.b - dy, pa = this.panes[d.i - 1], pb = this.panes[d.i]; const tot = this.panes.reduce((s, p) => s + (this.paneWeights[p.id] ?? (p.id === 'main' ? 3.4 : 1)), 0), H = this.cssH - this.timeH; for (const p of this.panes) this.paneWeights[p.id] = (p.h / H) * tot; this.paneWeights[pa.id] = (ha / H) * tot; this.paneWeights[pb.id] = (hb / H) * tot; d.y0 = y; d.a = ha; d.b = hb; this.render(); }
      else if (d.k === 'tline') {
        if (Math.abs(y - d.y0) > 2) d.moved = true;
        if (d.moved) { const tick = this.info.tickSize, m = this.main; let pr = this.pOf(m, clamp(y, m.top, m.top + m.h)); if (tick) pr = +(Math.round(pr / tick) * tick).toFixed(this.dec + 2); d.price = pr; this.render(); }
      }
      else if (d.k === 'brush' && this.draft) { this.draft.points.push(this.pointAt(x, y, false)); this.render(); }
      else if (d.k === 'handle') { d.moved = true; this.moveHandle(d.d, d.h, x, y, e); this.render(); }
      else if (d.k === 'move') {
        if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 3) return;
        if (!d.moved) { d.moved = true; this.cb.onBeforeChange?.(); }
        const m = this.main, dx = x - d.x0, dy = y - d.y0;
        d.d.points = d.orig.map((o: XY) => ({ t: this.tOfI(this.iOf(o.x + dx)), p: this.pOf(m, o.y + dy) }));
        this.render();
      }
      this.renderOver(); return;
    }
    // hover state
    let cur = '';
    const H = this.cssH - this.timeH;
    if (this.tool !== 'cursor' || this.replayPicking) cur = 'crosshair';
    else if (y >= H) cur = 'ew-resize';
    else if (x >= this.W) cur = 'ns-resize';
    else if (this.panes.some((p, i) => i > 0 && Math.abs(y - p.top) < 4)) cur = 'row-resize';
    else if (this.hitTrade(x, y)) { const t = this.hitTrade(x, y)!; cur = x >= t.xc ? 'pointer' : t.drag ? 'ns-resize' : 'default'; }
    else {
      const h = this.hitDrawing(x, y);
      if (h !== this.hover) { this.hover = h; this.render(); }
      if (this.selected && this.hitHandle(this.selected, x, y) >= 0) cur = 'move'; else if (h) cur = 'pointer';
    }
    this.over.style.cursor = cur;
    if (this.draft) this.render();
    const i = Math.round(this.iOf(x));
    this.cb.onCrosshair?.(x < this.W && y < H ? this.tOfI(i) : null);
    this.renderOver(); this.updateLegend();
  }

  private moveHandle(d: Drawing, h: number, x: number, y: number, e: PointerEvent) {
    const def = toolDef(d.type)!, pt = this.pointAt(x, y, def.points !== -1, e), P = d.points;
    if (d.type === 'rect' && h >= 2) { if (h === 2) { P[0].t = pt.t; P[1].p = pt.p; } else { P[1].t = pt.t; P[0].p = pt.p; } return; }
    if (d.type === 'long' || d.type === 'short') {
      if (h === 0) { P[0] = pt; P[1].t = P[2].t = pt.t; P[3].p = pt.p; }
      else if (h === 3) P[3].t = pt.t; else P[h].p = pt.p;
      return;
    }
    if (h < P.length) P[h] = pt;
  }

  private onUp(e: PointerEvent) {
    clearTimeout(this.hold);
    this.touches.delete(e.pointerId);
    if (this.drag && this.drag.k === 'pinch') {
      try { this.over.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      const rest = [...this.touches.values()][0];
      if (rest) { const pane = this.paneAt(rest.y) || this.main; this.drag = { k: 'pan', x0: rest.x, y0: rest.y, ro: this.ro, pane, lo: pane.lo, hi: pane.hi, far: true }; }
      else { this.drag = null; this.cb.onChange?.('view'); }
      return;
    }
    const d = this.drag; this.drag = null;
    try { this.over.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (!d) return;
    const { x, y } = this.pos(e);
    if (d.k === 'cross') {
      this.over.style.cursor = '';
      if (!d.far) {
        this.pinned = false; this.mouse.in = false; this.cb.onCrosshair?.(null); this.renderOver(); this.updateLegend();
        const m = this.main, hit = this.hitDrawing(x, y); if (hit) this.select(hit);
        this.cb.onContext?.(e, { price: this.pOf(m, clamp(y, m.top, m.top + m.h)), time: this.tOfI(Math.round(this.iOf(x))), drawing: hit, onAxis: x >= this.W });
      }
      return;
    }
    if (d.k === 'brush') { this.finishDraft(); }
    else if (d.k === 'place' && this.draft && Math.hypot(x - d.x0, y - d.y0) > 8) {
      const def = toolDef(this.draft.type)!;
      this.draft.points.push(this.pointAt(x, y, true, e));
      if (def.points > 0 && this.draft.points.length >= def.points) this.finishDraft();
    }
    else if (d.k === 'tline') { if (d.moved) this.cb.onTradeLineMove?.(d.key, d.price); }
    else if ((d.k === 'handle' || d.k === 'move') && d.moved) this.cb.onChange?.('drawings');
    else if (d.k === 'div' || d.k === 'pan' || d.k === 'time') this.cb.onChange?.('view');
    this.over.style.cursor = this.tool === 'cursor' ? '' : 'crosshair';
    this.render();
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    if (!this.bars.length) return;
    const { x, y } = this.pos(e);
    if (x >= this.W) {
      const pane = this.paneAt(y); if (!pane) return;
      const sc = this.scale(pane.id); sc.auto = false;
      const f = Math.exp(e.deltaY * 0.0012), mid = (pane.lo + pane.hi) / 2, half = ((pane.hi - pane.lo) / 2) * f; sc.lo = mid - half; sc.hi = mid + half; this.render(); return;
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.scroll(-(e.deltaX || e.deltaY) / this.bs); return; }
    const anchor = this.ro >= 0 && !e.ctrlKey && x > this.W * 0.85 ? this.W - this.ro * this.bs : x;
    this.zoom(Math.exp(-e.deltaY * 0.0016), anchor);
  }

  private onDbl(e: MouseEvent) {
    const { x, y } = this.pos(e), H = this.cssH - this.timeH;
    if (this.draft && toolDef(this.draft.type)!.points === 0) { this.draft.points.pop(); this.finishDraft(); return; }
    if (y >= H) { this.bs = 8; this.clampView(); this.viewChanged(); return; }
    const pane = this.paneAt(y); if (!pane) return;
    if (x >= this.W) { this.fitScale(pane.id); this.cb.onChange?.('view'); return; }
    const d = this.hitDrawing(x, y);
    if (d) { this.select(d); this.cb.onDrawingSettings?.(d); }
  }

  private onCtx(e: MouseEvent) {
    e.preventDefault();
    if (Date.now() - this.lastTouch < 1500) return; // touch: the long press is handled in onDown / onUp
    this.cb.onActivate?.();
    if (this.draft || this.tool !== 'cursor') { this.cancel(); return; }
    const { x, y } = this.pos(e), m = this.main;
    const d = this.hitDrawing(x, y); if (d) this.select(d);
    this.cb.onContext?.(e, { price: this.pOf(m, clamp(y, m.top, m.top + m.h)), time: this.tOfI(Math.round(this.iOf(x))), drawing: d, onAxis: x >= this.W });
  }

  setCrosshairTime(t: number | null) { if (this.extT === t) return; this.extT = t; if (!this.mouse.in) { this.renderOver(); this.updateLegend(); } }

  renderOver() {
    const ctx = this.octx, s = this.s;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); ctx.clearRect(0, 0, this.cssW, this.cssH);
    if (!this.bars.length || !this.panes.length) return;
    const H = this.cssH - this.timeH, W = this.W;
    // drawing preview
    const handle = !!this.drag && this.drag.k === 'handle', tdef = this.tool !== 'cursor' ? toolDef(this.tool) : null;
    if (!handle) this.snapAt = null;
    if (this.draft && this.mouse.in) {
      const def = toolDef(this.draft.type)!;
      ctx.save(); ctx.beginPath(); ctx.rect(0, this.main.top, W, this.main.h); ctx.clip();
      this.drawOne(ctx, this.view(ctx), this.draft, def.points === -1 ? undefined : this.pointAt(this.mouse.x, this.mouse.y, true));
      ctx.restore();
    } else if (!handle && tdef && tdef.points !== -1 && this.mouse.in && this.mouse.x < W && this.mouse.y >= this.main.top && this.mouse.y <= this.main.top + this.main.h) this.pointAt(this.mouse.x, this.mouse.y, true);
    // A small ring on the exact candle price the magnet has picked.
    if (this.snapAt && this.mouse.in && this.snapAt.x <= W) {
      const q = this.snapAt; ctx.save(); ctx.setLineDash([]); ctx.lineWidth = 1.5; ctx.strokeStyle = contrast(s.bg); ctx.fillStyle = s.bg;
      ctx.beginPath(); ctx.arc(q.x, q.y, 4.5, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore();
    }
    let x = -1, y = -1, i = -1;
    if (this.mouse.in && this.mouse.x < W && this.mouse.y < H && !(this.drag && this.drag.k === 'pan')) { i = Math.round(this.iOf(this.mouse.x)); x = this.xOf(i); y = this.mouse.y; }
    else if (!this.mouse.in && this.extT != null) { i = Math.round(this.iOfT(this.extT)); x = this.xOf(i); }
    if (x < 0 || x > W) return;
    const mode = s.crosshairMode, co = s.crosshairWidth % 2 ? 0.5 : 0;
    ctx.strokeStyle = s.crosshair; ctx.lineWidth = s.crosshairWidth; ctx.setLineDash(DASH[s.crosshairDash] || []);
    ctx.beginPath();
    if (mode === 'cross' || mode === 'vertical') { ctx.moveTo(Math.round(x) + co, 0); ctx.lineTo(Math.round(x) + co, H); }
    if (y >= 0 && (mode === 'cross' || mode === 'horizontal')) { ctx.moveTo(0, Math.round(y) + co); ctx.lineTo(W, Math.round(y) + co); }
    ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
    ctx.font = `${s.fontSize}px ${this.font}`; ctx.textBaseline = 'middle';
    const bg = s.crosshairLabel, fg = contrast(bg);
    // time label
    const tl = this.fmtT(this.tOfI(i)), tw = ctx.measureText(tl).width + 14, tx = clamp(x - tw / 2, 0, this.cssW - tw);
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(tx, H + 2, tw, this.timeH - 4, 3); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.fillText(tl, tx + tw / 2, H + this.timeH / 2 + 1);
    if (y >= 0) {
      const p = this.paneAt(y);
      if (p) {
        const v = this.pOf(p, y), h = s.fontSize + 8;
        let label = this.fmtPane(p, v);
        if (p.id === 'main' && s.scaleMode === 'percent' && this.from <= this.to) { const base = this.src[this.from].c; label = ((v / base - 1) * 100).toFixed(2) + '%'; }
        ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(W + 1, clamp(y - h / 2, 0, H - h), this.axisW - 2, h, 3); ctx.fill();
        ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(label, W + 8, clamp(y, h / 2, H - h / 2) + 0.5);
      }
    }
    if (this.replayPicking && this.mouse.in) { ctx.fillStyle = 'rgba(245,184,61,0.10)'; ctx.fillRect(x, 0, W - x, H); ctx.strokeStyle = '#f5b83d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  }

  // ------------------------------------------------------------------ legend
  private onLegendClick(e: MouseEvent) {
    const t = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null; if (!t) return;
    const act = t.dataset.act!;
    if (act === 'symbol') { this.cb.onSymbolClick?.(); return; }
    const inst = this.indicators.find((i) => i.id === t.closest('[data-id]')?.getAttribute('data-id')); if (!inst) return;
    this.cb.onIndicator?.(inst, act as any);
  }
  private buildLegend() {
    const key = this.panes.map((p) => p.id + ':' + p.top).join('|') + '#' + this.indicators.map((i) => i.id + i.visible + indicatorTitle(i)).join('|') + '#' + this.info.symbol + tfLabel(this.tf) + this.cb.isDemo?.() + this.replayOn + this.s.legendOHLC;
    if (key === this.legendKey) return;
    this.legendKey = key;
    const row = (i: IndicatorInstance) => `<div class="lg-row${i.visible ? '' : ' off'}" data-id="${i.id}"><span class="lg-name" data-act="settings">${esc(indicatorTitle(i))}</span><span class="lg-btns"><button data-act="toggle" title="Show / hide">${icon(i.visible ? 'eye' : 'eyeoff')}</button><button data-act="settings" title="Settings">${icon('gear')}</button><button data-act="remove" title="Remove">${icon('x')}</button></span><span class="lg-vals"></span></div>`;
    let html = '';
    for (const p of this.panes) {
      html += `<div class="lg-pane" style="top:${p.top + 4}px">`;
      if (p.id === 'main') {
        html += `<div class="lg-row lg-main"><button class="lg-sym" data-act="symbol" title="Change symbol">${esc(this.info.symbol || '—')}</button><span class="lg-tf">${tfLabel(this.tf)}</span><span class="lg-ex">${esc(this.info.exchange || '')}</span>${this.cb.isDemo?.() ? '<span class="lg-badge demo" title="Simulated prices. Connect NinjaTrader for real data.">DEMO DATA</span>' : '<span class="lg-badge live">LIVE</span>'}${this.replayOn ? '<span class="lg-badge replay">REPLAY</span>' : ''}<span class="lg-vals" data-main></span></div>`;
        for (const i of this.indicators) { const d = indicatorDef(i.type); if (d && d.overlay) html += row(i); }
      } else if (p.inst) html += row(p.inst);
      html += '</div>';
    }
    this.legend.innerHTML = html;
  }
  hoverIndex(): number {
    const n = this.bars.length; if (!n) return -1;
    if (this.mouse.in && this.mouse.x < this.W) return clamp(Math.round(this.iOf(this.mouse.x)), 0, n - 1);
    if (!this.mouse.in && this.extT != null) return clamp(Math.round(this.iOfT(this.extT)), 0, n - 1);
    return n - 1;
  }
  private updateLegend() {
    const s = this.s, i = this.hoverIndex(), mainEl = this.legend.querySelector('[data-main]') as HTMLElement | null;
    if (mainEl) {
      if (i < 0 || !s.legendOHLC) mainEl.textContent = '';
      else {
        const b = this.src[i] || this.bars[i], prev = i > 0 ? this.src[i - 1].c : b.o, ch = b.c - prev, col = b.c >= b.o ? s.up : s.down, f = (v: number) => `<b style="color:${col}">${this.fmtP(v)}</b>`;
        mainEl.innerHTML = `O${f(b.o)} H${f(b.h)} L${f(b.l)} C${f(b.c)}` + (s.legendChange ? ` <b style="color:${ch >= 0 ? s.up : s.down}">${ch >= 0 ? '+' : ''}${this.fmtP(ch)} (${ch >= 0 ? '+' : ''}${((ch / prev) * 100).toFixed(2)}%)</b>` : '');
      }
    }
    if (!s.legendValues) return;
    for (const el of Array.from(this.legend.querySelectorAll('.lg-row[data-id]'))) {
      const inst = this.indicators.find((x) => x.id === el.getAttribute('data-id')), vals = el.querySelector('.lg-vals') as HTMLElement;
      if (!inst || !inst._out || i < 0) { vals.textContent = ''; continue; }
      const def = indicatorDef(inst.type)!; let h = '';
      for (const pl of def.plots) {
        const st = inst.styles[pl.key], a = inst._out[pl.key]; if (!st?.visible || !a) continue;
        const v = a[i]; if (v !== v || v == null) continue;
        const col = st.palette && inst._out[pl.key + '#'] ? st.palette[inst._out[pl.key + '#'][i]] || st.color : st.color;
        h += `<b style="color:${col}">${def.compact ? fmtCompact(v) : fmtNum(v, def.precision ?? this.dec)}</b> `;
      }
      vals.innerHTML = h;
    }
  }

  /** Flat image of the chart, for screenshots. */
  toCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas'); c.width = this.base.width; c.height = this.base.height;
    const g = c.getContext('2d')!; g.drawImage(this.base, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.font = `600 13px ${this.font}`; g.fillStyle = this.s.text; g.textBaseline = 'top';
    const n = this.bars.length, b = n ? this.src[n - 1] : null;
    g.fillText(`${this.info.symbol} · ${tfLabel(this.tf)} · ${this.info.exchange}` + (b ? `   O ${this.fmtP(b.o)}  H ${this.fmtP(b.h)}  L ${this.fmtP(b.l)}  C ${this.fmtP(b.c)}` : ''), 10, 8);
    g.font = `11px ${this.font}`; g.fillStyle = withAlpha(this.s.text, 0.7); g.textAlign = 'right'; g.textBaseline = 'bottom';
    g.fillText('trade4free' + (this.cb.isDemo?.() ? ' · simulated data' : ''), this.W - 8, this.cssH - this.timeH - 6);
    return c;
  }
}

function esc(s: string) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!)); }
function contrast(bg: string): string {
  const m = /^#([0-9a-f]{6})/i.exec(bg);
  if (!m) return '#fff';
  const n = parseInt(m[1], 16), l = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.62 ? '#10131a' : '#fff';
}
