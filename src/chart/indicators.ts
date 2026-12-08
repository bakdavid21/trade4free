import { Bar, Timeframe } from '../types';
import { tradingDay, uid } from '../util';
import { ICT_INPUTS, renderIct } from './ict';
import type { DView } from './drawings';

export interface InputDef { key: string; label: string; type: 'int' | 'float' | 'source' | 'bool' | 'select' | 'text' | 'color' | 'time' | 'section' | 'symbol'; def: any; min?: number; max?: number; step?: number; options?: string[] }
export interface PlotDef { key: string; label: string; type: 'line' | 'hist' | 'columns' | 'dots' | 'step'; color: string; width?: number; dash?: number; palette?: string[] }
export interface FillDef { key: string; label: string; a: string; b: string; color: string; color2?: string }
export interface PlotStyle { color: string; width: number; dash: number; visible: boolean; palette?: string[] }
export interface IndicatorDef {
  id: string; name: string; short: string; cat: 'Trend' | 'Momentum' | 'Volatility' | 'Volume' | 'Levels';
  overlay: boolean;
  /** drawn in the bottom strip of the main pane on its own scale (volume) */
  bottom?: boolean;
  /** custom renderer handled by the chart (volume profile) */
  custom?: boolean;
  /** custom renderer drawn in the main pane */
  render?(v: DView, inst: IndicatorInstance, from: number, to: number, step: number): void;
  inputs: InputDef[]; plots: PlotDef[]; fills?: FillDef[]; levels?: { value: number; color: string }[];
  precision?: number; compact?: boolean;
  calc(b: Bar[], i: any, ctx: { tf: Timeframe }): Record<string, ArrayLike<number>>;
}
export interface IndicatorInstance {
  id: string; type: string; visible: boolean;
  inputs: Record<string, any>;
  styles: Record<string, PlotStyle>;
  fills: Record<string, { color: string; color2?: string; visible: boolean }>;
  levels: { value: number; color: string; visible: boolean }[];
  _out?: Record<string, ArrayLike<number>>; _ver?: number;
}

