// Liquidity levels, killzone boxes, fair value gaps (FVG / IFVG), SMT divergences against a second symbol,
// and a reversal checklist that marks A+ setups.
import { Bar } from '../types';
import { setAlpha, tradingDay, tzOffset } from '../util';
import type { DView } from './drawings';
import type { IndicatorInstance, InputDef } from './indicators';
import { DataLv, dataLevels } from '../datalevels';

interface Level { price: number; idx: number; from: number; side: 1 | -1; label: string; swept: number; src: 'D' | '4' | '1' | 'K' | 'N' }
interface Box { name: string; color: string; a: number; z: number; hi: number; lo: number; open: boolean }
interface Gap { top: number; bot: number; start: number; bull: boolean; inv: number; dead: number }
interface Smt { a: number; b: number; pa: number; pb: number; bull: boolean; live?: boolean }
/** One liquidity sweep judged against the reversal checklist. `s` is the side that was swept: 1 = highs (short idea), -1 = lows (long idea). */
interface Setup { s: 1 | -1; x0: number; xe: number; E: number; label: string; checks: boolean[]; score: number; aplus: boolean; t: number; entry: number; stop: number; target: number; end: number; result: -1 | 0 | 1 }
interface HtfGap { top: number; bot: number; bull: boolean; avail: number; dead: number }
interface Data { levels: Level[]; boxes: Box[]; fvg: Gap[]; ifvg: Gap[]; smt: Smt[]; setups: Setup[] }
export const CHECKS = ['Major Liq Sweep', 'Clean rejection', 'Inside Session', 'Good Momentum', 'Clear DOL', 'SMT', 'Delivering from HTF Gap', 'IFVG'];

/** Markets that normally move together: the usual partner for an SMT comparison. */
const SMT_PAIRS: Record<string, string> = {
  NQ: 'ES', ES: 'NQ', MNQ: 'MES', MES: 'MNQ', YM: 'ES', MYM: 'MES', RTY: 'ES', M2K: 'MES',
  GC: 'SI', SI: 'GC', MGC: 'SIL', SIL: 'MGC', HG: 'GC', PL: 'GC', CL: 'BZ', BZ: 'CL', MCL: 'BZ', RB: 'CL', HO: 'CL',
  '6E': '6B', '6B': '6E', '6A': '6N', '6N': '6A', '6J': '6S', '6S': '6J', '6C': '6A', M6E: 'M6B', M6B: 'M6E',
  ZN: 'ZB', ZB: 'ZN', ZF: 'ZN', ZT: 'ZF', BTC: 'ETH', ETH: 'BTC', MBT: 'MET', MET: 'MBT', FDAX: 'FESX', FESX: 'FDAX',
};
const root = (s: string) => String(s || '').trim().split(' ')[0].toUpperCase();
/** The partner symbol picked automatically for a chart symbol ('' when there is no obvious one). */
export function smtAuto(symbol: string): string { return SMT_PAIRS[root(symbol)] || ''; }
/** The symbol an indicator instance compares with, or '' when SMT is off or would compare a market with itself. */
export function smtSymbol(inputs: Record<string, any>, symbol: string): string {
  if (!inputs || !inputs.smt) return '';
  const s = String(inputs.smtSym || '').trim().toUpperCase() || smtAuto(symbol);
  return s && root(s) !== root(symbol) ? s : '';
}

const ZONES: [string, string, string, string][] = [['ASIA', '20:00', '00:00', '#2f6bff'], ['LONDON', '02:00', '05:00', '#ff9800'], ['NYAM', '09:30', '11:00', '#12a089'], ['NYL', '12:00', '13:00', '#fdd835'], ['NYPM', '14:00', '16:00', '#9c27b0']];

