import { Bar, SymbolInfo, Timeframe } from '../types';
import { fmtCompact, fmtDuration, uid, withAlpha, clone } from '../util';

export interface DPoint { t: number; p: number }
export interface Drawing { id: string; type: string; points: DPoint[]; style: Record<string, any>; locked?: boolean; hidden?: boolean; _bb?: number[] }
export interface XY { x: number; y: number }
export interface DView {
  ctx: CanvasRenderingContext2D;
  W: number; top: number; H: number;
  bars: Bar[]; info: SymbolInfo; tf: Timeframe;
  x(t: number): number; y(p: number): number;
  tOf(x: number): number; pOf(y: number): number;
  iOfT(t: number): number; xOfI(i: number): number;
  fmtP(p: number): string; fmtT(t: number): string;
  text: string; bg: string; font: string; fontSize: number;
  /** Candles of another symbol on this chart's timeframe (null until they are loaded). */
  aux?(symbol: string): Bar[] | null;
}
export interface Field { key: string; label: string; type: 'color' | 'width' | 'dash' | 'bool' | 'number' | 'text' | 'textarea' | 'select' | 'levels' | 'section'; options?: (string | [any, string])[]; min?: number; max?: number; step?: number }
export interface FibLevel { v: number; color: string; on: boolean }
export interface ToolDef {
  id: string; name: string; group: string;
  /** number of clicks; 0 = any number (double click ends), -1 = freehand drag */
  points: number;
  style: Record<string, any>; fields: Field[];
  draw(d: Drawing, p: XY[], v: DView, sel: boolean): void;
  hit(d: Drawing, p: XY[], x: number, y: number, v: DView): boolean;
  handles?(d: Drawing, p: XY[], v: DView): XY[];
  axis?(d: Drawing): { p: number; color: string }[];
  init?(d: Drawing, v: DView): void;
  transient?: boolean; asksText?: boolean;
}

const TOL = 6;
const DASH = [[], [6, 4], [2, 3]];
const LINE: Field[] = [{ key: 'color', label: 'Line', type: 'color' }, { key: 'width', label: 'Width', type: 'width' }, { key: 'dash', label: 'Style', type: 'dash' }];
const FILL: Field[] = [{ key: 'fillOn', label: 'Fill', type: 'bool' }, { key: 'fill', label: 'Fill colour', type: 'color' }];
const TEXT: Field[] = [{ key: 'text', label: 'Text', type: 'textarea' }, { key: 'textColor', label: 'Text colour', type: 'color' }, { key: 'fontSize', label: 'Font size', type: 'number', min: 8, max: 64 }];
const BLUE = '#4c9dff';

function pen(ctx: CanvasRenderingContext2D, s: any) {
  ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 1;
  ctx.setLineDash(DASH[s.dash || 0].map((x) => x * Math.max(1, (s.width || 1) * 0.8)));
}
function seg(ctx: CanvasRenderingContext2D, a: XY, b: XY) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
export function distSeg(px: number, py: number, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a.x) * dx + (py - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
}
function extend(a: XY, b: XY, left: boolean, right: boolean): [XY, XY] {
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
  if (!l) return [a, b];
  const k = 30000 / l;
  return [left ? { x: a.x - dx * k, y: a.y - dy * k } : a, right ? { x: b.x + dx * k, y: b.y + dy * k } : b];
}
function inBox(x: number, y: number, a: XY, b: XY, pad = 0) {
  return x >= Math.min(a.x, b.x) - pad && x <= Math.max(a.x, b.x) + pad && y >= Math.min(a.y, b.y) - pad && y <= Math.max(a.y, b.y) + pad;
}
function nearBoxEdge(x: number, y: number, a: XY, b: XY) { return inBox(x, y, a, b, TOL) && !inBox(x, y, { x: Math.min(a.x, b.x) + TOL, y: Math.min(a.y, b.y) + TOL }, { x: Math.max(a.x, b.x) - TOL, y: Math.max(a.y, b.y) - TOL }); }
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
/** Multi-line text box. Returns its bounding box [x, y, w, h]. */
function textBox(v: DView, lines: string[], x: number, y: number, o: { color?: string; bg?: string; border?: string; size?: number; align?: 'left' | 'center' | 'right'; valign?: 'top' | 'middle' | 'bottom'; pad?: number; bold?: boolean } = {}): number[] {
  const ctx = v.ctx, size = o.size || v.fontSize, pad = o.pad ?? (o.bg || o.border ? 6 : 0), lh = Math.round(size * 1.35);
  ctx.font = `${o.bold ? '600 ' : ''}${size}px ${v.font}`;
  let w = 0; for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
  const bw = w + pad * 2, bh = lines.length * lh + pad * 2;
  const bx = o.align === 'center' ? x - bw / 2 : o.align === 'right' ? x - bw : x;
  const by = o.valign === 'middle' ? y - bh / 2 : o.valign === 'bottom' ? y - bh : y;
  ctx.setLineDash([]);
  if (o.bg) { ctx.fillStyle = o.bg; rr(ctx, bx, by, bw, bh, 4); ctx.fill(); }
  if (o.border) { ctx.strokeStyle = o.border; ctx.lineWidth = 1; rr(ctx, bx, by, bw, bh, 4); ctx.stroke(); }
  ctx.fillStyle = o.color || v.text; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  lines.forEach((l, i) => ctx.fillText(l, bx + pad, by + pad + lh * i + lh / 2));
  return [bx, by, bw, bh];
}
function lineText(v: DView, s: any, a: XY, b: XY) {
  if (!s.text) return;
  const ctx = v.ctx, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  let ang = Math.atan2(b.y - a.y, b.x - a.x); if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
  ctx.save(); ctx.translate(mx, my); ctx.rotate(ang);
  ctx.font = `${s.fontSize || 12}px ${v.font}`; ctx.fillStyle = s.textColor || s.color; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(String(s.text).split('\n')[0], 0, -4 - (s.width || 1) / 2);
  ctx.restore();
}
function arrowHead(ctx: CanvasRenderingContext2D, a: XY, b: XY, size: number) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.setLineDash([]); ctx.beginPath();
  ctx.moveTo(b.x - size * Math.cos(ang - 0.42), b.y - size * Math.sin(ang - 0.42)); ctx.lineTo(b.x, b.y);
  ctx.lineTo(b.x - size * Math.cos(ang + 0.42), b.y - size * Math.sin(ang + 0.42)); ctx.stroke();
}
const sign = (n: number) => (n > 0 ? '+' : '');
function priceStats(v: DView, a: number, b: number): string {
  const d = b - a, ticks = v.info.tickSize ? Math.round(d / v.info.tickSize) : 0;
  return `${sign(d)}${v.fmtP(d)} (${sign(d)}${((d / a) * 100).toFixed(2)}%)` + (ticks ? `  ${ticks} ticks` : '');
}
function timeStats(v: DView, t0: number, t1: number): string {
  const bars = Math.round(v.iOfT(t1) - v.iOfT(t0));
  return `${bars} bars, ${fmtDuration(t1 - t0)}`;
}
function barRange(v: DView, t0: number, t1: number): [number, number] {
  const a = Math.max(0, Math.ceil(v.iOfT(Math.min(t0, t1)) - 1e-6)), b = Math.min(v.bars.length - 1, Math.floor(v.iOfT(Math.max(t0, t1)) + 1e-6));
  return [a, b];
}

