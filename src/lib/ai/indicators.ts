/**
 * Technical indicators computed from real candles (oldest first) for the Technical Report and Claw's
 * indicator answers. Standard settings: RSI 14 (Wilder), MACD 12/26/9.
 */

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

export function ema(values: number[], period: number): number[] {
  const out: number[] = [];
  const k = 2 / (period + 1);
  let prev = NaN;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      out.push(NaN);
      continue;
    }
    if (i === period - 1) {
      prev = values.slice(0, period).reduce((s, x) => s + x, 0) / period;
    } else {
      prev = values[i] * k + prev * (1 - k);
    }
    out.push(prev);
  }
  return out;
}

/** Wilder's RSI; NaN until `period` changes exist. */
export function rsi(closes: number[], period = 14): number[] {
  const out: number[] = closes.map(() => NaN);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function macd(closes: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => f[i] - s[i]);
  const firstValid = line.findIndex((x) => Number.isFinite(x));
  const sig: number[] = closes.map(() => NaN);
  if (firstValid >= 0) {
    const tail = ema(line.slice(firstValid), signal);
    tail.forEach((x, i) => (sig[firstValid + i] = x));
  }
  const hist = line.map((x, i) => x - sig[i]);
  return { line, signal: sig, hist };
}

const round = (x: number, sig = 6) => (Number.isFinite(x) ? Number(x.toPrecision(sig)) : null);
const lastN = (arr: number[], n: number) => arr.slice(-n).map((x) => round(x));

/** Support and resistance: the closest swing lows below and swing highs above the last price. */
function levels(candles: Candle[], price: number) {
  const highs: number[] = [];
  const lows: number[] = [];
  const w = 3;
  for (let i = w; i < candles.length - w; i++) {
    const win = candles.slice(i - w, i + w + 1);
    if (candles[i].h === Math.max(...win.map((c) => c.h))) highs.push(candles[i].h);
    if (candles[i].l === Math.min(...win.map((c) => c.l))) lows.push(candles[i].l);
  }
  const uniq = (xs: number[]) =>
    xs.reduce<number[]>((acc, x) => (acc.some((y) => Math.abs(y - x) / x < 0.015) ? acc : [...acc, x]), []);
  return {
    resistance: uniq(highs.filter((h) => h > price).sort((a, b) => a - b)).slice(0, 3).map((x) => round(x)),
    support: uniq(lows.filter((l) => l < price).sort((a, b) => b - a)).slice(0, 3).map((x) => round(x)),
  };
}

/**
 * Cup and handle over the window: a left rim, a rounded dip of 12-50%, a right rim within 10% of the left,
 * then a shallow pullback (under half the cup's depth). Confidence grows with rim symmetry and handle depth.
 */
function cupAndHandle(candles: Candle[]) {
  const n = candles.length;
  const none = {
    detected: false,
    confidence: 0,
    cupStart: 0,
    cupEnd: 0,
    handleStart: 0,
    handleEnd: 0,
    targetPrice: 0,
  };
  if (n < 30) return none;
  const c = candles.map((x) => x.c);
  const third = Math.floor(n / 3);
  let left = 0;
  for (let i = 1; i < third; i++) if (c[i] > c[left]) left = i;
  let bottom = left;
  for (let i = left + 1; i < n - 3; i++) if (c[i] < c[bottom]) bottom = i;
  let right = bottom;
  for (let i = bottom + 1; i < n; i++) if (c[i] > c[right]) right = i;
  const rim = c[left];
  const depth = (rim - c[bottom]) / rim;
  const rimGap = Math.abs(c[right] - rim) / rim;
  if (bottom === left || right === bottom || depth < 0.12 || depth > 0.5 || rimGap > 0.1) return none;
  // the dip should be rounded: the bottom sits in the cup's middle half
  const pos = (bottom - left) / Math.max(1, right - left);
  if (pos < 0.25 || pos > 0.75) return none;
  const after = c.slice(right);
  const handleLow = Math.min(...after);
  const handleDepth = (c[right] - handleLow) / c[right];
  const hasHandle = right < n - 2 && handleDepth > 0.01 && handleDepth < depth / 2;
  const confidence = Math.round(
    Math.max(0, Math.min(100, 40 + (1 - rimGap / 0.1) * 30 + (hasHandle ? 20 : 0) + (1 - Math.abs(pos - 0.5) * 2) * 10)),
  );
  return {
    detected: hasHandle,
    confidence: hasHandle ? confidence : Math.min(confidence, 45),
    cupStart: left,
    cupEnd: right,
    handleStart: right,
    handleEnd: n - 1,
    targetPrice: round(rim * (1 + depth)) ?? 0,
  };
}