export const ICT_INPUTS: InputDef[] = [
  { key: '_s1', label: 'Liquidity levels', type: 'section', def: null },
  { key: 'liq', label: 'Show major liquidity levels', type: 'bool', def: true },
  { key: 'major', label: 'Use major liquidity logic (unswept only)', type: 'bool', def: true },
  { key: 'srcD', label: 'Daily highs / lows', type: 'bool', def: true },
  { key: 'src4', label: '4H highs / lows', type: 'bool', def: true },
  { key: 'src1', label: '1H highs / lows', type: 'bool', def: true },
  { key: 'srcK', label: 'Killzone session highs / lows', type: 'bool', def: true },
  { key: 'srcN', label: 'Data highs / lows (first 1m candle of NFP, CPI, PPI, FOMC)', type: 'bool', def: true },
  { key: 'dataDays', label: 'Days to keep data highs / lows', type: 'int', def: 10, min: 1, max: 40 },
  { key: 'buy', label: 'Buyside liquidity colour', type: 'color', def: '#ffffff' },
  { key: 'sell', label: 'Sellside liquidity colour', type: 'color', def: '#ffffff' },
  { key: 'lw', label: 'Line width', type: 'int', def: 1, min: 1, max: 6 },
  { key: 'ls', label: 'Line style', type: 'select', def: 'Solid', options: ['Solid', 'Dashed', 'Dotted'] },
  { key: 'n', label: 'Number of liquidity levels', type: 'int', def: 5, min: 1, max: 30 },
  { key: 'labels', label: 'Show level labels', type: 'bool', def: true },
  { key: 'tz', label: 'Time zone', type: 'select', def: 'America/New_York', options: ['America/New_York', 'America/Chicago', 'UTC', 'Europe/London', 'Europe/Berlin', 'Europe/Budapest', 'Asia/Tokyo'] },
  { key: '_s2', label: 'Killzones', type: 'section', def: null },
  { key: 'kz', label: 'Show killzone boxes', type: 'bool', def: true },
  { key: 'kzText', label: 'Display text', type: 'bool', def: true },
  ...ZONES.flatMap((z, k): InputDef[] => [
    { key: `k${k}on`, label: `Session ${k + 1}`, type: 'bool', def: true },
    { key: `k${k}name`, label: 'Name', type: 'text', def: z[0] },
    { key: `k${k}s`, label: 'Start', type: 'time', def: z[1] },
    { key: `k${k}e`, label: 'End', type: 'time', def: z[2] },
    { key: `k${k}c`, label: 'Colour', type: 'color', def: z[3] },
  ]),
  { key: 'boxT', label: 'Box transparency', type: 'int', def: 90, min: 0, max: 100 },
  { key: 'textT', label: 'Text transparency', type: 'int', def: 30, min: 0, max: 100 },
  { key: '_s3', label: 'FVG / IFVG', type: 'section', def: null },
  { key: 'fvg', label: 'Show FVG / IFVG', type: 'bool', def: true },
  { key: 'maxFvg', label: 'Max FVG to show', type: 'int', def: 5, min: 0, max: 100 },
  { key: 'maxIfvg', label: 'Max IFVG to show', type: 'int', def: 5, min: 0, max: 100 },
  { key: 'fvgLen', label: 'Length of FVG (bars)', type: 'int', def: 30, min: 1, max: 2000 },
  { key: 'minPts', label: 'Minimum points to show size', type: 'float', def: 6, min: 0, step: 0.25 },
  { key: 'size', label: 'Show size', type: 'bool', def: false },
  { key: 'bear', label: 'Bearish colour', type: 'color', def: 'rgba(246,70,93,0.20)' },
  { key: 'bull', label: 'Bullish colour', type: 'color', def: 'rgba(46,189,133,0.20)' },
  { key: 'inv', label: 'IFVG colour', type: 'color', def: 'rgba(160,168,184,0.22)' },
  { key: '_s4', label: 'SMT divergence', type: 'section', def: null },
  { key: 'smt', label: 'Show SMT divergences', type: 'bool', def: true },
  { key: 'smtSym', label: 'Compare with', type: 'symbol', def: '' },
  { key: 'smtLive', label: 'Show an SMT while it is still forming (dashed)', type: 'bool', def: true },
  { key: 'smtInv', label: 'The two move in opposite directions (inverse)', type: 'bool', def: false },
  { key: 'smtLen', label: 'Swing strength (bars each side)', type: 'int', def: 3, min: 1, max: 30 },
  { key: 'smtDist', label: 'Max bars between the two swings', type: 'int', def: 80, min: 3, max: 2000 },
  { key: 'smtMax', label: 'Max SMT to show', type: 'int', def: 6, min: 0, max: 100 },
  { key: 'smtHide', label: 'Hide once price closes through it', type: 'bool', def: false },
  { key: 'smtLabel', label: 'Show labels', type: 'bool', def: true },
  { key: 'smtBear', label: 'Bearish SMT colour', type: 'color', def: '#f6465d' },
  { key: 'smtBull', label: 'Bullish SMT colour', type: 'color', def: '#2ebd85' },
  { key: 'smtW', label: 'Line width', type: 'int', def: 2, min: 1, max: 6 },
  { key: '_s5', label: 'Reversal checklist', type: 'section', def: null },
  { key: 'chk', label: 'Mark A+ reversal setups', type: 'bool', def: true },
  { key: 'chkMin', label: 'Checks needed for A+ (out of 8)', type: 'int', def: 7, min: 3, max: 8 },
  { key: 'chkWin', label: 'Bars after the sweep to complete the setup', type: 'int', def: 12, min: 3, max: 60 },
  { key: 'chk1h', label: 'Count 1H highs / lows as major liquidity', type: 'bool', def: false },
  { key: 'chkPanel', label: 'Checklist panel', type: 'select', def: 'Bottom left', options: ['Top right', 'Top left', 'Bottom right', 'Bottom left', 'Hidden'] },
  { key: 'chkTgt', label: 'Target', type: 'select', def: 'Liquidity ahead', options: ['Liquidity ahead', 'Fixed R multiple'] },
  { key: 'chkR', label: 'R multiple (for the fixed target)', type: 'float', def: 1, min: 0.1, max: 20, step: 0.25 },
  { key: 'chkAlert', label: 'Alarm when an A+ entry is forming or confirmed', type: 'bool', def: true },
  { key: 'chkTfs', label: 'Timeframes the alarm watches', type: 'text', def: '1m, 2m, 3m, 5m, 15m' },
  { key: 'chkBox', label: 'Draw entry, stop and target', type: 'bool', def: true },
  { key: 'chkMax', label: 'Max setups to show', type: 'int', def: 5, min: 0, max: 50 },
  { key: 'chkCol', label: 'A+ colour', type: 'color', def: '#f5b83d' },
];

const intradayTime = (unit: string) => unit === 'second' || unit === 'minute';
const mins = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); return m ? (+m[1] % 24) * 60 + +m[2] : 0; };
const cache = new WeakMap<object, Data>();
const parseAlpha = (c: string) => { const m = /rgba?\([^)]*,\s*([\d.]+)\s*\)$/.exec(c); return m && c.startsWith('rgba') ? +m[1] : 1; };

/**
 * SMT divergence: two markets that normally move together disagree at a swing.
 * Bearish: one makes a higher high while the other makes a lower high. Bullish: one makes a lower low while the other makes a higher low.
 * Swings are taken on the chart symbol from closed candles; the other symbol is read at the same candles (one candle of tolerance).
 */