// ---------------------------------------------------------------- line family
function lineTool(id: string, name: string, preset: any): ToolDef {
  return {
    id, name, group: 'lines', points: 2,
    style: { color: BLUE, width: 2, dash: 0, extendLeft: false, extendRight: false, arrow: false, stats: false, text: '', textColor: '', fontSize: 12, ...preset },
    fields: [...LINE, { key: 'extendLeft', label: 'Extend left', type: 'bool' }, { key: 'extendRight', label: 'Extend right', type: 'bool' }, { key: 'arrow', label: 'Arrow head', type: 'bool' }, { key: 'stats', label: 'Show stats', type: 'bool' }, ...TEXT],
    draw(d, p, v) {
      if (p.length < 2) return;
      const s = d.style, [a, b] = extend(p[0], p[1], s.extendLeft, s.extendRight);
      pen(v.ctx, s); seg(v.ctx, a, b);
      if (s.arrow) arrowHead(v.ctx, p[0], p[1], 8 + s.width * 2);
      lineText(v, s, p[0], p[1]);
      if (s.stats) {
        const ang = (Math.atan2(p[0].y - p[1].y, p[1].x - p[0].x) * 180) / Math.PI;
        textBox(v, [priceStats(v, d.points[0].p, d.points[1].p), `${timeStats(v, d.points[0].t, d.points[1].t)}  ${ang.toFixed(1)}°`], p[1].x + 10, p[1].y, { bg: withAlpha(s.color, 0.16), color: v.text, valign: 'middle' });
      }
    },
    hit(d, p, x, y) { if (p.length < 2) return false; const [a, b] = extend(p[0], p[1], d.style.extendLeft, d.style.extendRight); return distSeg(x, y, a, b) < TOL; },
  };
}

const hline: ToolDef = {
  id: 'hline', name: 'Horizontal line', group: 'lines', points: 1,
  style: { color: BLUE, width: 1, dash: 0, text: '', textColor: '', fontSize: 12, showPrice: true },
  fields: [...LINE, { key: 'showPrice', label: 'Price label', type: 'bool' }, ...TEXT],
  draw(d, p, v) { pen(v.ctx, d.style); seg(v.ctx, { x: 0, y: p[0].y }, { x: v.W, y: p[0].y }); lineText(v, d.style, { x: v.W - 220, y: p[0].y }, { x: v.W - 20, y: p[0].y }); },
  hit: (d, p, x, y) => Math.abs(y - p[0].y) < TOL,
  handles: (d, p, v) => [{ x: Math.max(30, Math.min(v.W - 30, p[0].x)), y: p[0].y }],
  axis: (d) => (d.style.showPrice ? [{ p: d.points[0].p, color: d.style.color }] : []),
};
const hray: ToolDef = {
  id: 'hray', name: 'Horizontal ray', group: 'lines', points: 1,
  style: { color: BLUE, width: 1, dash: 0, text: '', textColor: '', fontSize: 12, showPrice: true },
  fields: hline.fields,
  draw(d, p, v) { pen(v.ctx, d.style); seg(v.ctx, p[0], { x: v.W, y: p[0].y }); lineText(v, d.style, p[0], { x: Math.max(p[0].x + 200, v.W), y: p[0].y }); },
  hit: (d, p, x, y) => Math.abs(y - p[0].y) < TOL && x > p[0].x - TOL,
  axis: (d) => (d.style.showPrice ? [{ p: d.points[0].p, color: d.style.color }] : []),
};
const vline: ToolDef = {
  id: 'vline', name: 'Vertical line', group: 'lines', points: 1,
  style: { color: BLUE, width: 1, dash: 0, showTime: true },
  fields: [...LINE, { key: 'showTime', label: 'Time label', type: 'bool' }],
  draw(d, p, v) {
    pen(v.ctx, d.style); seg(v.ctx, { x: p[0].x, y: v.top }, { x: p[0].x, y: v.top + v.H });
    if (d.style.showTime) textBox(v, [v.fmtT(d.points[0].t)], p[0].x, v.top + v.H - 4, { bg: d.style.color, color: '#fff', align: 'center', valign: 'bottom', pad: 4 });
  },
  hit: (d, p, x) => Math.abs(x - p[0].x) < TOL,
  handles: (d, p, v) => [{ x: p[0].x, y: Math.max(v.top + 30, Math.min(v.top + v.H - 30, p[0].y)) }],
};
const cross: ToolDef = {
  id: 'cross', name: 'Cross line', group: 'lines', points: 1,
  style: { color: BLUE, width: 1, dash: 0, showPrice: true },
  fields: [...LINE, { key: 'showPrice', label: 'Price label', type: 'bool' }],
  draw(d, p, v) { pen(v.ctx, d.style); seg(v.ctx, { x: 0, y: p[0].y }, { x: v.W, y: p[0].y }); seg(v.ctx, { x: p[0].x, y: v.top }, { x: p[0].x, y: v.top + v.H }); },
  hit: (d, p, x, y) => Math.abs(y - p[0].y) < TOL || Math.abs(x - p[0].x) < TOL,
  axis: (d) => (d.style.showPrice ? [{ p: d.points[0].p, color: d.style.color }] : []),
};