function crossovers(line: number[], sig: number[]) {
  const out: { type: "bullish" | "bearish"; position: number; candlesAgo: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] - sig[i - 1];
    const b = line[i] - sig[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (a <= 0 && b > 0) out.push({ type: "bullish", position: i, candlesAgo: line.length - 1 - i });
    if (a >= 0 && b < 0) out.push({ type: "bearish", position: i, candlesAgo: line.length - 1 - i });
  }
  return out.slice(-3);
}

/** Price makes a new high (low) over the last 30 candles while RSI doesn't: a bearish (bullish) divergence. */
function divergences(candles: Candle[], r: number[]) {
  const out: { type: "bullish" | "bearish"; position: number }[] = [];
  const n = candles.length;
  if (n < 30) return out;
  const half = Math.floor(n - 15);
  const seg = (a: number, b: number) => ({
    hi: Math.max(...candles.slice(a, b).map((x) => x.h)),
    lo: Math.min(...candles.slice(a, b).map((x) => x.l)),
    rHi: Math.max(...r.slice(a, b).filter(Number.isFinite)),
    rLo: Math.min(...r.slice(a, b).filter(Number.isFinite)),
  });
  const p = seg(n - 30, half);
  const q = seg(half, n);
  if (q.hi > p.hi && q.rHi < p.rHi) out.push({ type: "bearish", position: n - 1 });
  if (q.lo < p.lo && q.rLo > p.rLo) out.push({ type: "bullish", position: n - 1 });
  return out;
}

export function analyzeCandles(candles: Candle[]) {
  const closes = candles.map((x) => x.c);
  const price = closes[closes.length - 1];
  const r = rsi(closes);
  const m = macd(closes);
  const cur = r[r.length - 1];
  const sma = (p: number) => (closes.length >= p ? closes.slice(-p).reduce((s, x) => s + x, 0) / p : NaN);
  const vol = candles.map((x) => x.v);
  const recentVol = vol.slice(-10).reduce((s, x) => s + x, 0);
  const priorVol = vol.slice(-20, -10).reduce((s, x) => s + x, 0);
  const rng = candles.slice(-20);
  const hi20 = Math.max(...rng.map((x) => x.h));
  const lo20 = Math.min(...rng.map((x) => x.l));
  const cup = cupAndHandle(candles.slice(-150));
  return {
    price,
    candles: candles.length,
    from: candles[0]?.t,
    to: candles[candles.length - 1]?.t,
    changeOverWindowPct: round(((price - closes[0]) / closes[0]) * 100, 4),
    high: round(Math.max(...candles.map((x) => x.h))),
    low: round(Math.min(...candles.map((x) => x.l))),
    sma20: round(sma(20)),
    sma50: round(sma(50)),
    ...levels(candles.slice(-200), price),
    macd: {
      macdLine: lastN(m.line, 30),
      signalLine: lastN(m.signal, 30),
      histogram: lastN(m.hist, 30),
      crossovers: crossovers(m.line, m.signal),
      settings: { fastLength: 12, slowLength: 26, signalSmoothing: 9 },
    },
    rsi: {
      values: lastN(r, 30),
      overbought: 70,
      oversold: 30,
      currentValue: round(cur, 4),
      trend: !Number.isFinite(cur) ? "neutral" : cur >= 55 ? "bullish" : cur <= 45 ? "bearish" : "neutral",
      divergences: divergences(candles, r),
      settings: { length: 14 },
    },
    cuphandle: {
      pattern: cup,
      priceAction: {
        volume: priorVol > 0 ? (recentVol > priorVol * 1.15 ? "increasing" : recentVol < priorVol * 0.85 ? "decreasing" : "flat") : "unknown",
        // last 20 candles within a 12% band
        consolidation: hi20 > 0 && (hi20 - lo20) / hi20 < 0.12,
      },
    },
  };
}

export type CandleAnalysis = ReturnType<typeof analyzeCandles>;