function computeSmt(bars: Bar[], aux: Bar[], i: any): Smt[] {
  const n = bars.length, N0 = Math.max(0, n - 6000), L = Math.max(1, i.smtLen | 0), last = n - 2, res: Smt[] = [];
  const ah = new Float64Array(n).fill(NaN), al = new Float64Array(n).fill(NaN);
  let k = 0;
  for (let x = N0; x < n; x++) {
    const t = bars[x].t; while (k < aux.length && aux[k].t < t) k++;
    if (k < aux.length && aux[k].t === t) { ah[x] = i.smtInv ? -aux[k].l : aux[k].h; al[x] = i.smtInv ? -aux[k].h : aux[k].l; }
  }
  const near = (a: Float64Array, x: number, hi: boolean) => { let r = a[x]; if (r !== r) return NaN; for (const y of [x - 1, x + 1]) { const q = a[y]; if (q === q && (hi ? q > r : q < r)) r = q; } return r; };
  let ph = -1, pl = -1;
  for (let x = N0 + L; x + L <= last; x++) {
    let isH = true, isL = true; const b = bars[x];
    for (let j = 1; j <= L && (isH || isL); j++) {
      if (bars[x - j].h >= b.h || bars[x + j].h > b.h) isH = false;
      if (bars[x - j].l <= b.l || bars[x + j].l < b.l) isL = false;
    }
    if (isH) {
      if (ph >= 0 && x - ph <= i.smtDist) { const m = b.h - bars[ph].h, q = near(ah, x, true) - near(ah, ph, true); if (m * q < 0) res.push({ a: ph, b: x, pa: bars[ph].h, pb: b.h, bull: false }); }
      ph = x;
    }
    if (isL) {
      if (pl >= 0 && x - pl <= i.smtDist) { const m = b.l - bars[pl].l, q = near(al, x, false) - near(al, pl, false); if (m * q < 0) res.push({ a: pl, b: x, pa: bars[pl].l, pb: b.l, bull: true }); }
      pl = x;
    }
  }
  // Live: the newest swing is not confirmed yet (it still needs candles to its right, or is the candle forming now).
  // It is compared with the last confirmed swing and drawn dashed; it can still disappear if price keeps going.
  const live: Smt[] = [];
  if (i.smtLive) {
    for (let x = Math.max(N0 + L, last - L + 1); x < n; x++) {
      let isH = true, isL = true; const b = bars[x];
      for (let j = 1; j <= L; j++) { if (bars[x - j].h >= b.h) isH = false; if (bars[x - j].l <= b.l) isL = false; }
      for (let y = x + 1; y < n; y++) { if (bars[y].h > b.h) isH = false; if (bars[y].l < b.l) isL = false; }
      if (isH && ph >= 0 && x - ph <= i.smtDist) { const m = b.h - bars[ph].h, q = near(ah, x, true) - near(ah, ph, true); if (m * q < 0) live.push({ a: ph, b: x, pa: bars[ph].h, pb: b.h, bull: false, live: true }); }
      if (isL && pl >= 0 && x - pl <= i.smtDist) { const m = b.l - bars[pl].l, q = near(al, x, false) - near(al, pl, false); if (m * q < 0) live.push({ a: pl, b: x, pa: bars[pl].l, pb: b.l, bull: true, live: true }); }
    }
  }
  if (!i.smtHide) return res.concat(live);
  return res.filter((s) => { const lim = s.bull ? Math.min(s.pa, s.pb) : Math.max(s.pa, s.pb); for (let x = s.b + 1; x <= last; x++) if (s.bull ? bars[x].c < lim : bars[x].c > lim) return false; return true; }).concat(live);
}

/** Fair value gaps of a higher timeframe, built by grouping the chart's candles; `avail` is the first chart candle after the gap completed. */
function htfGaps(bars: Bar[], N0: number, key: (t: number) => number): HtfGap[] {
  const n = bars.length, B: { h: number; l: number; end: number }[] = [];
  let k = NaN, cur: { h: number; l: number; end: number } | null = null;
  for (let x = N0; x < n; x++) {
    const kk = key(bars[x].t);
    if (kk !== k) { if (cur) { cur.end = x; B.push(cur); } k = kk; cur = { h: -Infinity, l: Infinity, end: n }; }
    if (bars[x].h > cur!.h) cur!.h = bars[x].h; if (bars[x].l < cur!.l) cur!.l = bars[x].l;
  }
  const res: HtfGap[] = [];
  for (let j = Math.max(3, B.length - 120); j < B.length; j++) { // B holds completed candles only; B[0] may be cut off by the history limit
    const a = B[j - 2], c = B[j];
    if (c.l > a.h) res.push({ bot: a.h, top: c.l, bull: true, avail: c.end, dead: -1 });
    else if (c.h < a.l) res.push({ top: a.l, bot: c.h, bull: false, avail: c.end, dead: -1 });
  }
  for (const g of res) for (let x = g.avail; x < n; x++) if (g.bull ? bars[x].c < g.bot : bars[x].c > g.top) { g.dead = x; break; }
  return res;
}

/**
 * Reversal checklist. Every sweep of a major liquidity level is scored on eight points, using only what was known at each candle:
 * the sweep, a quick close back inside, the session, displacement away, a liquidity target ahead, SMT, a higher-timeframe gap behind the move, and an inverted FVG.
 */
