export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

export type TfUnit = 'tick' | 'volume' | 'range' | 'second' | 'minute' | 'day' | 'week' | 'month';
export interface Timeframe { unit: TfUnit; n: number }

export interface SymbolInfo {
  symbol: string;
  description: string;
  exchange: string;
  type: string;
  tickSize: number;
  pointValue: number;
}

export interface Alert {
  id: string;
  symbol: string;
  price: number;
  note: string;
  active: boolean;
  lastSide?: number;
  firedAt?: number;
}

const CODE: Record<TfUnit, string> = { tick: 'T', volume: 'V', range: 'R', second: 'S', minute: '', day: 'D', week: 'W', month: 'M' };

export function tfKey(tf: Timeframe): string { return tf.n + CODE[tf.unit]; }

export function tfLabel(tf: Timeframe): string {
  if (tf.unit === 'minute') return tf.n % 60 === 0 ? tf.n / 60 + 'h' : tf.n + 'm';
  if (tf.unit === 'second') return tf.n + 's';
  return tf.n + CODE[tf.unit];
}

export function tfLong(tf: Timeframe): string {
  const p = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (tf.unit === 'minute') return tf.n % 60 === 0 ? p(tf.n / 60, 'hour') : p(tf.n, 'minute');
  return p(tf.n, tf.unit === 'range' ? 'range' : tf.unit);
}

export function parseTf(s: string): Timeframe | null {
  const m = /^\s*(\d+)\s*([a-zA-Z]*)\s*$/.exec(s);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!n || n < 1) return null;
  const u = m[2];
  if (u === 'M' || /^mo/i.test(u)) return { unit: 'month', n };
  switch (u.toLowerCase()) {
    case '': case 'm': case 'min': return { unit: 'minute', n };
    case 'h': return { unit: 'minute', n: n * 60 };
    case 's': return { unit: 'second', n };
    case 'd': return { unit: 'day', n };
    case 'w': return { unit: 'week', n };
    case 't': return { unit: 'tick', n };
    case 'v': return { unit: 'volume', n };
    case 'r': return { unit: 'range', n };
  }
  return null;
}

export function tfFromKey(k: string): Timeframe { return parseTf(k.endsWith('M') ? k : k.toLowerCase()) || { unit: 'minute', n: 5 }; }

/** Bar duration in ms for time based timeframes, 0 for tick/volume/range. */
export function tfMs(tf: Timeframe): number {
  switch (tf.unit) {
    case 'second': return tf.n * 1000;
    case 'minute': return tf.n * 60000;
    case 'day': return tf.n * 86400000;
    case 'week': return tf.n * 7 * 86400000;
    case 'month': return tf.n * 30 * 86400000;
  }
  return 0;
}

export const isIntraday = (tf: Timeframe) => tf.unit !== 'day' && tf.unit !== 'week' && tf.unit !== 'month';
