// Liquidity levels, killzone boxes, fair value gaps (FVG / IFVG) and SMT divergences against a second symbol.
import { Bar } from '../types';
import { setAlpha, tradingDay, tzOffset } from '../util';
import type { DView } from './drawings';
import type { IndicatorInstance, InputDef } from './indicators';

interface Level { price: number; idx: number; from: number; side: 1 | -1; label: string; swept: number }
interface Box { name: string; color: string; a: number; z: number; hi: number; lo: number; open: boolean }
interface Gap { top: number; bot: number; start: number; bull: boolean; inv: number; dead: number }
interface Smt { a: number; b: number; pa: number; pb: number; bull: boolean }
interface Data { levels: Level[]; boxes: Box[]; fvg: Gap[]; ifvg: Gap[]; smt: Smt[] }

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
  { key: 'smtInv', label: 'The two move in opposite directions (inverse)', type: 'bool', def: false },
  { key: 'smtLen', label: 'Swing strength (bars each side)', type: 'int', def: 3, min: 1, max: 30 },
  { key: 'smtDist', label: 'Max bars between the two swings', type: 'int', def: 80, min: 3, max: 2000 },
  { key: 'smtMax', label: 'Max SMT to show', type: 'int', def: 6, min: 0, max: 100 },
  { key: 'smtHide', label: 'Hide once price closes through it', type: 'bool', def: false },
  { key: 'smtLabel', label: 'Show labels', type: 'bool', def: true },
  { key: 'smtBear', label: 'Bearish SMT colour', type: 'color', def: '#f6465d' },
  { key: 'smtBull', label: 'Bullish SMT colour', type: 'color', def: '#2ebd85' },
  { key: 'smtW', label: 'Line width', type: 'int', def: 2, min: 1, max: 6 },
];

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
  if (!i.smtHide) return res;
  return res.filter((s) => { const lim = s.bull ? Math.min(s.pa, s.pb) : Math.max(s.pa, s.pb); for (let x = s.b + 1; x <= last; x++) if (s.bull ? bars[x].c < lim : bars[x].c > lim) return false; return true; });
}