function computeSetups(bars: Bar[], i: any, step: number, tick: number, levels: Level[], gaps: Gap[], smt: Smt[], inZone: Uint8Array, loc: (t: number) => number): Setup[] {
  const n = bars.length, last = n - 2, N0 = Math.max(0, n - 6000), W = Math.max(3, i.chkWin | 0), res: Setup[] = [];
  if (n < 60 || step >= 86400000) return res;
  const atr = new Float64Array(n); let a = 0;
  for (let x = N0; x < n; x++) { const b = bars[x], tr = x > N0 ? Math.max(b.h - b.l, Math.abs(b.h - bars[x - 1].c), Math.abs(b.l - bars[x - 1].c)) : b.h - b.l, m = Math.min(14, x - N0 + 1); a = (a * (m - 1) + tr) / m; atr[x] = a; }
  const H = 3600e3, per = (ms: number) => (t: number) => Math.floor(loc(t) / ms);
  const keys = step < 5 * 60000 ? [per(15 * 60000), per(H)] : step < H ? [per(H), per(4 * H)] : [per(4 * H), tradingDay];
  const htf = keys.flatMap((k) => htfGaps(bars, N0, k));
  const major = levels.filter((l) => l.swept >= 0 && (l.src !== '1' || i.chk1h)).sort((p, q) => p.swept - q.swept);
  const until: Record<number, number> = { 1: -1, [-1]: -1 };
  for (const l of major) {
    const s = l.side, x0 = l.swept;
    if (x0 <= until[s]) continue;
    until[s] = x0 + W;
    const first = major.filter((m) => m.side === s && m.swept === x0), we = Math.min(last, x0 + W);
    const P = s > 0 ? Math.min(...first.map((m) => m.price)) : Math.max(...first.map((m) => m.price));
    const label = [...new Set(major.filter((m) => m.side === s && m.swept >= x0 && m.swept <= x0 + W).map((m) => m.label))].slice(0, 2).join(' / ');
    let r = -1; for (let x = x0; x <= we; x++) if (s > 0 ? bars[x].c < P : bars[x].c > P) { r = x; break; }
    let xe = x0, E = s > 0 ? bars[x0].h : bars[x0].l;
    for (let x = x0; x <= (r >= 0 ? r : Math.min(n - 1, x0 + W)); x++) if (s > 0 ? bars[x].h > E : bars[x].l < E) { E = s > 0 ? bars[x].h : bars[x].l; xe = x; }
    const at: number[] = new Array(8).fill(-1);
    at[0] = x0;
    if (r >= 0 && r - x0 <= 3) at[1] = r;
    if (inZone[x0]) at[2] = x0;
    for (let x = xe; x <= we && at[3] < 0; x++) {
      const b = bars[x], rng = b.h - b.l;
      if ((s > 0 ? b.c < b.o : b.c > b.o) && x > N0 && rng >= 1.3 * atr[x - 1] && Math.abs(b.c - b.o) >= 0.6 * rng) at[3] = x;
    }
    for (const g of gaps) if (g.bull === s < 0 && g.start + 1 >= xe && g.start + 1 <= we && (at[3] < 0 || g.start + 1 < at[3])) at[3] = g.start + 1;
    const dol = (ref: number, price: number, minDist: number) => {
      let best = NaN;
      for (const m of levels) {
        if (m.side !== -s || m.from > ref || (m.swept >= 0 && m.swept <= ref)) continue;
        const d = s > 0 ? price - m.price : m.price - price;
        if (d >= minDist && !(Math.abs(price - best) <= d)) best = m.price;
      }
      return best;
    };
    if (r >= 0 && dol(r, bars[r].c, 1.5 * Math.abs(E - bars[r].c)) === dol(r, bars[r].c, 1.5 * Math.abs(E - bars[r].c))) at[4] = r;
    // the divergence's second swing has to be part of this sweep (the low or high can still be made after the first close back)
    const m = smt.find((q) => q.bull === s < 0 && q.b >= x0 - 2 && q.b <= we); if (m) at[5] = Math.max(m.b, x0);
    if (htf.some((g) => g.bull === s < 0 && g.avail <= x0 && (g.dead < 0 || g.dead > xe) && (s > 0 ? E >= g.bot : E <= g.top))) at[6] = xe;
    for (const g of gaps) if (g.bull === s > 0 && g.inv >= xe && g.inv <= we && g.start >= x0 - 40 && (at[7] < 0 || g.inv < at[7])) at[7] = g.inv;
    const checks = at.map((x) => x >= 0), score = checks.filter(Boolean).length;
    const su: Setup = { s, x0, xe, E, label, checks, score, aplus: false, t: -1, entry: 0, stop: 0, target: 0, end: -1, result: 0 };
    res.push(su);
    if (r < 0 || score < i.chkMin) continue;
    const t = Math.max(at.filter((x) => x >= 0).sort((p, q) => p - q)[i.chkMin - 1], r);
    if (t > last) continue; // the deciding check still hangs on the candle that is forming
    // the stop goes behind the furthest point reached up to the entry candle, not only up to the first close back
    for (let x = xe; x <= t; x++) if (s > 0 ? bars[x].h > E : bars[x].l < E) { E = s > 0 ? bars[x].h : bars[x].l; xe = x; }
    su.E = E; su.xe = xe;
    const entry = bars[t].c, stop = E + s * 2 * tick, risk = (stop - entry) * s;
    if (!(risk > 0)) continue;
    const R = Math.max(0.1, +i.chkR || 1);
    let target = i.chkTgt === 'Fixed R multiple' ? entry - s * R * risk : dol(t, entry, 1.5 * risk); if (target !== target) target = entry - s * 2 * risk;
    su.aplus = true; su.t = t; su.entry = entry; su.stop = stop; su.target = target; su.end = n - 1;
    for (let x = t + 1; x < n; x++) {
      if (s > 0 ? bars[x].h >= stop : bars[x].l <= stop) { su.result = -1; su.end = x; break; }
      if (s > 0 ? bars[x].l <= target : bars[x].h >= target) { su.result = 1; su.end = x; break; }
    }
  }
  return res;
}