// ---------- maths helpers ----------
type A = Float64Array;
const nan = (n: number): A => new Float64Array(n).fill(NaN);
export const SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'];
function src(b: Bar[], s: string): A {
  const o = new Float64Array(b.length);
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    o[i] = s === 'open' ? x.o : s === 'high' ? x.h : s === 'low' ? x.l : s === 'hl2' ? (x.h + x.l) / 2 : s === 'hlc3' ? (x.h + x.l + x.c) / 3
      : s === 'ohlc4' ? (x.o + x.h + x.l + x.c) / 4 : s === 'hlcc4' ? (x.h + x.l + 2 * x.c) / 4 : x.c;
  }
  return o;
}
function first(a: ArrayLike<number>): number { let i = 0; while (i < a.length && isNaN(a[i])) i++; return i; }
function sma(a: ArrayLike<number>, n: number): A {
  const o = nan(a.length), f = first(a); let s = 0;
  for (let i = f; i < a.length; i++) { s += a[i]; if (i >= f + n) s -= a[i - n]; if (i >= f + n - 1) o[i] = s / n; }
  return o;
}
function ema(a: ArrayLike<number>, n: number, alpha = 2 / (n + 1)): A {
  const o = nan(a.length); let s = 0, c = 0, prev = NaN;
  for (let i = 0; i < a.length; i++) {
    const v = a[i]; if (isNaN(v)) continue;
    if (isNaN(prev)) { s += v; c++; if (c === n) { prev = s / n; o[i] = prev; } }
    else { prev += alpha * (v - prev); o[i] = prev; }
  }
  return o;
}
const rma = (a: ArrayLike<number>, n: number) => ema(a, n, 1 / n);
function wma(a: ArrayLike<number>, n: number): A {
  const o = nan(a.length), f = first(a), den = (n * (n + 1)) / 2;
  let sum = 0, wsum = 0;
  for (let i = f; i < a.length; i++) {
    if (i < f + n) { sum += a[i]; wsum += a[i] * (i - f + 1); }
    else { wsum += n * a[i] - sum; sum += a[i] - a[i - n]; }
    if (i >= f + n - 1) o[i] = wsum / den;
  }
  return o;
}
function stdev(a: ArrayLike<number>, n: number): A {
  const o = nan(a.length), f = first(a); let s = 0, s2 = 0;
  for (let i = f; i < a.length; i++) {
    s += a[i]; s2 += a[i] * a[i];
    if (i >= f + n) { s -= a[i - n]; s2 -= a[i - n] * a[i - n]; }
    if (i >= f + n - 1) { const m = s / n; o[i] = Math.sqrt(Math.max(0, s2 / n - m * m)); }
  }
  return o;
}
function highest(a: ArrayLike<number>, n: number): A {
  const o = nan(a.length);
  for (let i = n - 1; i < a.length; i++) { let m = -Infinity; for (let j = i - n + 1; j <= i; j++) if (a[j] > m) m = a[j]; o[i] = m; }
  return o;
}
function lowest(a: ArrayLike<number>, n: number): A {
  const o = nan(a.length);
  for (let i = n - 1; i < a.length; i++) { let m = Infinity; for (let j = i - n + 1; j <= i; j++) if (a[j] < m) m = a[j]; o[i] = m; }
  return o;
}
function trueRange(b: Bar[]): A {
  const o = new Float64Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = i ? Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c)) : b[i].h - b[i].l;
  return o;
}
const map2 = (a: ArrayLike<number>, b: ArrayLike<number>, f: (x: number, y: number) => number): A => { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) o[i] = f(a[i], b[i]); return o; };
const H = (b: Bar[]) => src(b, 'high'), L = (b: Bar[]) => src(b, 'low');
function maOf(type: string, a: ArrayLike<number>, n: number): A { return type === 'EMA' ? ema(a, n) : type === 'WMA' ? wma(a, n) : type === 'RMA' ? rma(a, n) : sma(a, n); }
function rsi(a: ArrayLike<number>, n: number): A {
  const up = nan(a.length), dn = nan(a.length);
  for (let i = 1; i < a.length; i++) { const d = a[i] - a[i - 1]; if (!isNaN(d)) { up[i] = Math.max(d, 0); dn[i] = Math.max(-d, 0); } }
  return map2(rma(up, n), rma(dn, n), (u, d) => (d === 0 ? (u === 0 ? 50 : 100) : 100 - 100 / (1 + u / d)));
}
function stoch(b: Bar[], n: number): A {
  const hh = highest(H(b), n), ll = lowest(L(b), n), o = nan(b.length);
  for (let i = 0; i < b.length; i++) o[i] = hh[i] === ll[i] ? 50 : ((b[i].c - ll[i]) / (hh[i] - ll[i])) * 100;
  return o;
}
/** Bucket id of each bar for anchored calculations. */
function anchorKey(t: number, anchor: string): number {
  if (anchor === 'Week') return Math.floor((tradingDay(t) + 3) / 7);
  if (anchor === 'Month') { const d = new Date(tradingDay(t) * 86400000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
  return tradingDay(t);
}

const len = (def = 14, label = 'Length'): InputDef => ({ key: 'len', label, type: 'int', def, min: 1, max: 2000 });
const source = (def = 'close'): InputDef => ({ key: 'src', label: 'Source', type: 'source', def });
const C = { blue: '#4c9dff', orange: '#f5a13d', purple: '#b07cf7', teal: '#2ec4b6', red: '#f6465d', green: '#2ebd85', yellow: '#f0cf4a', pink: '#ee6fb0', gray: '#8a93a6', cyan: '#48cae4' };

const ma = (id: string, name: string, short: string, color: string, f: (a: A, n: number, b: Bar[]) => A, def = 20): IndicatorDef => ({
  id, name, short, cat: 'Trend', overlay: true, inputs: [len(def), source()], plots: [{ key: 'v', label: short, type: 'line', color, width: 1.5 }],
  calc: (b, i) => ({ v: f(src(b, i.src), i.len, b) }),
});

export const INDICATORS: IndicatorDef[] = [
  ma('sma', 'Moving Average Simple', 'SMA', C.blue, (a, n) => sma(a, n)),
  ma('ema', 'Moving Average Exponential', 'EMA', C.orange, (a, n) => ema(a, n)),
  ma('wma', 'Moving Average Weighted', 'WMA', C.purple, (a, n) => wma(a, n)),
  ma('hma', 'Hull Moving Average', 'HMA', C.teal, (a, n) => wma(map2(wma(a, Math.max(1, Math.round(n / 2))), wma(a, n), (x, y) => 2 * x - y), Math.max(1, Math.round(Math.sqrt(n))))),
  ma('vwma', 'Volume Weighted Moving Average', 'VWMA', C.pink, (a, n, b) => { const v = Float64Array.from(b, (x) => x.v); return map2(sma(map2(a, v, (x, y) => x * y), n), sma(v, n), (x, y) => x / y); }),
  ma('dema', 'Double EMA', 'DEMA', C.cyan, (a, n) => { const e = ema(a, n); return map2(e, ema(e, n), (x, y) => 2 * x - y); }),
  ma('tema', 'Triple EMA', 'TEMA', C.yellow, (a, n) => { const e1 = ema(a, n), e2 = ema(e1, n), e3 = ema(e2, n); const o = nan(a.length); for (let i = 0; i < o.length; i++) o[i] = 3 * e1[i] - 3 * e2[i] + e3[i]; return o; }),
  {
    id: 'ribbon', name: 'Moving Average Ribbon', short: 'Ribbon', cat: 'Trend', overlay: true,
    inputs: [{ key: 'type', label: 'Type', type: 'select', def: 'EMA', options: ['EMA', 'SMA', 'WMA'] }, { key: 'a', label: 'Length 1', type: 'int', def: 9, min: 1 }, { key: 'b', label: 'Length 2', type: 'int', def: 21, min: 1 }, { key: 'c', label: 'Length 3', type: 'int', def: 50, min: 1 }, { key: 'd', label: 'Length 4', type: 'int', def: 200, min: 1 }, source()],
    plots: [{ key: 'a', label: 'MA 1', type: 'line', color: C.yellow }, { key: 'b', label: 'MA 2', type: 'line', color: C.orange }, { key: 'c', label: 'MA 3', type: 'line', color: C.blue }, { key: 'd', label: 'MA 4', type: 'line', color: C.purple, width: 2 }],
    calc: (b, i) => { const s = src(b, i.src); return { a: maOf(i.type, s, i.a), b: maOf(i.type, s, i.b), c: maOf(i.type, s, i.c), d: maOf(i.type, s, i.d) }; },
  },
  {
    id: 'vwap', name: 'VWAP', short: 'VWAP', cat: 'Volume', overlay: true,
    inputs: [{ key: 'anchor', label: 'Anchor', type: 'select', def: 'Session', options: ['Session', 'Week', 'Month'] }, { key: 'bands', label: 'Bands (std dev)', type: 'float', def: 1, min: 0, step: 0.5 }, { key: 'bands2', label: 'Outer bands (std dev)', type: 'float', def: 2, min: 0, step: 0.5 }],
    plots: [{ key: 'v', label: 'VWAP', type: 'line', color: C.orange, width: 1.5 }, { key: 'u1', label: 'Upper 1', type: 'line', color: C.teal }, { key: 'l1', label: 'Lower 1', type: 'line', color: C.teal }, { key: 'u2', label: 'Upper 2', type: 'line', color: C.gray }, { key: 'l2', label: 'Lower 2', type: 'line', color: C.gray }],
    fills: [{ key: 'f', label: 'Band fill', a: 'u1', b: 'l1', color: 'rgba(46,196,182,0.06)' }],
    calc: (b, i) => {
      const n = b.length, v = nan(n), u1 = nan(n), l1 = nan(n), u2 = nan(n), l2 = nan(n);
      let key = NaN, pv = 0, vol = 0, pv2 = 0;
      for (let k = 0; k < n; k++) {
        const kk = anchorKey(b[k].t, i.anchor);
        if (kk !== key) { key = kk; pv = 0; vol = 0; pv2 = 0; }
        const tp = (b[k].h + b[k].l + b[k].c) / 3, w = b[k].v || 1;
        pv += tp * w; vol += w; pv2 += tp * tp * w;
        const m = pv / vol, sd = Math.sqrt(Math.max(0, pv2 / vol - m * m));
        v[k] = m;
        if (i.bands > 0) { u1[k] = m + sd * i.bands; l1[k] = m - sd * i.bands; }
        if (i.bands2 > 0) { u2[k] = m + sd * i.bands2; l2[k] = m - sd * i.bands2; }
      }
      return { v, u1, l1, u2, l2 };
    },
  },
  {
    id: 'bb', name: 'Bollinger Bands', short: 'BB', cat: 'Volatility', overlay: true,
    inputs: [len(20), source(), { key: 'mult', label: 'Std dev', type: 'float', def: 2, min: 0.1, step: 0.1 }],
    plots: [{ key: 'm', label: 'Basis', type: 'line', color: C.orange }, { key: 'u', label: 'Upper', type: 'line', color: C.blue }, { key: 'l', label: 'Lower', type: 'line', color: C.blue }],
    fills: [{ key: 'f', label: 'Background', a: 'u', b: 'l', color: 'rgba(76,157,255,0.07)' }],
    calc: (b, i) => { const s = src(b, i.src), m = sma(s, i.len), d = stdev(s, i.len); return { m, u: map2(m, d, (x, y) => x + y * i.mult), l: map2(m, d, (x, y) => x - y * i.mult) }; },
  },
  {
    id: 'kc', name: 'Keltner Channels', short: 'KC', cat: 'Volatility', overlay: true,
    inputs: [len(20), { key: 'atr', label: 'ATR length', type: 'int', def: 10, min: 1 }, { key: 'mult', label: 'Multiplier', type: 'float', def: 2, min: 0.1, step: 0.1 }],
    plots: [{ key: 'm', label: 'Basis', type: 'line', color: C.orange }, { key: 'u', label: 'Upper', type: 'line', color: C.teal }, { key: 'l', label: 'Lower', type: 'line', color: C.teal }],
    fills: [{ key: 'f', label: 'Background', a: 'u', b: 'l', color: 'rgba(46,196,182,0.07)' }],
    calc: (b, i) => { const m = ema(src(b, 'close'), i.len), a = rma(trueRange(b), i.atr); return { m, u: map2(m, a, (x, y) => x + y * i.mult), l: map2(m, a, (x, y) => x - y * i.mult) }; },
  },
  {
    id: 'dc', name: 'Donchian Channels', short: 'DC', cat: 'Volatility', overlay: true, inputs: [len(20)],
    plots: [{ key: 'u', label: 'Upper', type: 'line', color: C.blue }, { key: 'l', label: 'Lower', type: 'line', color: C.blue }, { key: 'm', label: 'Middle', type: 'line', color: C.orange }],
    fills: [{ key: 'f', label: 'Background', a: 'u', b: 'l', color: 'rgba(76,157,255,0.06)' }],
    calc: (b, i) => { const u = highest(H(b), i.len), l = lowest(L(b), i.len); return { u, l, m: map2(u, l, (x, y) => (x + y) / 2) }; },
  },
  {
    id: 'supertrend', name: 'Supertrend', short: 'Supertrend', cat: 'Trend', overlay: true,
    inputs: [len(10, 'ATR length'), { key: 'mult', label: 'Factor', type: 'float', def: 3, min: 0.1, step: 0.1 }],
    plots: [{ key: 'up', label: 'Up trend', type: 'line', color: C.green, width: 2 }, { key: 'dn', label: 'Down trend', type: 'line', color: C.red, width: 2 }],
    calc: (b, i) => {
      const n = b.length, a = rma(trueRange(b), i.len), up = nan(n), dn = nan(n);
      let fu = NaN, fl = NaN, dir = 1;
      for (let k = 0; k < n; k++) {
        if (isNaN(a[k])) continue;
        const mid = (b[k].h + b[k].l) / 2, bu = mid + i.mult * a[k], bl = mid - i.mult * a[k], pc = k ? b[k - 1].c : b[k].c;
        fu = isNaN(fu) || bu < fu || pc > fu ? bu : fu;
        fl = isNaN(fl) || bl > fl || pc < fl ? bl : fl;
        if (dir === 1 && b[k].c < fl) dir = -1; else if (dir === -1 && b[k].c > fu) dir = 1;
        if (dir === 1) up[k] = fl; else dn[k] = fu;
      }
      return { up, dn };
    },
  },
  {
    id: 'psar', name: 'Parabolic SAR', short: 'SAR', cat: 'Trend', overlay: true,
    inputs: [{ key: 'start', label: 'Start', type: 'float', def: 0.02, step: 0.01, min: 0.001 }, { key: 'inc', label: 'Increment', type: 'float', def: 0.02, step: 0.01, min: 0.001 }, { key: 'max', label: 'Maximum', type: 'float', def: 0.2, step: 0.01, min: 0.01 }],
    plots: [{ key: 'v', label: 'SAR', type: 'dots', color: C.blue, width: 1.5 }],
    calc: (b, i) => {
      const n = b.length, v = nan(n); if (n < 2) return { v };
      let up = b[1].c >= b[0].c, sar = up ? b[0].l : b[0].h, ep = up ? b[1].h : b[1].l, af = i.start;
      for (let k = 1; k < n; k++) {
        sar += af * (ep - sar);
        if (up) { sar = Math.min(sar, b[k - 1].l, k > 1 ? b[k - 2].l : b[k - 1].l); if (b[k].l < sar) { up = false; sar = ep; ep = b[k].l; af = i.start; } else if (b[k].h > ep) { ep = b[k].h; af = Math.min(i.max, af + i.inc); } }
        else { sar = Math.max(sar, b[k - 1].h, k > 1 ? b[k - 2].h : b[k - 1].h); if (b[k].h > sar) { up = true; sar = ep; ep = b[k].h; af = i.start; } else if (b[k].l < ep) { ep = b[k].l; af = Math.min(i.max, af + i.inc); } }
        v[k] = sar;
      }
      return { v };
    },
  },
  {
    id: 'ichimoku', name: 'Ichimoku Cloud', short: 'Ichimoku', cat: 'Trend', overlay: true,
    inputs: [{ key: 'conv', label: 'Conversion', type: 'int', def: 9, min: 1 }, { key: 'base', label: 'Base', type: 'int', def: 26, min: 1 }, { key: 'span', label: 'Leading span B', type: 'int', def: 52, min: 1 }, { key: 'disp', label: 'Displacement', type: 'int', def: 26, min: 1 }],
    plots: [{ key: 'c', label: 'Conversion', type: 'line', color: C.blue }, { key: 'b', label: 'Base', type: 'line', color: C.red }, { key: 'lag', label: 'Lagging', type: 'line', color: C.gray }, { key: 'a', label: 'Lead A', type: 'line', color: C.green }, { key: 'sb', label: 'Lead B', type: 'line', color: C.pink }],
    fills: [{ key: 'cloud', label: 'Cloud', a: 'a', b: 'sb', color: 'rgba(46,189,133,0.13)', color2: 'rgba(246,70,93,0.13)' }],
    calc: (b, i) => {
      const n = b.length, h = H(b), l = L(b), mid = (p: number) => map2(highest(h, p), lowest(l, p), (x, y) => (x + y) / 2);
      const c = mid(i.conv), base = mid(i.base), sB = mid(i.span), d = i.disp;
      const a = nan(n + d), sb = nan(n + d), lag = nan(n);
      for (let k = 0; k < n; k++) { a[k + d] = (c[k] + base[k]) / 2; sb[k + d] = sB[k]; if (k - d >= 0) lag[k - d] = b[k].c; }
      return { c, b: base, lag, a, sb };
    },
  },
  {
    id: 'pivots', name: 'Pivot Points Standard', short: 'Pivots', cat: 'Levels', overlay: true,
    inputs: [{ key: 'anchor', label: 'Period', type: 'select', def: 'Session', options: ['Session', 'Week', 'Month'] }],
    plots: [{ key: 'p', label: 'P', type: 'step', color: C.orange }, { key: 'r1', label: 'R1', type: 'step', color: C.red }, { key: 's1', label: 'S1', type: 'step', color: C.green }, { key: 'r2', label: 'R2', type: 'step', color: C.red }, { key: 's2', label: 'S2', type: 'step', color: C.green }, { key: 'r3', label: 'R3', type: 'step', color: C.red }, { key: 's3', label: 'S3', type: 'step', color: C.green }],
    calc: (b, i) => {
      const n = b.length, o: Record<string, A> = { p: nan(n), r1: nan(n), s1: nan(n), r2: nan(n), s2: nan(n), r3: nan(n), s3: nan(n) };
      let key = NaN, hi = -Infinity, lo = Infinity, cl = NaN, P = NaN, ph = NaN, pl = NaN;
      for (let k = 0; k < n; k++) {
        const kk = anchorKey(b[k].t, i.anchor);
        if (kk !== key) { if (!isNaN(key)) { ph = hi; pl = lo; P = (hi + lo + cl) / 3; } key = kk; hi = -Infinity; lo = Infinity; }
        hi = Math.max(hi, b[k].h); lo = Math.min(lo, b[k].l); cl = b[k].c;
        if (!isNaN(P)) { o.p[k] = P; o.r1[k] = 2 * P - pl; o.s1[k] = 2 * P - ph; o.r2[k] = P + ph - pl; o.s2[k] = P - ph + pl; o.r3[k] = ph + 2 * (P - pl); o.s3[k] = pl - 2 * (ph - P); }
      }
      return o;
    },
  },
  {
    id: 'prevhlc', name: 'Previous Day High / Low / Close', short: 'PDH/PDL', cat: 'Levels', overlay: true,
    inputs: [{ key: 'anchor', label: 'Period', type: 'select', def: 'Session', options: ['Session', 'Week', 'Month'] }],
    plots: [{ key: 'h', label: 'Prev high', type: 'step', color: C.green }, { key: 'l', label: 'Prev low', type: 'step', color: C.red }, { key: 'c', label: 'Prev close', type: 'step', color: C.gray, dash: 1 }, { key: 'o', label: 'Open', type: 'step', color: C.yellow, dash: 2 }],
    calc: (b, i) => {
      const n = b.length, h = nan(n), l = nan(n), c = nan(n), o = nan(n);
      let key = NaN, hi = -Infinity, lo = Infinity, cl = NaN, ph = NaN, pl = NaN, pc = NaN, op = NaN;
      for (let k = 0; k < n; k++) {
        const kk = anchorKey(b[k].t, i.anchor);
        if (kk !== key) { if (!isNaN(key)) { ph = hi; pl = lo; pc = cl; } key = kk; hi = -Infinity; lo = Infinity; op = b[k].o; }
        hi = Math.max(hi, b[k].h); lo = Math.min(lo, b[k].l); cl = b[k].c;
        h[k] = ph; l[k] = pl; c[k] = pc; o[k] = op;
      }
      return { h, l, c, o };
    },
  },
  {
    id: 'daymid', name: 'Daily Candle 50% (Midpoint)', short: 'Day 50%', cat: 'Levels', overlay: true,
    inputs: [{ key: 'anchor', label: 'Candle', type: 'select', def: 'Session', options: ['Session', 'Week', 'Month'] }],
    plots: [{ key: 'mid', label: '50% of the candle', type: 'step', color: C.yellow, width: 1.5 }, { key: 'prev', label: '50% of the previous candle', type: 'step', color: C.gray, dash: 1 }],
    calc: (b, i) => {
      // The line sits at the middle of each day's whole range (high + low) / 2; today's moves while the day makes new highs or lows.
      const n = b.length, mid = nan(n), prev = nan(n);
      let key = NaN, hi = -Infinity, lo = Infinity, start = 0, pm = NaN;
      const close = (end: number) => { const m = (hi + lo) / 2; for (let k = start; k < end; k++) { mid[k] = m; prev[k] = pm; } pm = m; };
      for (let k = 0; k < n; k++) {
        const kk = anchorKey(b[k].t, i.anchor);
        if (kk !== key) { if (!isNaN(key)) close(k); key = kk; hi = -Infinity; lo = Infinity; start = k; }
        hi = Math.max(hi, b[k].h); lo = Math.min(lo, b[k].l);
      }
      if (n) close(n);
      return { mid, prev };
    },
  },
  {
    id: 'vpvr', name: 'Volume Profile Visible Range', short: 'VPVR', cat: 'Volume', overlay: true, custom: true,
    inputs: [{ key: 'rows', label: 'Rows', type: 'int', def: 60, min: 5, max: 400 }, { key: 'width', label: 'Width (% of chart)', type: 'int', def: 28, min: 5, max: 90 }, { key: 'va', label: 'Value area %', type: 'int', def: 70, min: 10, max: 100 }, { key: 'right', label: 'Place on right', type: 'bool', def: true }],
    plots: [{ key: 'up', label: 'Up volume', type: 'hist', color: 'rgba(46,189,133,0.42)' }, { key: 'dn', label: 'Down volume', type: 'hist', color: 'rgba(246,70,93,0.42)' }, { key: 'poc', label: 'Point of control', type: 'line', color: C.yellow, width: 1.5 }],
    calc: () => ({}),
  },
  {
    id: 'ict', name: 'Liquidity Levels, Killzones, FVG & SMT', short: 'Liquidity / Killzones / FVG / SMT', cat: 'Levels', overlay: true, custom: true,
    inputs: ICT_INPUTS, plots: [], calc: () => ({}), render: renderIct,
  },
  // ---------------- separate panes ----------------
  {
    id: 'vol', name: 'Volume', short: 'Vol', cat: 'Volume', overlay: true, bottom: true, compact: true,
    inputs: [{ key: 'ma', label: 'MA length (0 = off)', type: 'int', def: 0, min: 0 }],
    plots: [{ key: 'v', label: 'Volume', type: 'columns', color: C.green, palette: ['rgba(46,189,133,0.45)', 'rgba(246,70,93,0.45)'] }, { key: 'ma', label: 'Volume MA', type: 'line', color: C.orange }],
    calc: (b, i) => {
      const v = Float64Array.from(b, (x) => x.v), col = new Uint8Array(b.length);
      for (let k = 0; k < b.length; k++) col[k] = b[k].c >= b[k].o ? 0 : 1;
      return { v, 'v#': col, ma: i.ma > 0 ? sma(v, i.ma) : nan(b.length) };
    },
  },
  {
    id: 'rsi', name: 'Relative Strength Index', short: 'RSI', cat: 'Momentum', overlay: false, precision: 2,
    inputs: [len(14), source(), { key: 'ma', label: 'Smoothing MA (0 = off)', type: 'int', def: 14, min: 0 }],
    plots: [{ key: 'v', label: 'RSI', type: 'line', color: C.purple, width: 1.5 }, { key: 'ma', label: 'RSI MA', type: 'line', color: C.yellow }],
    levels: [{ value: 70, color: C.gray }, { value: 50, color: 'rgba(138,147,166,0.4)' }, { value: 30, color: C.gray }],
    calc: (b, i) => { const v = rsi(src(b, i.src), i.len); return { v, ma: i.ma > 0 ? sma(v, i.ma) : nan(b.length) }; },
  },
  {
    id: 'macd', name: 'MACD', short: 'MACD', cat: 'Momentum', overlay: false,
    inputs: [{ key: 'fast', label: 'Fast', type: 'int', def: 12, min: 1 }, { key: 'slow', label: 'Slow', type: 'int', def: 26, min: 1 }, { key: 'sig', label: 'Signal', type: 'int', def: 9, min: 1 }, source()],
    plots: [{ key: 'h', label: 'Histogram', type: 'hist', color: C.green, palette: ['#2ebd85', 'rgba(46,189,133,0.45)', 'rgba(246,70,93,0.45)', '#f6465d'] }, { key: 'm', label: 'MACD', type: 'line', color: C.blue, width: 1.5 }, { key: 's', label: 'Signal', type: 'line', color: C.orange, width: 1.5 }],
    levels: [{ value: 0, color: 'rgba(138,147,166,0.4)' }],
    calc: (b, i) => {
      const s = src(b, i.src), m = map2(ema(s, i.fast), ema(s, i.slow), (x, y) => x - y), sg = ema(m, i.sig), h = map2(m, sg, (x, y) => x - y), col = new Uint8Array(b.length);
      for (let k = 1; k < b.length; k++) col[k] = h[k] >= 0 ? (h[k] >= h[k - 1] ? 0 : 1) : h[k] >= h[k - 1] ? 2 : 3;
      return { h, 'h#': col, m, s: sg };
    },
  },
  {
    id: 'stoch', name: 'Stochastic', short: 'Stoch', cat: 'Momentum', overlay: false, precision: 2,
    inputs: [{ key: 'k', label: '%K length', type: 'int', def: 14, min: 1 }, { key: 'sk', label: '%K smoothing', type: 'int', def: 1, min: 1 }, { key: 'd', label: '%D smoothing', type: 'int', def: 3, min: 1 }],
    plots: [{ key: 'k', label: '%K', type: 'line', color: C.blue, width: 1.5 }, { key: 'd', label: '%D', type: 'line', color: C.orange }],
    levels: [{ value: 80, color: C.gray }, { value: 20, color: C.gray }],
    calc: (b, i) => { const k = sma(stoch(b, i.k), i.sk); return { k, d: sma(k, i.d) }; },
  },
  {
    id: 'stochrsi', name: 'Stochastic RSI', short: 'Stoch RSI', cat: 'Momentum', overlay: false, precision: 2,
    inputs: [{ key: 'rsi', label: 'RSI length', type: 'int', def: 14, min: 1 }, { key: 'st', label: 'Stochastic length', type: 'int', def: 14, min: 1 }, { key: 'k', label: 'K', type: 'int', def: 3, min: 1 }, { key: 'd', label: 'D', type: 'int', def: 3, min: 1 }, source()],
    plots: [{ key: 'k', label: 'K', type: 'line', color: C.blue, width: 1.5 }, { key: 'd', label: 'D', type: 'line', color: C.orange }],
    levels: [{ value: 80, color: C.gray }, { value: 20, color: C.gray }],
    calc: (b, i) => {
      const r = rsi(src(b, i.src), i.rsi), n = b.length, raw = nan(n);
      for (let x = i.st - 1; x < n; x++) { let hi = -Infinity, lo = Infinity, bad = false; for (let j = x - i.st + 1; j <= x; j++) { if (isNaN(r[j])) { bad = true; break; } if (r[j] > hi) hi = r[j]; if (r[j] < lo) lo = r[j]; } if (!bad) raw[x] = hi === lo ? 50 : ((r[x] - lo) / (hi - lo)) * 100; }
      const k = sma(raw, i.k); return { k, d: sma(k, i.d) };
    },
  },
  {
    id: 'cci', name: 'Commodity Channel Index', short: 'CCI', cat: 'Momentum', overlay: false, precision: 2, inputs: [len(20), source('hlc3')],
    plots: [{ key: 'v', label: 'CCI', type: 'line', color: C.teal, width: 1.5 }], levels: [{ value: 100, color: C.gray }, { value: -100, color: C.gray }],
    calc: (b, i) => {
      const s = src(b, i.src), m = sma(s, i.len), v = nan(b.length);
      for (let k = i.len - 1; k < b.length; k++) { let md = 0; for (let j = k - i.len + 1; j <= k; j++) md += Math.abs(s[j] - m[k]); md /= i.len; v[k] = md ? (s[k] - m[k]) / (0.015 * md) : 0; }
      return { v };
    },
  },
  { id: 'atr', name: 'Average True Range', short: 'ATR', cat: 'Volatility', overlay: false, inputs: [len(14)], plots: [{ key: 'v', label: 'ATR', type: 'line', color: C.red, width: 1.5 }], calc: (b, i) => ({ v: rma(trueRange(b), i.len) }) },
  {
    id: 'adx', name: 'Average Directional Index', short: 'ADX', cat: 'Trend', overlay: false, precision: 2, inputs: [len(14)],
    plots: [{ key: 'adx', label: 'ADX', type: 'line', color: C.orange, width: 1.5 }, { key: 'p', label: '+DI', type: 'line', color: C.green }, { key: 'm', label: '-DI', type: 'line', color: C.red }],
    levels: [{ value: 25, color: 'rgba(138,147,166,0.4)' }],
    calc: (b, i) => {
      const n = b.length, pd = nan(n), md = nan(n);
      for (let k = 1; k < n; k++) { const u = b[k].h - b[k - 1].h, d = b[k - 1].l - b[k].l; pd[k] = u > d && u > 0 ? u : 0; md[k] = d > u && d > 0 ? d : 0; }
      const a = rma(trueRange(b), i.len), p = map2(rma(pd, i.len), a, (x, y) => (100 * x) / y), m = map2(rma(md, i.len), a, (x, y) => (100 * x) / y);
      return { adx: rma(map2(p, m, (x, y) => (x + y ? (100 * Math.abs(x - y)) / (x + y) : 0)), i.len), p, m };
    },
  },
  {
    id: 'obv', name: 'On Balance Volume', short: 'OBV', cat: 'Volume', overlay: false, compact: true, inputs: [],
    plots: [{ key: 'v', label: 'OBV', type: 'line', color: C.blue, width: 1.5 }],
    calc: (b) => { const v = new Float64Array(b.length); for (let k = 1; k < b.length; k++) v[k] = v[k - 1] + (b[k].c > b[k - 1].c ? b[k].v : b[k].c < b[k - 1].c ? -b[k].v : 0); return { v }; },
  },
  {
    id: 'mfi', name: 'Money Flow Index', short: 'MFI', cat: 'Volume', overlay: false, precision: 2, inputs: [len(14)],
    plots: [{ key: 'v', label: 'MFI', type: 'line', color: C.purple, width: 1.5 }], levels: [{ value: 80, color: C.gray }, { value: 20, color: C.gray }],
    calc: (b, i) => {
      const n = b.length, pos = nan(n), neg = nan(n), tp = src(b, 'hlc3');
      for (let k = 1; k < n; k++) { const f = tp[k] * b[k].v; pos[k] = tp[k] > tp[k - 1] ? f : 0; neg[k] = tp[k] < tp[k - 1] ? f : 0; }
      return { v: map2(sma(pos, i.len), sma(neg, i.len), (p, q) => (q === 0 ? 100 : 100 - 100 / (1 + p / q))) };
    },
  },
  {
    id: 'willr', name: 'Williams %R', short: '%R', cat: 'Momentum', overlay: false, precision: 2, inputs: [len(14)],
    plots: [{ key: 'v', label: '%R', type: 'line', color: C.cyan, width: 1.5 }], levels: [{ value: -20, color: C.gray }, { value: -80, color: C.gray }],
    calc: (b, i) => { const s = stoch(b, i.len); return { v: Float64Array.from(s, (x) => x - 100) }; },
  },
  {
    id: 'roc', name: 'Rate of Change', short: 'ROC', cat: 'Momentum', overlay: false, precision: 2, inputs: [len(9), source()],
    plots: [{ key: 'v', label: 'ROC', type: 'line', color: C.blue, width: 1.5 }], levels: [{ value: 0, color: 'rgba(138,147,166,0.4)' }],
    calc: (b, i) => { const s = src(b, i.src), v = nan(b.length); for (let k = i.len; k < b.length; k++) v[k] = ((s[k] - s[k - i.len]) / s[k - i.len]) * 100; return { v }; },
  },
  {
    id: 'mom', name: 'Momentum', short: 'Mom', cat: 'Momentum', overlay: false, inputs: [len(10), source()],
    plots: [{ key: 'v', label: 'Momentum', type: 'line', color: C.teal, width: 1.5 }], levels: [{ value: 0, color: 'rgba(138,147,166,0.4)' }],
    calc: (b, i) => { const s = src(b, i.src), v = nan(b.length); for (let k = i.len; k < b.length; k++) v[k] = s[k] - s[k - i.len]; return { v }; },
  },
  {
    id: 'cmf', name: 'Chaikin Money Flow', short: 'CMF', cat: 'Volume', overlay: false, precision: 3, inputs: [len(20)],
    plots: [{ key: 'v', label: 'CMF', type: 'line', color: C.green, width: 1.5 }], levels: [{ value: 0, color: 'rgba(138,147,166,0.4)' }],
    calc: (b, i) => {
      const mfv = Float64Array.from(b, (x) => (x.h === x.l ? 0 : (((x.c - x.l) - (x.h - x.c)) / (x.h - x.l)) * x.v)), v = Float64Array.from(b, (x) => x.v);
      return { v: map2(sma(mfv, i.len), sma(v, i.len), (x, y) => (y ? x / y : 0)) };
    },
  },
  {
    id: 'ao', name: 'Awesome Oscillator', short: 'AO', cat: 'Momentum', overlay: false, inputs: [],
    plots: [{ key: 'v', label: 'AO', type: 'hist', color: C.green, palette: ['#2ebd85', '#f6465d'] }],
    calc: (b) => { const s = src(b, 'hl2'), v = map2(sma(s, 5), sma(s, 34), (x, y) => x - y), col = new Uint8Array(b.length); for (let k = 1; k < b.length; k++) col[k] = v[k] >= v[k - 1] ? 0 : 1; return { v, 'v#': col }; },
  },
  { id: 'stdev', name: 'Standard Deviation', short: 'StDev', cat: 'Volatility', overlay: false, inputs: [len(20), source()], plots: [{ key: 'v', label: 'StDev', type: 'line', color: C.orange, width: 1.5 }], calc: (b, i) => ({ v: stdev(src(b, i.src), i.len) }) },
  {
    id: 'bbw', name: 'Bollinger Band Width', short: 'BBW', cat: 'Volatility', overlay: false, precision: 4, inputs: [len(20), source(), { key: 'mult', label: 'Std dev', type: 'float', def: 2, min: 0.1, step: 0.1 }],
    plots: [{ key: 'v', label: 'Width', type: 'line', color: C.blue, width: 1.5 }],
    calc: (b, i) => { const s = src(b, i.src); return { v: map2(sma(s, i.len), stdev(s, i.len), (m, d) => (2 * i.mult * d) / m) }; },
  },
  {
    id: 'aroon', name: 'Aroon', short: 'Aroon', cat: 'Trend', overlay: false, precision: 2, inputs: [len(14)],
    plots: [{ key: 'u', label: 'Up', type: 'line', color: C.green, width: 1.5 }, { key: 'd', label: 'Down', type: 'line', color: C.red, width: 1.5 }],
    calc: (b, i) => {
      const n = b.length, u = nan(n), d = nan(n);
      for (let k = i.len; k < n; k++) { let hi = k, lo = k; for (let j = k - i.len; j <= k; j++) { if (b[j].h >= b[hi].h) hi = j; if (b[j].l <= b[lo].l) lo = j; } u[k] = (100 * (i.len - (k - hi))) / i.len; d[k] = (100 * (i.len - (k - lo))) / i.len; }
      return { u, d };
    },
  },
  {
    id: 'chop', name: 'Choppiness Index', short: 'CHOP', cat: 'Volatility', overlay: false, precision: 2, inputs: [len(14)],
    plots: [{ key: 'v', label: 'CHOP', type: 'line', color: C.blue, width: 1.5 }], levels: [{ value: 61.8, color: C.gray }, { value: 38.2, color: C.gray }],
    calc: (b, i) => {
      const tr = trueRange(b), s = sma(tr, i.len), hh = highest(H(b), i.len), ll = lowest(L(b), i.len), v = nan(b.length);
      for (let k = 0; k < b.length; k++) { const r = hh[k] - ll[k]; if (r > 0) v[k] = (100 * Math.log10((s[k] * i.len) / r)) / Math.log10(i.len); }
      return { v };
    },
  },
];

export const indicatorDef = (id: string) => INDICATORS.find((d) => d.id === id);

export function newIndicator(type: string): IndicatorInstance | null {
  const def = indicatorDef(type);
  if (!def) return null;
  const inst: IndicatorInstance = { id: uid(), type, visible: true, inputs: {}, styles: {}, fills: {}, levels: [] };
  for (const i of def.inputs) if (i.type !== 'section') inst.inputs[i.key] = i.def;
  for (const p of def.plots) inst.styles[p.key] = { color: p.color, width: p.width || 1, dash: p.dash || 0, visible: true, palette: p.palette ? [...p.palette] : undefined };
  for (const f of def.fills || []) inst.fills[f.key] = { color: f.color, color2: f.color2, visible: true };
  inst.levels = (def.levels || []).map((l) => ({ ...l, visible: true }));
  return inst;
}

/** Fill in anything missing after loading an instance saved by an older version. */
export function repairIndicator(inst: IndicatorInstance): boolean {
  const def = indicatorDef(inst.type);
  if (!def) return false;
  const fresh = newIndicator(inst.type)!;
  inst.inputs = { ...fresh.inputs, ...inst.inputs };
  if (inst.type === 'ict' && inst.inputs.chkTfs === '1m, 3m, 5m, 15m') inst.inputs.chkTfs = fresh.inputs.chkTfs; // the first default, before 2m was added
  inst.styles = { ...fresh.styles, ...inst.styles };
  inst.fills = { ...fresh.fills, ...(inst.fills || {}) };
  if (!inst.levels) inst.levels = fresh.levels;
  delete inst._out; delete inst._ver;
  return true;
}

export function indicatorTitle(inst: IndicatorInstance): string {
  const def = indicatorDef(inst.type)!;
  if (def.custom) return def.short;
  const args = def.inputs.filter((i) => i.type === 'int' || i.type === 'float' || i.type === 'source' || i.type === 'select').map((i) => inst.inputs[i.key]).filter((v) => v !== 'close' && v !== '' && v != null && v !== 0);
  return def.short + (args.length ? ' ' + args.join(' ') : '');
}