// ---------------------------------------------------------------- channels
function chanLines(p: XY[]): [XY, XY, XY, XY] | null {
  if (p.length < 2) return null;
  const a = p[0], b = p[1];
  let dy = 0;
  if (p.length > 2) dy = p[2].y - (b.x === a.x ? a.y : a.y + ((b.y - a.y) * (p[2].x - a.x)) / (b.x - a.x));
  return [a, b, { x: a.x, y: a.y + dy }, { x: b.x, y: b.y + dy }];
}
const channel: ToolDef = {
  id: 'channel', name: 'Parallel channel', group: 'channels', points: 3,
  style: { color: BLUE, width: 1, dash: 0, fillOn: true, fill: 'rgba(76,157,255,0.12)', mid: true, extendLeft: false, extendRight: false },
  fields: [...LINE, ...FILL, { key: 'mid', label: 'Middle line', type: 'bool' }, { key: 'extendLeft', label: 'Extend left', type: 'bool' }, { key: 'extendRight', label: 'Extend right', type: 'bool' }],
  draw(d, p, v) {
    const L = chanLines(p); if (!L) return;
    const s = d.style, ctx = v.ctx, [a, b] = extend(L[0], L[1], s.extendLeft, s.extendRight), [c, e] = extend(L[2], L[3], s.extendLeft, s.extendRight);
    if (p.length > 2 && s.fillOn) { ctx.fillStyle = s.fill; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(e.x, e.y); ctx.lineTo(c.x, c.y); ctx.closePath(); ctx.fill(); }
    pen(ctx, s); seg(ctx, a, b);
    if (p.length > 2) { seg(ctx, c, e); if (s.mid) { ctx.setLineDash([5, 5]); seg(ctx, { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, { x: (b.x + e.x) / 2, y: (b.y + e.y) / 2 }); } }
  },
  hit(d, p, x, y) { const L = chanLines(p); if (!L) return false; const s = d.style, [a, b] = extend(L[0], L[1], s.extendLeft, s.extendRight), [c, e] = extend(L[2], L[3], s.extendLeft, s.extendRight); return distSeg(x, y, a, b) < TOL || distSeg(x, y, c, e) < TOL; },
  handles: (d, p) => { const L = chanLines(p); return L && p.length > 2 ? [p[0], p[1], { x: (L[2].x + L[3].x) / 2, y: (L[2].y + L[3].y) / 2 }] : p; },
};
const regression: ToolDef = {
  id: 'regression', name: 'Regression trend', group: 'channels', points: 2,
  style: { color: BLUE, width: 1, dash: 0, fillOn: true, fill: 'rgba(76,157,255,0.10)', dev: 2 },
  fields: [...LINE, ...FILL, { key: 'dev', label: 'Deviation', type: 'number', min: 0, max: 10, step: 0.5 }],
  draw(d, p, v) {
    if (p.length < 2) return;
    const [i0, i1] = barRange(v, d.points[0].t, d.points[1].t), n = i1 - i0 + 1, ctx = v.ctx;
    if (n < 2) { pen(ctx, d.style); seg(ctx, p[0], p[1]); return; }
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { const c = v.bars[i0 + i].c; sx += i; sy += c; sxy += i * c; sxx += i * i; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx), icpt = (sy - slope * sx) / n;
    let dev = 0; for (let i = 0; i < n; i++) dev += (v.bars[i0 + i].c - (icpt + slope * i)) ** 2;
    dev = Math.sqrt(dev / n) * d.style.dev;
    const x0 = v.xOfI(i0), x1 = v.xOfI(i1), pa = icpt, pb = icpt + slope * (n - 1);
    if (d.style.fillOn && dev) { ctx.fillStyle = d.style.fill; ctx.beginPath(); ctx.moveTo(x0, v.y(pa + dev)); ctx.lineTo(x1, v.y(pb + dev)); ctx.lineTo(x1, v.y(pb - dev)); ctx.lineTo(x0, v.y(pa - dev)); ctx.fill(); }
    pen(ctx, d.style);
    if (dev) { seg(ctx, { x: x0, y: v.y(pa + dev) }, { x: x1, y: v.y(pb + dev) }); seg(ctx, { x: x0, y: v.y(pa - dev) }, { x: x1, y: v.y(pb - dev) }); }
    ctx.setLineDash([5, 5]); seg(ctx, { x: x0, y: v.y(pa) }, { x: x1, y: v.y(pb) });
    d._bb = [x0, Math.min(v.y(pa + dev), v.y(pb + dev)), x1 - x0, Math.abs(v.y(pa - dev) - v.y(pa + dev)) + Math.abs(v.y(pa) - v.y(pb))];
  },
  hit: (d, p, x, y) => !!d._bb && x >= d._bb[0] - TOL && x <= d._bb[0] + d._bb[2] + TOL && y >= d._bb[1] - TOL && y <= d._bb[1] + d._bb[3] + TOL,
};
const pitchfork: ToolDef = {
  id: 'pitchfork', name: 'Pitchfork', group: 'channels', points: 3,
  style: { color: BLUE, width: 1, dash: 0, fillOn: true, fill: 'rgba(76,157,255,0.10)' },
  fields: [...LINE, ...FILL],
  draw(d, p, v) {
    const ctx = v.ctx; pen(ctx, d.style);
    if (p.length < 3) { if (p.length === 2) seg(ctx, p[0], p[1]); return; }
    const m = { x: (p[1].x + p[2].x) / 2, y: (p[1].y + p[2].y) / 2 }, dx = m.x - p[0].x, dy = m.y - p[0].y;
    const far = (o: XY) => extend(o, { x: o.x + dx, y: o.y + dy }, false, true)[1];
    if (d.style.fillOn) { const b = far(p[1]), c = far(p[2]); ctx.fillStyle = d.style.fill; ctx.beginPath(); ctx.moveTo(p[1].x, p[1].y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(p[2].x, p[2].y); ctx.fill(); }
    seg(ctx, p[0], far(m)); seg(ctx, p[1], far(p[1])); seg(ctx, p[2], far(p[2])); seg(ctx, p[1], p[2]);
  },
  hit(d, p, x, y) {
    if (p.length < 3) return false;
    const m = { x: (p[1].x + p[2].x) / 2, y: (p[1].y + p[2].y) / 2 }, dx = m.x - p[0].x, dy = m.y - p[0].y;
    const far = (o: XY) => extend(o, { x: o.x + dx, y: o.y + dy }, false, true)[1];
    return distSeg(x, y, p[0], far(m)) < TOL || distSeg(x, y, p[1], far(p[1])) < TOL || distSeg(x, y, p[2], far(p[2])) < TOL || distSeg(x, y, p[1], p[2]) < TOL;
  },
};

// ---------------------------------------------------------------- fibonacci
const FIB_COLORS = ['#8a93a6', '#f6465d', '#f5a13d', '#2ebd85', '#2ec4b6', '#4c9dff', '#8a93a6', '#b07cf7', '#ee6fb0', '#f0cf4a', '#48cae4'];
const fibLevels = (vals: number[], on: number[]): FibLevel[] => vals.map((v, i) => ({ v, color: FIB_COLORS[i % FIB_COLORS.length], on: on.includes(v) }));
const FIB_FIELDS: Field[] = [{ key: 'width', label: 'Width', type: 'width' }, { key: 'dash', label: 'Style', type: 'dash' }, { key: 'fillOn', label: 'Background', type: 'bool' }, { key: 'prices', label: 'Show prices', type: 'bool' }, { key: 'extendLeft', label: 'Extend left', type: 'bool' }, { key: 'extendRight', label: 'Extend right', type: 'bool' }, { key: 'trend', label: 'Trend line', type: 'bool' }, { key: 'levels', label: 'Levels', type: 'levels' }];
function drawFib(d: Drawing, v: DView, xa: number, xb: number, priceOf: (lv: number) => number) {
  const s = d.style, ctx = v.ctx;
  const x0 = s.extendLeft ? 0 : Math.min(xa, xb), x1 = s.extendRight ? v.W : Math.max(xa, xb);
  const lv = (s.levels as FibLevel[]).filter((l) => l.on).slice().sort((a, b) => a.v - b.v);
  const ys = lv.map((l) => v.y(priceOf(l.v)));
  if (s.fillOn) for (let i = 1; i < lv.length; i++) { ctx.fillStyle = withAlpha(lv[i].color, 0.1); ctx.fillRect(x0, Math.min(ys[i - 1], ys[i]), x1 - x0, Math.abs(ys[i] - ys[i - 1])); }
  lv.forEach((l, i) => {
    pen(ctx, { color: l.color, width: s.width, dash: s.dash }); seg(ctx, { x: x0, y: ys[i] }, { x: x1, y: ys[i] });
    ctx.font = `${v.fontSize}px ${v.font}`; ctx.fillStyle = l.color; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    ctx.fillText(`${+l.v.toFixed(4)}` + (s.prices ? ` (${v.fmtP(priceOf(l.v))})` : ''), x0 + 4, ys[i] - 2);
  });
  d._bb = [x0, Math.min(...ys), x1 - x0, Math.max(...ys) - Math.min(...ys)];
}
const fibHit = (d: Drawing, p: XY[], x: number, y: number) => (!!d._bb && x >= d._bb[0] - TOL && x <= d._bb[0] + d._bb[2] + TOL && y >= d._bb[1] - TOL && y <= d._bb[1] + d._bb[3] + TOL) || (p.length > 1 && distSeg(x, y, p[0], p[1]) < TOL);
const fib: ToolDef = {
  id: 'fib', name: 'Fib retracement', group: 'fib', points: 2,
  style: { width: 1, dash: 0, fillOn: true, prices: true, extendLeft: false, extendRight: false, trend: true, levels: fibLevels([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618], [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) },
  fields: FIB_FIELDS,
  draw(d, p, v) {
    if (p.length < 2) return;
    const a = d.points[0].p, b = d.points[1].p;
    drawFib(d, v, p[0].x, p[1].x, (l) => b + (a - b) * l);
    if (d.style.trend) { pen(v.ctx, { color: '#8a93a6', width: 1, dash: 1 }); seg(v.ctx, p[0], p[1]); }
  },
  hit: fibHit,
};
const fibext: ToolDef = {
  id: 'fibext', name: 'Trend-based fib extension', group: 'fib', points: 3,
  style: { width: 1, dash: 0, fillOn: true, prices: true, extendLeft: false, extendRight: false, trend: true, levels: fibLevels([0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618], [0, 0.618, 1, 1.618, 2.618]) },
  fields: FIB_FIELDS,
  draw(d, p, v) {
    if (p.length < 2) return;
    pen(v.ctx, { color: '#8a93a6', width: 1, dash: 1 }); seg(v.ctx, p[0], p[1]);
    if (p.length < 3) return;
    seg(v.ctx, p[1], p[2]);
    const a = d.points[0].p, b = d.points[1].p, c = d.points[2].p;
    drawFib(d, v, p[1].x, p[2].x + Math.max(60, Math.abs(p[1].x - p[0].x)), (l) => c + (b - a) * l);
  },
  hit: (d, p, x, y) => fibHit(d, p, x, y) || (p.length > 2 && distSeg(x, y, p[1], p[2]) < TOL),
};
const fibtime: ToolDef = {
  id: 'fibtime', name: 'Fib time zones', group: 'fib', points: 2,
  style: { color: BLUE, width: 1, dash: 0 }, fields: LINE,
  draw(d, p, v) {
    if (p.length < 2) return;
    const i0 = v.iOfT(d.points[0].t), di = v.iOfT(d.points[1].t) - i0, ctx = v.ctx;
    d._bb = [];
    for (const f of [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]) {
      const x = v.xOfI(i0 + di * f); if (x < -50 || x > v.W + 50) continue;
      pen(ctx, d.style); seg(ctx, { x, y: v.top }, { x, y: v.top + v.H });
      ctx.fillStyle = d.style.color; ctx.font = `${v.fontSize}px ${v.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(String(f), x + 4, v.top + v.H - 4);
      d._bb.push(x);
    }
  },
  hit: (d, p, x) => !!d._bb && d._bb.some((lx) => Math.abs(lx - x) < TOL),
};

// ---------------------------------------------------------------- shapes
const SHAPE = { color: BLUE, width: 1, dash: 0, fillOn: true, fill: 'rgba(76,157,255,0.15)', text: '', textColor: '', fontSize: 12 };
const rect: ToolDef = {
  id: 'rect', name: 'Rectangle', group: 'shapes', points: 2, style: { ...SHAPE, extendRight: false, mid: false },
  fields: [...LINE, ...FILL, { key: 'extendRight', label: 'Extend right', type: 'bool' }, { key: 'mid', label: 'Middle line', type: 'bool' }, ...TEXT],
  draw(d, p, v) {
    if (p.length < 2) return;
    const s = d.style, ctx = v.ctx, x = Math.min(p[0].x, p[1].x), y = Math.min(p[0].y, p[1].y), w = s.extendRight ? v.W - x : Math.abs(p[1].x - p[0].x), h = Math.abs(p[1].y - p[0].y);
    if (s.fillOn) { ctx.fillStyle = s.fill; ctx.fillRect(x, y, w, h); }
    pen(ctx, s); ctx.strokeRect(x, y, w, h);
    if (s.mid) { ctx.setLineDash([5, 5]); seg(ctx, { x, y: y + h / 2 }, { x: x + w, y: y + h / 2 }); }
    if (s.text) textBox(v, String(s.text).split('\n'), x + w / 2, y + h / 2, { color: s.textColor || s.color, size: s.fontSize, align: 'center', valign: 'middle' });
  },
  hit(d, p, x, y, v) { if (p.length < 2) return false; const b = d.style.extendRight ? { x: v.W, y: p[1].y } : p[1], a = d.style.extendRight ? { x: Math.min(p[0].x, p[1].x), y: p[0].y } : p[0]; return d.style.fillOn ? inBox(x, y, a, b, TOL) : nearBoxEdge(x, y, a, b); },
  handles: (d, p) => (p.length < 2 ? p : [p[0], p[1], { x: p[0].x, y: p[1].y }, { x: p[1].x, y: p[0].y }]),
};
const ellipse: ToolDef = {
  id: 'ellipse', name: 'Ellipse', group: 'shapes', points: 2, style: { ...SHAPE }, fields: [...LINE, ...FILL, ...TEXT],
  draw(d, p, v) {
    if (p.length < 2) return;
    const s = d.style, ctx = v.ctx, cx = (p[0].x + p[1].x) / 2, cy = (p[0].y + p[1].y) / 2;
    ctx.beginPath(); ctx.ellipse(cx, cy, Math.abs(p[1].x - p[0].x) / 2, Math.abs(p[1].y - p[0].y) / 2, 0, 0, Math.PI * 2);
    if (s.fillOn) { ctx.fillStyle = s.fill; ctx.fill(); }
    pen(ctx, s); ctx.stroke();
    if (s.text) textBox(v, String(s.text).split('\n'), cx, cy, { color: s.textColor || s.color, size: s.fontSize, align: 'center', valign: 'middle' });
  },
  hit(d, p, x, y) {
    if (p.length < 2) return false;
    const rx = Math.abs(p[1].x - p[0].x) / 2 || 1, ry = Math.abs(p[1].y - p[0].y) / 2 || 1, nx = (x - (p[0].x + p[1].x) / 2) / rx, ny = (y - (p[0].y + p[1].y) / 2) / ry, r = Math.hypot(nx, ny);
    return d.style.fillOn ? r <= 1 + TOL / Math.min(rx, ry) : Math.abs(r - 1) < TOL / Math.min(rx, ry);
  },
};
function polyHit(p: XY[], x: number, y: number, closed: boolean) {
  for (let i = 1; i < p.length; i++) if (distSeg(x, y, p[i - 1], p[i]) < TOL) return true;
  return closed && p.length > 2 && distSeg(x, y, p[p.length - 1], p[0]) < TOL;
}
function inPoly(p: XY[], x: number, y: number) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i].y > y !== p[j].y > y && x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) c = !c;
  return c;
}
const triangle: ToolDef = {
  id: 'triangle', name: 'Triangle', group: 'shapes', points: 3, style: { ...SHAPE }, fields: [...LINE, ...FILL],
  draw(d, p, v) {
    const ctx = v.ctx; ctx.beginPath(); p.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    if (p.length > 2) { ctx.closePath(); if (d.style.fillOn) { ctx.fillStyle = d.style.fill; ctx.fill(); } }
    pen(ctx, d.style); ctx.stroke();
  },
  hit: (d, p, x, y) => polyHit(p, x, y, true) || (d.style.fillOn && p.length > 2 && inPoly(p, x, y)),
};
const polyline: ToolDef = {
  id: 'polyline', name: 'Polyline', group: 'shapes', points: 0, style: { ...SHAPE, fillOn: false, closed: false },
  fields: [...LINE, { key: 'closed', label: 'Closed', type: 'bool' }, ...FILL],
  draw(d, p, v) {
    const ctx = v.ctx, s = d.style; ctx.beginPath(); p.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    if (s.closed) ctx.closePath();
    if (s.fillOn) { ctx.fillStyle = s.fill; ctx.fill(); }
    pen(ctx, s); ctx.lineJoin = 'round'; ctx.stroke();
  },
  hit: (d, p, x, y) => polyHit(p, x, y, d.style.closed) || (d.style.fillOn && inPoly(p, x, y)),
};
function freehand(id: string, name: string, style: any): ToolDef {
  return {
    id, name, group: 'shapes', points: -1, style, fields: [{ key: 'color', label: 'Colour', type: 'color' }, { key: 'width', label: 'Width', type: 'number', min: 1, max: 60 }],
    draw(d, p, v) {
      if (p.length < 2) return;
      const ctx = v.ctx; ctx.beginPath(); ctx.moveTo(p[0].x, p[0].y);
      for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
      ctx.lineTo(p[p.length - 1].x, p[p.length - 1].y);
      ctx.strokeStyle = d.style.color; ctx.lineWidth = d.style.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]); ctx.stroke(); ctx.lineCap = 'butt';
    },
    hit: (d, p, x, y) => { for (let i = 1; i < p.length; i++) if (distSeg(x, y, p[i - 1], p[i]) < TOL + d.style.width / 2) return true; return false; },
    handles: () => [],
  };
}

// ---------------------------------------------------------------- annotations
const bbHit = (d: Drawing, p: XY[], x: number, y: number) => !!d._bb && x >= d._bb[0] - 3 && x <= d._bb[0] + d._bb[2] + 3 && y >= d._bb[1] - 3 && y <= d._bb[1] + d._bb[3] + 3;
const text: ToolDef = {
  id: 'text', name: 'Text', group: 'notes', points: 1, asksText: true,
  style: { text: 'Text', textColor: '#e6e9ef', fontSize: 14, bold: false, bgOn: false, bg: 'rgba(76,157,255,0.2)', borderOn: false, border: BLUE },
  fields: [...TEXT, { key: 'bold', label: 'Bold', type: 'bool' }, { key: 'bgOn', label: 'Background', type: 'bool' }, { key: 'bg', label: 'Background colour', type: 'color' }, { key: 'borderOn', label: 'Border', type: 'bool' }, { key: 'border', label: 'Border colour', type: 'color' }],
  draw(d, p, v) { const s = d.style; d._bb = textBox(v, String(s.text || ' ').split('\n'), p[0].x, p[0].y, { color: s.textColor, size: s.fontSize, bold: s.bold, bg: s.bgOn ? s.bg : undefined, border: s.borderOn ? s.border : undefined, pad: 6 }); },
  hit: bbHit, handles: (d, p) => [p[0]],
};
const callout: ToolDef = {
  id: 'callout', name: 'Callout', group: 'notes', points: 2, asksText: true,
  style: { text: 'Note', textColor: '#ffffff', fontSize: 13, bg: 'rgba(76,157,255,0.85)', color: BLUE, width: 1 },
  fields: [...TEXT, { key: 'bg', label: 'Background', type: 'color' }, { key: 'color', label: 'Pointer', type: 'color' }],
  draw(d, p, v) {
    if (p.length < 2) return;
    const s = d.style; pen(v.ctx, { color: s.color, width: s.width }); seg(v.ctx, p[0], p[1]);
    v.ctx.fillStyle = s.color; v.ctx.beginPath(); v.ctx.arc(p[0].x, p[0].y, 3, 0, 7); v.ctx.fill();
    d._bb = textBox(v, String(s.text || ' ').split('\n'), p[1].x, p[1].y, { color: s.textColor, size: s.fontSize, bg: s.bg, align: 'center', valign: 'middle', pad: 8 });
  },
  hit: (d, p, x, y) => bbHit(d, p, x, y) || (p.length > 1 && distSeg(x, y, p[0], p[1]) < TOL),
};
const pricelabel: ToolDef = {
  id: 'pricelabel', name: 'Price label', group: 'notes', points: 1,
  style: { bg: BLUE, textColor: '#ffffff', fontSize: 12 }, fields: [{ key: 'bg', label: 'Background', type: 'color' }, { key: 'textColor', label: 'Text colour', type: 'color' }, { key: 'fontSize', label: 'Font size', type: 'number', min: 8, max: 40 }],
  draw(d, p, v) {
    const s = d.style, ctx = v.ctx;
    ctx.fillStyle = s.bg; ctx.beginPath(); ctx.arc(p[0].x, p[0].y, 3, 0, 7); ctx.fill();
    ctx.strokeStyle = s.bg; ctx.lineWidth = 1; ctx.setLineDash([]); seg(ctx, p[0], { x: p[0].x + 14, y: p[0].y - 14 });
    d._bb = textBox(v, [v.fmtP(d.points[0].p)], p[0].x + 14, p[0].y - 14, { color: s.textColor, size: s.fontSize, bg: s.bg, valign: 'bottom', pad: 5 });
  },
  hit: (d, p, x, y) => bbHit(d, p, x, y) || Math.hypot(x - p[0].x, y - p[0].y) < 8,
};
function marker(id: string, name: string, up: boolean): ToolDef {
  return {
    id, name, group: 'notes', points: 1, style: { color: up ? '#2ebd85' : '#f6465d', size: 14, text: '', textColor: '', fontSize: 12 },
    fields: [{ key: 'color', label: 'Colour', type: 'color' }, { key: 'size', label: 'Size', type: 'number', min: 6, max: 60 }, ...TEXT],
    draw(d, p, v) {
      const s = d.style, ctx = v.ctx, z = s.size, k = up ? 1 : -1, x = p[0].x, y = p[0].y + k * 4;
      ctx.fillStyle = s.color; ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x - z * 0.6, y + k * z * 0.7); ctx.lineTo(x - z * 0.22, y + k * z * 0.7); ctx.lineTo(x - z * 0.22, y + k * z * 1.5);
      ctx.lineTo(x + z * 0.22, y + k * z * 1.5); ctx.lineTo(x + z * 0.22, y + k * z * 0.7); ctx.lineTo(x + z * 0.6, y + k * z * 0.7); ctx.closePath(); ctx.fill();
      d._bb = [x - z * 0.6, Math.min(y, y + k * z * 1.5), z * 1.2, z * 1.5];
      if (s.text) textBox(v, String(s.text).split('\n'), x, y + k * (z * 1.5 + 4), { color: s.textColor || s.color, size: s.fontSize, align: 'center', valign: up ? 'top' : 'bottom' });
    },
    hit: bbHit,
  };
}

// ---------------------------------------------------------------- measuring / trading
function rangeBox(v: DView, a: XY, b: XY, color: string, lines: string[]) {
  const ctx = v.ctx, x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  ctx.fillStyle = withAlpha(color, 0.14); ctx.fillRect(x, y, w, h);
  textBox(v, lines, x + w / 2, b.y < a.y ? y - 6 : y + h + 6, { bg: color, color: '#fff', align: 'center', valign: b.y < a.y ? 'bottom' : 'top', pad: 6 });
}
function measureTool(id: string, name: string, mode: 'price' | 'date' | 'both', transient = false): ToolDef {
  return {
    id, name, group: 'measure', points: 2, transient, style: { up: '#4c9dff', down: '#f6465d' },
    fields: [{ key: 'up', label: 'Up colour', type: 'color' }, { key: 'down', label: 'Down colour', type: 'color' }],
    draw(d, p, v) {
      if (p.length < 2) return;
      const ctx = v.ctx, P = d.points, color = mode === 'date' || P[1].p >= P[0].p ? d.style.up : d.style.down;
      const a = mode === 'date' ? { x: p[0].x, y: v.top } : mode === 'price' ? p[0] : p[0], b = mode === 'date' ? { x: p[1].x, y: v.top + v.H } : p[1];
      const lines: string[] = [];
      if (mode !== 'date') lines.push(priceStats(v, P[0].p, P[1].p));
      if (mode !== 'price') {
        lines.push(timeStats(v, P[0].t, P[1].t));
        const [i0, i1] = barRange(v, P[0].t, P[1].t); let vol = 0; for (let i = i0; i <= i1; i++) vol += v.bars[i].v;
        if (vol) lines.push('Vol ' + fmtCompact(vol));
      }
      if (mode === 'date') { ctx.fillStyle = withAlpha(color, 0.12); ctx.fillRect(Math.min(a.x, b.x), v.top, Math.abs(b.x - a.x), v.H); textBox(v, lines, (a.x + b.x) / 2, p[0].y, { bg: color, color: '#fff', align: 'center', valign: 'middle', pad: 6 }); }
      else rangeBox(v, a, b, color, lines);
      pen(ctx, { color, width: 1 });
      if (mode !== 'date') { const mx = (p[0].x + p[1].x) / 2; seg(ctx, { x: mx, y: p[0].y }, { x: mx, y: p[1].y }); arrowHead(ctx, { x: mx, y: p[0].y }, { x: mx, y: p[1].y }, 7); }
      if (mode !== 'price') { const my = mode === 'date' ? p[0].y + 22 : (p[0].y + p[1].y) / 2; seg(ctx, { x: p[0].x, y: my }, { x: p[1].x, y: my }); arrowHead(ctx, { x: p[0].x, y: my }, { x: p[1].x, y: my }, 7); }
    },
    hit: (d, p, x, y, v) => p.length > 1 && (mode === 'date' ? x >= Math.min(p[0].x, p[1].x) - TOL && x <= Math.max(p[0].x, p[1].x) + TOL && Math.abs(y - p[0].y) < 40 : inBox(x, y, p[0], p[1], TOL)),
  };
}
/** Contracts of a long/short position drawing: fixed, or sized so that the stop costs the chosen risk. */
export function positionQty(s: Record<string, any>, stopDist: number, pointValue: number): number {
  const per = stopDist * pointValue;
  if (!s.autoQty || !(per > 0)) return Math.max(1, Math.round(s.qty || 1));
  const risk = s.riskUnit === '%' ? ((s.account || 0) * (s.risk || 0)) / 100 : s.risk || 0;
  return Math.max(1, Math.floor(risk / per));
}
function positionTool(id: string, name: string, long: boolean): ToolDef {
  return {
    id, name, group: 'measure', points: 1,
    style: { profit: 'rgba(46,189,133,0.22)', loss: 'rgba(246,70,93,0.22)', color: '#8a93a6', qty: 1, textColor: '#ffffff', fontSize: 11, account: 25000, risk: 200, riskUnit: 'USD', autoQty: false, showTicks: true, showPct: true, showMoney: true, showAcct: false },
    fields: [{ key: 'profit', label: 'Target zone', type: 'color' }, { key: 'loss', label: 'Stop zone', type: 'color' }, { key: 'color', label: 'Entry line', type: 'color' }, { key: 'textColor', label: 'Text colour', type: 'color' }, { key: 'fontSize', label: 'Text size', type: 'number', min: 8, max: 24 },
      { key: '_l', label: 'Labels show', type: 'section' }, { key: 'showTicks', label: 'Ticks', type: 'bool' }, { key: 'showPct', label: 'Percent move', type: 'bool' }, { key: 'showMoney', label: 'Amount in dollars', type: 'bool' }, { key: 'showAcct', label: 'Amount as % of the account', type: 'bool' }],
    init(d, v) {
      const e = d.points[0], y = v.y(e.p), k = long ? 1 : -1, tk = v.info.tickSize || 0, r = (p: number) => (tk ? +(Math.round(p / tk) * tk).toFixed(8) : p);
      d.points = [e, { t: e.t, p: r(v.pOf(y + k * v.H * 0.1)) }, { t: e.t, p: r(v.pOf(y - k * v.H * 0.2)) }, { t: v.tOf(v.x(e.t) + Math.min(260, v.W * 0.25)), p: e.p }];
    },
    draw(d, p, v) {
      if (p.length < 4) return;
      const s = d.style, ctx = v.ctx, P = d.points, x0 = Math.min(p[0].x, p[3].x), x1 = Math.max(p[0].x, p[3].x), yE = p[0].y, yS = p[1].y, yT = p[2].y, w = x1 - x0;
      ctx.fillStyle = s.profit; ctx.fillRect(x0, Math.min(yE, yT), w, Math.abs(yT - yE));
      ctx.fillStyle = s.loss; ctx.fillRect(x0, Math.min(yE, yS), w, Math.abs(yS - yE));
      pen(ctx, { color: s.color, width: 1 }); seg(ctx, { x: x0, y: yE }, { x: x1, y: yE });
      const E = P[0].p, risk = Math.abs(E - P[1].p), rew = Math.abs(P[2].p - E), tick = v.info.tickSize || 0, pv = v.info.pointValue || 0;
      const qty = positionQty(s, risk, pv);
      const line = (label: string, price: number, dist: number) => { const usd = dist * pv * qty; return `${label} ${v.fmtP(price)}  ${v.fmtP(dist)}` + (s.showPct !== false ? ` (${((dist / E) * 100).toFixed(2)}%)` : '') + (tick && s.showTicks !== false ? `  ${Math.round(dist / tick)} ticks` : '') + (pv && s.showMoney !== false ? `  $${fmtCompact(usd)}` : '') + (pv && s.showAcct && s.account > 0 ? `  ${((usd / s.account) * 100).toFixed(2)}% acct` : ''); };
      const solid = (c: string) => withAlpha(c, 4);
      const tUp = yT < yE;
      textBox(v, [line('Target', P[2].p, rew)], x0 + w / 2, yT + (tUp ? -4 : 4), { bg: solid(s.profit), color: s.textColor, size: s.fontSize, align: 'center', valign: tUp ? 'bottom' : 'top', pad: 5 });
      textBox(v, [line('Stop', P[1].p, risk)], x0 + w / 2, yS + (tUp ? 4 : -4), { bg: solid(s.loss), color: s.textColor, size: s.fontSize, align: 'center', valign: tUp ? 'top' : 'bottom', pad: 5 });
      textBox(v, [`${long ? 'Long' : 'Short'} ${qty} @ ${v.fmtP(E)}   R/R ${risk ? (rew / risk).toFixed(2) : '—'}`], x0 + w / 2, yE, { bg: '#2a303c', color: '#e6e9ef', size: s.fontSize, align: 'center', valign: 'middle', pad: 5 });
      d._bb = [x0, Math.min(yT, yS), w, Math.abs(yT - yS)];
    },
    hit: (d, p, x, y) => !!d._bb && x >= d._bb[0] - TOL && x <= d._bb[0] + d._bb[2] + TOL && y >= d._bb[1] - TOL && y <= d._bb[1] + d._bb[3] + TOL,
    handles: (d, p) => (p.length < 4 ? p : [p[0], { x: p[0].x, y: p[1].y }, { x: p[0].x, y: p[2].y }, { x: p[3].x, y: p[0].y }]),
  };
}
const avwap: ToolDef = {
  id: 'avwap', name: 'Anchored VWAP', group: 'measure', points: 1,
  style: { color: '#f5a13d', width: 2, dash: 0, bands: 0, bandColor: '#8a93a6' },
  fields: [...LINE, { key: 'bands', label: 'Bands (std dev, 0 = off)', type: 'number', min: 0, max: 5, step: 0.5 }, { key: 'bandColor', label: 'Band colour', type: 'color' }],
  draw(d, p, v) {
    const ctx = v.ctx, i0 = Math.max(0, Math.round(v.iOfT(d.points[0].t))), s = d.style;
    let pv = 0, vol = 0, pv2 = 0; const pts: XY[] = [], up: XY[] = [], dn: XY[] = [];
    for (let i = i0; i < v.bars.length; i++) {
      const b = v.bars[i], tp = (b.h + b.l + b.c) / 3, w = b.v || 1; pv += tp * w; vol += w; pv2 += tp * tp * w;
      const m = pv / vol, x = v.xOfI(i);
      if (x < -20) continue; if (x > v.W + 20) break;
      pts.push({ x, y: v.y(m) });
      if (s.bands > 0) { const sd = Math.sqrt(Math.max(0, pv2 / vol - m * m)) * s.bands; up.push({ x, y: v.y(m + sd) }); dn.push({ x, y: v.y(m - sd) }); }
    }
    const path = (q: XY[]) => { ctx.beginPath(); q.forEach((o, i) => (i ? ctx.lineTo(o.x, o.y) : ctx.moveTo(o.x, o.y))); ctx.stroke(); };
    if (s.bands > 0) { pen(ctx, { color: s.bandColor, width: 1 }); path(up); path(dn); }
    pen(ctx, s); ctx.lineJoin = 'round'; path(pts);
    pen(ctx, { color: s.color, width: 1, dash: 2 }); seg(ctx, { x: p[0].x, y: v.top }, { x: p[0].x, y: v.top + v.H });
    (d as any)._path = pts;
  },
  hit(d, p, x, y) { const q: XY[] = (d as any)._path || []; for (let i = 1; i < q.length; i++) if (distSeg(x, y, q[i - 1], q[i]) < TOL) return true; return Math.abs(x - p[0].x) < 4; },
};
const vprofile: ToolDef = {
  id: 'vprofile', name: 'Fixed range volume profile', group: 'measure', points: 2,
  style: { rows: 30, up: 'rgba(46,189,133,0.5)', down: 'rgba(246,70,93,0.5)', poc: '#f0cf4a', box: 'rgba(138,147,166,0.08)', va: 70 },
  fields: [{ key: 'rows', label: 'Rows', type: 'number', min: 4, max: 300 }, { key: 'va', label: 'Value area %', type: 'number', min: 10, max: 100 }, { key: 'up', label: 'Up volume', type: 'color' }, { key: 'down', label: 'Down volume', type: 'color' }, { key: 'poc', label: 'Point of control', type: 'color' }, { key: 'box', label: 'Range background', type: 'color' }],
  draw(d, p, v) {
    if (p.length < 2) return;
    const [i0, i1] = barRange(v, d.points[0].t, d.points[1].t), ctx = v.ctx, s = d.style, xa = Math.min(p[0].x, p[1].x), xb = Math.max(p[0].x, p[1].x);
    if (i1 < i0) { ctx.fillStyle = s.box; ctx.fillRect(xa, v.top, xb - xa, v.H); d._bb = [xa, v.top, xb - xa, v.H]; return; }
    const prof = volumeProfile(v.bars, i0, i1, s.rows, s.va);
    const yTop = v.y(prof.hi), yBot = v.y(prof.lo);
    ctx.fillStyle = s.box; ctx.fillRect(xa, yTop, xb - xa, yBot - yTop);
    drawProfile(ctx, prof, v.y, xa, (xb - xa) * 0.9, 1, s.up, s.down, s.poc, xb);
    d._bb = [xa, yTop, xb - xa, yBot - yTop];
  },
  hit: bbHit,
};

export interface Profile { lo: number; hi: number; step: number; up: Float64Array; dn: Float64Array; max: number; poc: number; vaLo: number; vaHi: number }
export function volumeProfile(bars: Bar[], i0: number, i1: number, rows: number, vaPct: number): Profile {
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { if (bars[i].l < lo) lo = bars[i].l; if (bars[i].h > hi) hi = bars[i].h; }
  if (!(hi > lo)) hi = lo + 1e-9;
  const step = (hi - lo) / rows, up = new Float64Array(rows), dn = new Float64Array(rows);
  for (let i = i0; i <= i1; i++) {
    const b = bars[i], a = Math.max(0, Math.min(rows - 1, Math.floor((b.l - lo) / step))), z = Math.max(0, Math.min(rows - 1, Math.floor((b.h - lo) / step)));
    const share = (b.v || 1) / (z - a + 1), tgt = b.c >= b.o ? up : dn;
    for (let r = a; r <= z; r++) tgt[r] += share;
  }
  let max = 0, poc = 0, total = 0;
  for (let r = 0; r < rows; r++) { const t = up[r] + dn[r]; total += t; if (t > max) { max = t; poc = r; } }
  let a = poc, z = poc, acc = max;
  while (acc < (total * vaPct) / 100 && (a > 0 || z < rows - 1)) {
    const below = a > 0 ? up[a - 1] + dn[a - 1] : -1, above = z < rows - 1 ? up[z + 1] + dn[z + 1] : -1;
    if (above >= below) { z++; acc += above; } else { a--; acc += below; }
  }
  return { lo, hi, step, up, dn, max, poc, vaLo: a, vaHi: z };
}
/** dir = 1 grows right from x, -1 grows left. */
export function drawProfile(ctx: CanvasRenderingContext2D, pr: Profile, y: (p: number) => number, x: number, width: number, dir: number, upCol: string, dnCol: string, pocCol: string, pocTo: number) {
  if (!pr.max) return;
  for (let r = 0; r < pr.up.length; r++) {
    const y1 = y(pr.lo + r * pr.step), y0 = y(pr.lo + (r + 1) * pr.step), h = Math.max(1, Math.abs(y1 - y0) - 1), top = Math.min(y0, y1);
    const wu = (pr.up[r] / pr.max) * width, wd = (pr.dn[r] / pr.max) * width, inVa = r >= pr.vaLo && r <= pr.vaHi;
    ctx.globalAlpha = inVa ? 1 : 0.45;
    ctx.fillStyle = upCol; ctx.fillRect(dir > 0 ? x : x - wu, top, wu, h);
    ctx.fillStyle = dnCol; ctx.fillRect(dir > 0 ? x + wu : x - wu - wd, top, wd, h);
  }
  ctx.globalAlpha = 1;
  const py = Math.round((y(pr.lo + pr.poc * pr.step) + y(pr.lo + (pr.poc + 1) * pr.step)) / 2) + 0.5;
  ctx.strokeStyle = pocCol; ctx.lineWidth = 1.5; ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(pocTo, py); ctx.stroke();
}

export const TOOLS: ToolDef[] = [
  lineTool('trend', 'Trend line', {}), lineTool('ray', 'Ray', { extendRight: true }), lineTool('extended', 'Extended line', { extendLeft: true, extendRight: true }),
  lineTool('arrow', 'Arrow', { arrow: true }), lineTool('infoline', 'Info line', { stats: true }),
  hline, hray, vline, cross,
  channel, regression, pitchfork,
  fib, fibext, fibtime,
  rect, ellipse, triangle, polyline, freehand('brush', 'Brush', { color: BLUE, width: 2 }), freehand('highlighter', 'Highlighter', { color: 'rgba(240,207,74,0.35)', width: 18 }),
  text, callout, pricelabel, marker('arrowup', 'Arrow up', true), marker('arrowdown', 'Arrow down', false),
  positionTool('long', 'Long position', true), positionTool('short', 'Short position', false),
  measureTool('pricerange', 'Price range', 'price'), measureTool('daterange', 'Date range', 'date'), measureTool('datepricerange', 'Date and price range', 'both'),
  avwap, vprofile,
  measureTool('measure', 'Measure', 'both', true),
];
TOOLS.find((t) => t.id === 'arrow')!.group = 'lines';

export const TOOL_GROUPS: { id: string; name: string; tools: string[] }[] = [
  { id: 'lines', name: 'Lines', tools: ['trend', 'ray', 'extended', 'infoline', 'arrow', 'hline', 'hray', 'vline', 'cross'] },
  { id: 'channels', name: 'Channels', tools: ['channel', 'regression', 'pitchfork'] },
  { id: 'fib', name: 'Fibonacci', tools: ['fib', 'fibext', 'fibtime'] },
  { id: 'shapes', name: 'Shapes', tools: ['rect', 'ellipse', 'triangle', 'polyline', 'brush', 'highlighter'] },
  { id: 'notes', name: 'Annotations', tools: ['text', 'callout', 'pricelabel', 'arrowup', 'arrowdown'] },
  { id: 'measure', name: 'Positions and ranges', tools: ['long', 'short', 'pricerange', 'daterange', 'datepricerange', 'avwap', 'vprofile'] },
];

export const toolDef = (id: string) => TOOLS.find((t) => t.id === id);

export function newDrawing(type: string, defaults?: Record<string, any>): Drawing {
  const def = toolDef(type)!;
  return { id: uid(), type, points: [], style: { ...clone(def.style), ...(defaults ? clone(defaults) : {}) } };
}