function compute(bars: Bar[], i: any, step: number, aux: Bar[] | null): Data {
  const n = bars.length, N0 = Math.max(0, n - 6000), levels: Level[] = [], boxes: Box[] = [];
  const loc = (t: number) => t + tzOffset(t, i.tz);
  const buckets = (key: (t: number) => number, keep: number, label: (age: number, hi: boolean) => string) => {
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
      levels.push({ price: d.hi, idx: d.hiI, from: d.end, side: 1, label: label(age, true), swept: -1 });
      levels.push({ price: d.lo, idx: d.loI, from: d.end, side: -1, label: label(age, false), swept: -1 });
    });
  };
  const intraday = step < 86400000;
  if (i.liq) {
    if (i.srcD && intraday) buckets(tradingDay, 6, (age, hi) => (age === 0 ? (hi ? 'PDH' : 'PDL') : hi ? 'D High' : 'D Low'));
    if (i.src4 && step < 4 * 3600e3) buckets((t) => Math.floor(loc(t) / (4 * 3600e3)), 12, (a, hi) => (hi ? '4H High' : '4H Low'));
    if (i.src1 && step < 3600e3) buckets((t) => Math.floor(loc(t) / 3600e3), 24, (a, hi) => (hi ? '1H High' : '1H Low'));
  }
  // killzones
  if (step <= 3600e3 && (i.kz || (i.liq && i.srcK))) {
    for (let z = 0; z < 5; z++) {
      if (!i[`k${z}on`]) continue;
      const s = mins(i[`k${z}s`]), e = mins(i[`k${z}e`]), name = i[`k${z}name`] || '', color = i[`k${z}c`];
      let cur: (Box & { hiI: number; loI: number }) | null = null; const done: (Box & { hiI: number; loI: number })[] = [];
      for (let x = N0; x < n; x++) {
        const m = Math.floor(((loc(bars[x].t) % 86400000) + 86400000) % 86400000 / 60000);
        const inside = s < e ? m >= s && m < e : s > e ? m >= s || m < e : false;
        if (cur && (!inside || bars[x].t - bars[cur.z].t > 6 * 3600e3)) { cur.open = false; done.push(cur); cur = null; }
        if (!inside) continue;
        if (!cur) cur = { name, color, a: x, z: x, hi: bars[x].h, lo: bars[x].l, hiI: x, loI: x, open: true };
        cur.z = x;
        if (bars[x].h > cur.hi) { cur.hi = bars[x].h; cur.hiI = x; }
        if (bars[x].l < cur.lo) { cur.lo = bars[x].l; cur.loI = x; }
      }
      if (i.kz) { boxes.push(...done); if (cur) boxes.push(cur); }
      if (i.liq && i.srcK) for (const d of done.slice(-4)) {
        levels.push({ price: d.hi, idx: d.hiI, from: d.z + 1, side: 1, label: name + ' High', swept: -1 });
        levels.push({ price: d.lo, idx: d.loI, from: d.z + 1, side: -1, label: name + ' Low', swept: -1 });
      }
    }
  }
  for (const l of levels) for (let x = l.from; x < n; x++) if (l.side > 0 ? bars[x].h > l.price : bars[x].l < l.price) { l.swept = x; break; }

  // fair value gaps
  const fvg: Gap[] = [], ifvg: Gap[] = [];
  if (i.fvg) {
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
      if (b.l > bars[x - 2].h) open.push({ bot: bars[x - 2].h, top: b.l, start: x - 1, bull: true, inv: -1, dead: -1 });
      else if (b.h < bars[x - 2].l) open.push({ top: bars[x - 2].l, bot: b.h, start: x - 1, bull: false, inv: -1, dead: -1 });
    }
    for (const g of open) { if (g.dead >= 0) continue; if (g.inv < 0) fvg.push(g); else ifvg.push(g); }
    ifvg.sort((a, b) => a.inv - b.inv);
  }
  return { levels, boxes, fvg, ifvg, smt: aux && aux.length ? computeSmt(bars, aux, i) : [] };
}

export function renderIct(v: DView, inst: IndicatorInstance, from: number, to: number, step: number) {
  const out = inst._out as object, i = inst.inputs, bars = v.bars, n = bars.length, ctx = v.ctx;
  if (!out || !n) return;
  let d = cache.get(out);
  if (!d) {
    // SMT needs candles that line up in time, so it is skipped on tick, range and volume charts.
    const sym = v.tf.unit === 'tick' || v.tf.unit === 'range' || v.tf.unit === 'volume' ? '' : smtSymbol(i, v.info.symbol);
    d = compute(bars, i, step, sym && v.aux ? v.aux(sym) : null); cache.set(out, d);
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
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.fillStyle = col; for (const [x, y] of [[x0, y0], [x1, y1]]) { ctx.beginPath(); ctx.arc(x, y, i.smtW + 1, 0, 7); ctx.fill(); }
      if (i.smtLabel) { ctx.textAlign = 'center'; ctx.textBaseline = s.bull ? 'top' : 'bottom'; ctx.fillText(name, (x0 + x1) / 2, (s.bull ? Math.max(y0, y1) : Math.min(y0, y1)) + (s.bull ? 6 : -6)); }
    }
    ctx.lineCap = 'butt'; ctx.lineWidth = 1;
  }

  // liquidity levels
  if (!i.liq) return;
  let buys: Level[], sells: Level[];
  if (i.major) {
    buys = d.levels.filter((l) => l.side > 0 && l.swept < 0 && l.price >= last).sort((a, b) => a.price - b.price);
    sells = d.levels.filter((l) => l.side < 0 && l.swept < 0 && l.price <= last).sort((a, b) => b.price - a.price);
  } else {
    buys = d.levels.filter((l) => l.side > 0).sort((a, b) => b.idx - a.idx);
    sells = d.levels.filter((l) => l.side < 0).sort((a, b) => b.idx - a.idx);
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