function compute(bars: Bar[], i: any, step: number, aux: Bar[] | null, tick: number, data: DataLv[] | null = null): Data {
  const n = bars.length, N0 = Math.max(0, n - 6000), levels: Level[] = [], boxes: Box[] = [];
  const loc = (t: number) => t + tzOffset(t, i.tz);
  const need = i.liq || i.chk, inZone = new Uint8Array(n);
  const buckets = (key: (t: number) => number, keep: number, src: Level['src'], label: (age: number, hi: boolean) => string) => {
    const done: { hi: number; hiI: number; lo: number; loI: number; end: number }[] = [];
    let k = NaN, hi = -Infinity, lo = Infinity, hiI = 0, loI = 0;
    for (let x = N0; x < n; x++) {
      const kk = key(bars[x].t);
      if (kk !== k) { if (k === k) done.push({ hi, hiI, lo, loI, end: x }); k = kk; hi = -Infinity; lo = Infinity; }
      if (bars[x].h > hi) { hi = bars[x].h; hiI = x; }
      if (bars[x].l < lo) { lo = bars[x].l; loI = x; }
    }
    if (done.length) done.shift(); // the first bucket may be cut off by the history limit
    done.slice(-keep).reverse().forEach((d, age) => {
      levels.push({ price: d.hi, idx: d.hiI, from: d.end, side: 1, label: label(age, true), swept: -1, src });
      levels.push({ price: d.lo, idx: d.loI, from: d.end, side: -1, label: label(age, false), swept: -1, src });
    });
  };
  const intraday = step < 86400000;
  // Every source is collected (the checklist needs them all); the ones switched off are only hidden when drawing.
  if (need) {
    if (intraday) buckets(tradingDay, 6, 'D', (age, hi) => (age === 0 ? (hi ? 'PDH' : 'PDL') : hi ? 'D High' : 'D Low'));
    if (step < 4 * 3600e3) buckets((t) => Math.floor(loc(t) / (4 * 3600e3)), 12, '4', (a, hi) => (hi ? '4H High' : '4H Low'));
    if (step < 3600e3) buckets((t) => Math.floor(loc(t) / 3600e3), 24, '1', (a, hi) => (hi ? '1H High' : '1H Low'));
  }
  // killzones
  if (step <= 3600e3 && (i.kz || need)) {
    for (let z = 0; z < 5; z++) {
      if (!i[`k${z}on`]) continue;
      const s = mins(i[`k${z}s`]), e = mins(i[`k${z}e`]), name = i[`k${z}name`] || '', color = i[`k${z}c`];
      let cur: (Box & { hiI: number; loI: number }) | null = null; const done: (Box & { hiI: number; loI: number })[] = [];
      for (let x = N0; x < n; x++) {
        const m = Math.floor(((loc(bars[x].t) % 86400000) + 86400000) % 86400000 / 60000);
        const inside = s < e ? m >= s && m < e : s > e ? m >= s || m < e : false;
        if (cur && (!inside || bars[x].t - bars[cur.z].t > 6 * 3600e3)) { cur.open = false; done.push(cur); cur = null; }
        if (!inside) continue;
        inZone[x] = 1;
        if (!cur) cur = { name, color, a: x, z: x, hi: bars[x].h, lo: bars[x].l, hiI: x, loI: x, open: true };
        cur.z = x;
        if (bars[x].h > cur.hi) { cur.hi = bars[x].h; cur.hiI = x; }
        if (bars[x].l < cur.lo) { cur.lo = bars[x].l; cur.loI = x; }
      }
      if (i.kz) { boxes.push(...done); if (cur) boxes.push(cur); }
      if (need) for (const d of done.slice(-4)) {
        levels.push({ price: d.hi, idx: d.hiI, from: d.z + 1, side: 1, label: name + ' High', swept: -1, src: 'K' });
        levels.push({ price: d.lo, idx: d.loI, from: d.z + 1, side: -1, label: name + ' Low', swept: -1, src: 'K' });
      }
    }
  }
  // Data highs / lows: the first 1-minute candle after a data release, fetched separately because the chart may be on any timeframe.
  if (need && data && data.length && step <= 3600e3 && n) {
    const lastT = bars[n - 1].t, keep = (i.dataDays || 10) * 86400000;
    for (const e of data) {
      if (e.t > lastT || e.t < lastT - keep) continue;
      // The chart candle that holds the data candle, or the first one after it.
      let a = N0, z = n - 1;
      while (a < z) { const m = (a + z) >> 1; if (bars[m].t + step > e.t) z = m; else a = m + 1; }
      // A candle that began before the release also holds earlier prices, so sweeps are only judged from the next one.
      const from = bars[a].t < e.t ? a + 1 : a;
      levels.push({ price: e.hi, idx: a, from, side: 1, label: 'Data high', swept: -1, src: 'N' });
      levels.push({ price: e.lo, idx: a, from, side: -1, label: 'Data low', swept: -1, src: 'N' });
    }
  }
  for (const l of levels) for (let x = l.from; x < n; x++) if (l.side > 0 ? bars[x].h > l.price : bars[x].l < l.price) { l.swept = x; break; }

  // fair value gaps
  const fvg: Gap[] = [], ifvg: Gap[] = [], gaps: Gap[] = [];
  if (i.fvg || i.chk) {
    let open: Gap[] = [];
    // Only closed candles count: the last bar is still forming, and judging it would make gaps appear, vanish and change colour with every tick.
    for (let x = Math.max(N0 + 2, 2); x < n - 1; x++) {
      const b = bars[x];
      for (const g of open) {
        // A gap nobody has closed through after three box lengths is stale: it no longer counts and cannot invert later.
        if (g.inv < 0 && x - g.start > 3 * i.fvgLen) { g.dead = x; continue; }
        if (g.inv < 0) { if (g.bull ? b.c < g.bot : b.c > g.top) g.inv = x; }
        else if (g.dead < 0 && (g.bull ? b.c > g.top : b.c < g.bot)) g.dead = x;
      }
      if (open.length > 400 || (x & 63) === 0) open = open.filter((g) => g.dead < 0).slice(-300);
      // Three candles that straddle a session break form an opening gap, not a fair value gap.
      if (b.t - bars[x - 2].t > (step >= 86400000 ? 5 * step : 2 * step + 45 * 60000)) continue;
      let g: Gap | null = null;
      if (b.l > bars[x - 2].h) g = { bot: bars[x - 2].h, top: b.l, start: x - 1, bull: true, inv: -1, dead: -1 };
      else if (b.h < bars[x - 2].l) g = { top: bars[x - 2].l, bot: b.h, start: x - 1, bull: false, inv: -1, dead: -1 };
      if (g) { open.push(g); gaps.push(g); }
    }
    if (i.fvg) for (const g of open) { if (g.dead >= 0) continue; if (g.inv < 0) fvg.push(g); else ifvg.push(g); }
    ifvg.sort((a, b) => a.inv - b.inv);
  }
  const smt = aux && aux.length ? computeSmt(bars, aux, i) : [];
  return { levels, boxes, fvg, ifvg, smt, setups: i.chk ? computeSetups(bars, i, step, tick, levels, gaps, smt, inZone, loc) : [] };
}

