// Data highs and lows: the high and low of the first 1-minute candle after a major US data release
// (jobs report, CPI, PPI at 8:30 New York time; the FOMC decision at 14:00). The liquidity indicator draws them.
import type { Feed } from './data/feeds';
import type { Bar } from './types';
import { store, tzOffset } from './util';

export interface DataLv { t: number; hi: number; lo: number }

// Release days, from the published schedules (bls.gov/schedule, federalreserve.gov/monetarypolicy/fomccalendars.htm).
// Top the lists up once a year; dates can still be moved by the agencies.
const AT_0830 = [
  // Employment Situation (NFP)
  '2026-10-02', '2026-11-06', '2026-12-04',
  '2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03',
  // Consumer Price Index
  '2026-10-14', '2026-11-10', '2026-12-10',
  '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10', '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10',
  // Producer Price Index
  '2026-10-15', '2026-11-13', '2026-12-15',
  '2027-01-14', '2027-02-12', '2027-03-12', '2027-04-14', '2027-05-13', '2027-06-11', '2027-07-15', '2027-08-10', '2027-09-10', '2027-10-15', '2027-11-12', '2027-12-15',
];
// FOMC decision days (second day of each meeting with a policy decision).
const AT_1400 = ['2026-10-28', '2026-12-09', '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17'];

const NY = 'America/New_York', MIN = 60000, DAY = 86400000, KEEP = 45 * DAY;
function moment(date: string, minutes: number): number {
  const [y, m, d] = date.split('-').map(Number), wall = Date.UTC(y, m - 1, d, 0, minutes);
  return wall - tzOffset(wall, NY);
}
/** Every release moment (UTC ms), oldest first. */
export const DATA_MOMENTS: number[] = [...AT_0830.map((d) => moment(d, 8 * 60 + 30)), ...AT_1400.map((d) => moment(d, 14 * 60))].sort((a, b) => a - b);

type Saved = Record<string, Record<string, [number, number]>>;

class DataLevels {
  /** Set by the app: the data source in use. */
  feed: (() => Feed) | null = null;
  /** Called when new levels arrived, so charts can redraw. */
  onChange: () => void = () => {};
  private saved: Saved = store.get<Saved>('dataLv', {});
  private tried = new Map<string, { at: number; n: number }>();
  private out = new Map<string, { n: number; list: DataLv[] }>();

  /** The known levels for a symbol, oldest first. Missing ones are fetched in the background. */
  get(symbol: string): DataLv[] {
    const feed = this.feed?.();
    if (!feed || !symbol) return [];
    const key = feed.id + ':' + symbol, now = Date.now(), have = this.saved[key] || {};
    const due = DATA_MOMENTS.filter((t) => t > now - KEEP && t + MIN + 5000 < now);
    const missing = due.filter((t) => !have[t]);
    if (missing.length) {
      // Tried again less and less often (1, 4, 16 minutes, then hourly) when a level cannot be had, e.g. on demo data.
      const tr = this.tried.get(key) || { at: 0, n: 0 };
      if (now - tr.at > Math.min(60000 * 4 ** tr.n, 3600000)) { this.tried.set(key, { at: now, n: tr.n + 1 }); this.load(feed, symbol, key, missing); }
    }
    const n = Object.keys(have).length;
    let o = this.out.get(key);
    if (!o || o.n !== n) {
      o = { n, list: due.filter((t) => have[t] && have[t][0] > 0).map((t) => ({ t, hi: have[t][0], lo: have[t][1] })) };
      this.out.set(key, o);
    }
    return o.list;
  }

  private load(feed: Feed, symbol: string, key: string, missing: number[]) {
    let done = false;
    const finish = (found: Map<number, Bar>, complete: boolean) => {
      if (done) return;
      done = true; clearTimeout(timer); sub.unsubscribe();
      const have = (this.saved[key] = this.saved[key] || {}), now = Date.now();
      let changed = false;
      for (const t of missing) {
        const b = found.get(t);
        if (b) { have[t] = [b.h, b.l]; changed = true; }
        // Looked properly and there was no candle (market closed): remember that, once the day is well over.
        else if (complete && now - t > 2 * DAY) { have[t] = [0, 0]; changed = true; }
      }
      if (!changed) return;
      this.tried.delete(key);
      for (const k of Object.keys(this.saved)) for (const t of Object.keys(this.saved[k])) if (+t < now - 2 * KEEP) delete this.saved[k][t];
      store.set('dataLv', this.saved);
      this.onChange();
    };
    const found = new Map<number, Bar>();
    const sub = feed.subscribe(symbol, { unit: 'minute', n: 1 }, {
      onHistory: async (bars) => {
        const first = bars.length ? bars[0].t : Infinity;
        for (const b of bars) if (missing.includes(b.t)) found.set(b.t, b);
        let complete = true;
        for (const t of missing) {
          if (found.has(t) || t >= first || done) continue;
          if (!sub.range) { complete = false; continue; } // the demo feed has no older minutes to ask for
          const got = await sub.range(t - 5 * MIN, t + 5 * MIN);
          if (!got) { complete = false; continue; }
          const b = got.find((x) => x.t === t);
          if (b) found.set(t, b);
        }
        finish(found, complete);
      },
      onBar: () => {},
      onError: () => finish(found, false),
    });
    const timer = setTimeout(() => finish(found, false), 45000);
  }
}

export const dataLevels = new DataLevels();
