// Background alarm for the reversal checklist: watches several timeframes of each chart symbol, whatever the charts show.
import type { App } from './app';
import type { Feed, Subscription } from './data/feeds';
import { Bar, Timeframe, parseTf, tfKey, tfLabel, tfMs } from './types';
import { IctAlert, scanIct, smtSymbol } from './chart/ict';
import { beat } from './util';
import { dataLevels } from './datalevels';

interface Stream {
  key: string; symbol: string; name: string; tf: Timeframe; step: number; feed: Feed; auxSym: string;
  inputs: Record<string, any>; bars: Bar[]; aux: Bar[]; tick: number; subs: Subscription[]; dirty: boolean; ready: boolean;
}

export class SetupScanner {
  private streams = new Map<string, Stream>();
  private fired = new Set<string>();
  constructor(private app: App, private onAlert: (a: IctAlert, symbol: string, tf: Timeframe, tick: number) => void) {
    beat(() => { this.sync(); this.run(); }, 1000);
  }
  /** What is being watched right now, for display. */
  get watching(): string[] { return [...this.streams.values()].map((s) => `${s.symbol} ${tfLabel(s.tf)}`); }

  /** Brings the watched symbol / timeframe list in line with the indicators on the charts. */
  private sync() {
    const feed = this.app.feeds.active, want = new Map<string, { symbol: string; tf: Timeframe; inputs: Record<string, any> }>();
    for (const c of this.app.cells) for (const inst of c.cfg.indicators) {
      const i = inst.inputs;
      if (inst.type !== 'ict' || !inst.visible || !i.chk || !i.chkAlert) continue;
      for (const part of String(i.chkTfs || '').split(/[,;\s]+/)) {
        const tf = parseTf(part), ms = tf ? tfMs(tf) : 0;
        if (!tf || !ms || ms >= 86400000) continue;
        const symbol = c.cfg.symbol.trim().toUpperCase(), key = symbol + '|' + tfKey(tf);
        if (!want.has(key)) want.set(key, { symbol, tf, inputs: i });
      }
    }
    for (const [k, s] of this.streams) {
      const w = want.get(k);
      if (!w || s.feed !== feed || smtSymbol(w.inputs, s.symbol) !== s.auxSym) { for (const u of s.subs) u.unsubscribe(); this.streams.delete(k); }
      else s.inputs = w.inputs;
    }
    for (const [key, w] of want) if (!this.streams.has(key)) this.open(key, w.symbol, w.tf, w.inputs, feed);
  }

  private open(key: string, symbol: string, tf: Timeframe, inputs: Record<string, any>, feed: Feed) {
    const s: Stream = { key, symbol, name: symbol, tf, step: tfMs(tf), feed, auxSym: smtSymbol(inputs, symbol), inputs, bars: [], aux: [], tick: 0.01, subs: [], dirty: false, ready: false };
    this.streams.set(key, s);
    const live = () => this.streams.get(key) === s;
    const put = (list: Bar[], b: Bar) => { const n = list.length; if (n && list[n - 1].t === b.t) list[n - 1] = b; else if (!n || b.t > list[n - 1].t) list.push(b); s.dirty = true; };
    s.subs.push(feed.subscribe(symbol, tf, {
      onHistory: (bars, info) => { if (!live()) return; s.bars = bars.slice(); s.tick = info.tickSize || 0.01; s.name = info.symbol; s.ready = true; s.dirty = true; },
      onBar: (b) => { if (live() && s.ready) put(s.bars, b); },
      onError: () => {},
    }));
    if (s.auxSym) s.subs.push(feed.subscribe(s.auxSym, tf, {
      onHistory: (bars) => { if (!live()) return; s.aux = bars.slice(); s.dirty = true; },
      onBar: (b) => { if (live() && s.aux.length) put(s.aux, b); },
      onError: () => {},
    }));
  }

  private run() {
    for (const s of this.streams.values()) {
      if (!s.dirty || !s.ready) continue;
      s.dirty = false;
      for (const a of scanIct(s.bars, s.inputs, s.step, s.tick, s.aux.length ? s.aux : null, dataLevels.get(s.name || s.symbol))) {
        const id = `${s.key}|${a.at}|${a.short}|${a.stage}`;
        if (this.fired.has(id)) continue;
        this.fired.add(id);
        this.onAlert(a, s.name, s.tf, s.tick);
      }
    }
  }
}