export interface IctAlert { stage: 'forming' | 'confirmed'; short: boolean; score: number; entry: number; stop: number; target: number; label: string; at: number }
/**
 * For the background alarm. 'confirmed': the candle that just closed gave an A+ entry.
 * 'forming': the candle forming now would give one if it closed at the current price.
 */
export function scanIct(bars: Bar[], inputs: Record<string, any>, step: number, tick: number, aux: Bar[] | null, data: DataLv[] | null = null): IctAlert[] {
  const n = bars.length, res: IctAlert[] = [];
  if (n < 60 || !step) return res;
  const i = { ...inputs, chk: true };
  const pick = (d: Data, t: number, stage: IctAlert['stage'], src: Bar[]) => { for (const s of d.setups) if (s.aplus && s.t === t) res.push({ stage, short: s.s > 0, score: s.score, entry: s.entry, stop: s.stop, target: s.target, label: s.label, at: src[s.x0].t }); };
  pick(compute(bars, i, step, aux, tick, data), n - 2, 'confirmed', bars);
  // Pretend the forming candle closed here by adding an empty candle after it.
  const b = bars[n - 1], next = bars.concat({ t: b.t + step, o: b.c, h: b.c, l: b.c, c: b.c, v: 0 });
  pick(compute(next, i, step, aux, tick, data), n - 1, 'forming', next);
  return res;
}

export function renderIct(v: DView, inst: IndicatorInstance, from: number, to: number, step: number) {
  const out = inst._out as object, i = inst.inputs, bars = v.bars, n = bars.length, ctx = v.ctx;
  if (!out || !n) return;
  let d = cache.get(out);
  if (!d) {
    // SMT needs candles that line up in time, so it is skipped on tick, range and volume charts.
    const sym = v.tf.unit === 'tick' || v.tf.unit === 'range' || v.tf.unit === 'volume' ? '' : smtSymbol(i, v.info.symbol);
    d = compute(bars, i, step, sym && v.aux ? v.aux(sym) : null, v.info.tickSize || 0.01, intradayTime(v.tf.unit) ? dataLevels.get(v.info.symbol) : null); cache.set(out, d);
  }
  const last = bars[n - 1].c, tick = v.info.tickSize || 0.01;
  ctx.font = `${v.fontSize}px ${v.font}`;

  // killzone boxes
  for (const b of d.boxes) {
    if (b.z < from - 1 || b.a > to + 1) continue;
    const x0 = v.xOfI(b.a - 0.5), x1 = v.xOfI(b.z + 0.5), y0 = v.y(b.hi), y1 = v.y(b.lo);
    ctx.fillStyle = setAlpha(b.color, 1 - i.boxT / 100); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = setAlpha(b.color, Math.min(1, (1 - i.boxT / 100) * 4)); ctx.lineWidth = 1; ctx.setLineDash([]); ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(x1 - x0), Math.round(y1 - y0));
    if (i.kzText && x1 - x0 > 24) { ctx.fillStyle = setAlpha(b.color, 1 - i.textT / 100); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(b.name, (x0 + x1) / 2, Math.min(y0, y1) - 3); }
  }

  // fair value gaps
  const gap = (g: Gap, start: number, color: string) => {
    if (start + i.fvgLen < from || g.start > to) return;
    const x0 = v.xOfI(start - 0.5), x1 = v.xOfI(start + i.fvgLen), y0 = v.y(g.top), y1 = v.y(g.bot);
    // An inverted gap stays anchored to the candles that made it: a faint lead-in up to the candle that closed through it.
    if (start > g.start) { const xs = v.xOfI(g.start - 0.5); ctx.fillStyle = setAlpha(color, parseAlpha(color) * 0.45); ctx.fillRect(xs, y0, x0 - xs, y1 - y0); }
    ctx.fillStyle = color; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    if (i.size && g.top - g.bot >= i.minPts) { ctx.fillStyle = v.text; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(v.fmtP(g.top - g.bot), x1 - 4, (y0 + y1) / 2); }
  };
  if (i.maxFvg > 0) for (const g of d.fvg.slice(-i.maxFvg)) gap(g, g.start, g.bull ? i.bull : i.bear);
  if (i.maxIfvg > 0) for (const g of d.ifvg.slice(-i.maxIfvg)) gap(g, g.inv, i.inv);

  // SMT divergences
  if (i.smt && i.smtMax > 0 && d.smt.length) {
    const name = 'SMT ' + root(smtSymbol(i, v.info.symbol));
    ctx.lineWidth = i.smtW; ctx.setLineDash([]); ctx.lineCap = 'round';
    for (const s of d.smt.slice(-i.smtMax)) {
      if (s.b < from - 1 || s.a > to + 1) continue;
      const col = s.bull ? i.smtBull : i.smtBear, x0 = v.xOfI(s.a), x1 = v.xOfI(s.b), y0 = v.y(s.pa), y1 = v.y(s.pb);
      ctx.strokeStyle = col; ctx.setLineDash(s.live ? [5, 5] : []); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; for (const [x, y] of [[x0, y0], [x1, y1]]) { ctx.beginPath(); ctx.arc(x, y, i.smtW + 1, 0, 7); ctx.fill(); }
      if (i.smtLabel) { ctx.textAlign = 'center'; ctx.textBaseline = s.bull ? 'top' : 'bottom'; ctx.fillText(s.live ? name + ' (live)' : name, (x0 + x1) / 2, (s.bull ? Math.max(y0, y1) : Math.min(y0, y1)) + (s.bull ? 6 : -6)); }
    }
    ctx.lineCap = 'butt'; ctx.lineWidth = 1;
  }

  if (i.chk) drawSetups(v, d, i, from, to);

  // liquidity levels
  if (!i.liq) return;
  const shown = d.levels.filter((l) => (l.src === 'N' ? i.srcN !== false : i['src' + l.src]));
  let buys: Level[], sells: Level[];
  if (i.major) {
    buys = shown.filter((l) => l.side > 0 && l.swept < 0 && l.price >= last).sort((a, b) => a.price - b.price);
    sells = shown.filter((l) => l.side < 0 && l.swept < 0 && l.price <= last).sort((a, b) => b.price - a.price);
  } else {
    buys = shown.filter((l) => l.side > 0).sort((a, b) => b.idx - a.idx);
    sells = shown.filter((l) => l.side < 0).sort((a, b) => b.idx - a.idx);
  }
  const merge = (list: Level[]) => {
    const res: Level[] = [];
    for (const l of list) {
      const m = res.find((r) => Math.abs(r.price - l.price) < tick / 2 && r.swept === l.swept);
      if (m) { if (!m.label.includes(l.label)) m.label += ' / ' + l.label; m.idx = Math.min(m.idx, l.idx); }
      else if (res.length < i.n) res.push({ ...l });
    }
    return res;
  };
  ctx.lineWidth = i.lw; ctx.setLineDash(i.ls === 'Dashed' ? [6, 4] : i.ls === 'Dotted' ? [2, 3] : []);
  for (const l of [...merge(buys), ...merge(sells)]) {
    const y = Math.round(v.y(l.price)) + 0.5, x0 = v.xOfI(l.idx), x1 = l.swept >= 0 ? v.xOfI(l.swept) : v.W, col = l.side > 0 ? i.buy : i.sell;
    if (x1 < 0) continue;
    ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(Math.max(x0, -10), y); ctx.lineTo(x1, y); ctx.stroke();
    if (i.labels) { ctx.fillStyle = col; ctx.textAlign = 'right'; ctx.textBaseline = l.side > 0 ? 'bottom' : 'top'; ctx.fillText(l.label, x1 - 6, y + (l.side > 0 ? -3 : 3)); }
  }
  ctx.setLineDash([]);
}

const UP = '#2ebd85', DOWN = '#f6465d';
function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

/** A+ setups on the chart (entry, stop, target, outcome) and the live checklist panel. */
function drawSetups(v: DView, d: Data, i: any, from: number, to: number) {
  const ctx = v.ctx, n = v.bars.length, gold = i.chkCol || '#f5b83d', fs = v.fontSize;
  const list = d.setups.filter((s) => s.aplus).slice(-Math.max(0, i.chkMax));
  for (const s of list) {
    if (s.end < from - 2 || s.x0 > to + 2) continue;
    const short = s.s > 0, x0 = v.xOfI(s.t - 0.5), x1 = Math.max(v.xOfI(Math.min(s.end, s.t + 80) + 0.5), x0 + 70);
    const yE = v.y(s.entry), yS = v.y(s.stop), yT = v.y(s.target), rr = Math.abs(s.target - s.entry) / Math.abs(s.stop - s.entry);
    ctx.setLineDash([]);
    if (i.chkBox) {
      ctx.fillStyle = setAlpha(UP, s.result < 0 ? 0.06 : 0.14); ctx.fillRect(x0, Math.min(yE, yT), x1 - x0, Math.abs(yT - yE));
      ctx.fillStyle = setAlpha(DOWN, s.result > 0 ? 0.06 : 0.14); ctx.fillRect(x0, Math.min(yE, yS), x1 - x0, Math.abs(yS - yE));
      ctx.lineWidth = 1;
      for (const [y, c] of [[yT, UP], [yS, DOWN], [yE, gold]] as [number, string][]) { ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(x1, Math.round(y) + 0.5); ctx.stroke(); }
      ctx.font = `${fs}px ${v.font}`; ctx.textAlign = 'right';
      ctx.fillStyle = UP; ctx.textBaseline = short ? 'bottom' : 'top'; ctx.fillText(`Target ${v.fmtP(s.target)}  ${rr.toFixed(1)}R${s.result > 0 ? '  ✓ hit' : ''}`, x1 - 5, yT + (short ? -3 : 3));
      ctx.fillStyle = DOWN; ctx.textBaseline = short ? 'top' : 'bottom'; ctx.fillText(`Stop ${v.fmtP(s.stop)}${s.result < 0 ? '  ✗ stopped' : ''}`, x1 - 5, yS + (short ? 3 : -3));
    }
    // the sweep: a dotted lead from the swept extreme to the entry candle
    const xs = v.xOfI(s.xe), ys = v.y(s.E);
    ctx.strokeStyle = gold; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(xs, ys); ctx.lineTo(x0, ys); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = gold; ctx.beginPath(); ctx.moveTo(xs, ys + (short ? -9 : 9)); ctx.lineTo(xs - 5, ys + (short ? -17 : 17)); ctx.lineTo(xs + 5, ys + (short ? -17 : 17)); ctx.closePath(); ctx.fill();
    // badge
    const text = `A+ ${short ? 'SHORT' : 'LONG'}  ${s.score}/8`;
    ctx.font = `700 ${fs + 1}px ${v.font}`;
    const w = ctx.measureText(text).width + 20, hh = fs + 12, bx = x0, by = short ? Math.min(yS, ys) - hh - 22 : Math.max(yS, ys) + 22;
    const g = ctx.createLinearGradient(bx, by, bx, by + hh); g.addColorStop(0, setAlpha(gold, 1)); g.addColorStop(1, setAlpha(gold, 0.78));
    ctx.save(); ctx.shadowColor = setAlpha(gold, 0.55); ctx.shadowBlur = 14; ctx.fillStyle = g; pill(ctx, bx, by, w, hh, hh / 2); ctx.fill(); ctx.restore();
    ctx.fillStyle = '#14161c'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, bx + 10, by + hh / 2 + 0.5);
    ctx.font = `${fs}px ${v.font}`; ctx.fillStyle = setAlpha(v.text, 0.7); ctx.fillText(s.label + ' swept', bx + w + 8, by + hh / 2 + 0.5);
  }

  // checklist panel for the most recent sweep
  if (i.chkPanel === 'Hidden') return;
  const W = Math.max(3, i.chkWin | 0), cur = d.setups.length ? d.setups[d.setups.length - 1] : null, live = cur && cur.x0 >= n - 1 - 3 * W ? cur : null;
  const rowH = fs + 9, pw = 214, ph = 46 + (live ? CHECKS.length * rowH + 30 : rowH + 4), pos = String(i.chkPanel);
  const px = pos.endsWith('left') ? 10 : v.W - pw - 10, py = pos.startsWith('Top') ? v.top + (pos.endsWith('left') ? 76 : 10) : v.top + v.H - ph - 10;
  ctx.save();
  ctx.fillStyle = setAlpha(v.bg, 0.88); ctx.strokeStyle = setAlpha(v.text, 0.16); ctx.lineWidth = 1; pill(ctx, px + 0.5, py + 0.5, pw, ph, 9); ctx.fill(); ctx.stroke();
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${fs - 1}px ${v.font}`; ctx.fillStyle = setAlpha(v.text, 0.55); ctx.fillText('REVERSAL CHECKLIST', px + 12, py + 15);
  ctx.font = `${fs}px ${v.font}`;
  if (!live) { ctx.fillStyle = setAlpha(v.text, 0.7); ctx.fillText('Waiting for a liquidity sweep', px + 12, py + 36); ctx.restore(); return; }
  ctx.fillStyle = live.s > 0 ? DOWN : UP; ctx.fillText(`${live.s > 0 ? 'Short' : 'Long'} idea`, px + 12, py + 33);
  ctx.fillStyle = setAlpha(v.text, 0.7); ctx.fillText('  ' + live.label + ' swept', px + 12 + ctx.measureText(`${live.s > 0 ? 'Short' : 'Long'} idea`).width, py + 33);
  CHECKS.forEach((name, k) => {
    const y = py + 46 + k * rowH + rowH / 2, on = live.checks[k], b = fs + 1;
    pill(ctx, px + 12.5, Math.round(y - b / 2) + 0.5, b, b, 3);
    if (on) { ctx.fillStyle = gold; ctx.fill(); ctx.strokeStyle = '#14161c'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(px + 12 + b * 0.24, y + 0.5); ctx.lineTo(px + 12 + b * 0.43, y + b * 0.2); ctx.lineTo(px + 12 + b * 0.78, y - b * 0.2); ctx.stroke(); ctx.lineWidth = 1; }
    else { ctx.strokeStyle = setAlpha(v.text, 0.4); ctx.stroke(); }
    ctx.fillStyle = on ? v.text : setAlpha(v.text, 0.6); ctx.fillText(name, px + 12 + b + 9, y + 0.5);
  });
  const fy = py + ph - 16, ok = live.score >= i.chkMin;
  ctx.font = `700 ${fs}px ${v.font}`; ctx.fillStyle = ok ? gold : setAlpha(v.text, 0.75);
  ctx.fillText(`${live.score} / 8` + (ok ? (live.aplus ? '   A+ setup' : '   A+ once it closes back') : `   needs ${i.chkMin} for A+`), px + 12, fy);
  ctx.restore();
}
