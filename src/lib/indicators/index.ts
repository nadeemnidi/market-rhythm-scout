/**
 * Indicator maths. Pure functions over number arrays / candles.
 * Every function returns a series aligned with the input; `null` marks
 * positions where there is not enough data to calculate a value.
 */
import type {
  BollingerSeries,
  Candle,
  IndicatorSnapshot,
  MacdSeries,
  Series,
} from "@/lib/types";

/** Safe read of an aligned series (returns null when out of range). */
export function at(series: Series, index: number): number | null {
  const v = series[index];
  return v === undefined ? null : v;
}

export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= period) sum -= values[i - period]!;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Exponential moving average, seeded with the SMA of the first `period` values. */
export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i]!;
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i]! * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(values: number[], period = 14): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i]! - values[i - 1]!;
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i]! - values[i - 1]!;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(
  values: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9,
): MacdSeries {
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const macdLine: Series = values.map((_, i) => {
    const f = at(fastEma, i);
    const s = at(slowEma, i);
    return f === null || s === null ? null : f - s;
  });
  const firstIdx = macdLine.findIndex((v) => v !== null);
  const signal: Series = new Array(values.length).fill(null);
  if (firstIdx !== -1) {
    const compact = macdLine.slice(firstIdx).map((v) => v as number);
    const signalCompact = ema(compact, signalPeriod);
    for (let i = 0; i < signalCompact.length; i++) {
      signal[firstIdx + i] = at(signalCompact, i);
    }
  }
  const histogram: Series = values.map((_, i) => {
    const m = at(macdLine, i);
    const s = at(signal, i);
    return m === null || s === null ? null : m - s;
  });
  return { macd: macdLine, signal, histogram };
}

export function stdDev(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  const means = sma(values, period);
  for (let i = period - 1; i < values.length; i++) {
    const mean = at(means, i);
    if (mean === null) continue;
    let acc = 0;
    for (let j = i - period + 1; j <= i; j++) acc += (values[j]! - mean) ** 2;
    out[i] = Math.sqrt(acc / period);
  }
  return out;
}

export function bollingerBands(
  values: number[],
  period = 20,
  multiplier = 2,
): BollingerSeries {
  const middle = sma(values, period);
  const sd = stdDev(values, period);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    const m = at(middle, i);
    const d = at(sd, i);
    if (m === null || d === null) continue;
    upper[i] = m + multiplier * d;
    lower[i] = m - multiplier * d;
  }
  return { upper, middle, lower };
}

export function trueRange(candles: Candle[]): number[] {
  return candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prevClose = candles[i - 1]!.close;
    return Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose),
    );
  });
}

/** Wilder's ATR, seeded with the simple average of the first `period` true ranges. */
export function atr(candles: Candle[], period = 14): Series {
  const out: Series = new Array(candles.length).fill(null);
  const tr = trueRange(candles);
  if (candles.length < period) return out;
  let seed = 0;
  for (let i = 0; i < period; i++) seed += tr[i]!;
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < candles.length; i++) {
    prev = (prev * (period - 1) + tr[i]!) / period;
    out[i] = prev;
  }
  return out;
}

export function lastValue(series: Series): number | null {
  for (let i = series.length - 1; i >= 0; i--) {
    const v = series[i];
    if (v !== undefined && v !== null) return v;
  }
  return null;
}

/** Full indicator snapshot for the most recent candle in the array. */
export function computeSnapshot(candles: Candle[]): IndicatorSnapshot {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const i = candles.length - 1;
  const last = candles[i];

  if (!last) {
    return {
      close: 0,
      ema20: null,
      ema50: null,
      ema200: null,
      rsi14: null,
      macd: null,
      macdSignal: null,
      macdHistogram: null,
      bbUpper: null,
      bbMiddle: null,
      bbLower: null,
      bbWidthPct: null,
      atr14: null,
      atrPct: null,
      volume: 0,
      volumeSma20: null,
      volumeRatio: null,
    };
  }

  const m = macd(closes);
  const bb = bollingerBands(closes, 20, 2);
  const a = at(atr(candles, 14), i);
  const volSma = at(sma(volumes, 20), i);
  const bbUpper = at(bb.upper, i);
  const bbLower = at(bb.lower, i);
  const bbMiddle = at(bb.middle, i);

  return {
    close: last.close,
    ema20: at(ema(closes, 20), i),
    ema50: at(ema(closes, 50), i),
    ema200: at(ema(closes, 200), i),
    rsi14: at(rsi(closes, 14), i),
    macd: at(m.macd, i),
    macdSignal: at(m.signal, i),
    macdHistogram: at(m.histogram, i),
    bbUpper,
    bbMiddle,
    bbLower,
    bbWidthPct:
      bbUpper !== null && bbLower !== null && bbMiddle
        ? ((bbUpper - bbLower) / bbMiddle) * 100
        : null,
    atr14: a,
    atrPct: a !== null && last.close ? (a / last.close) * 100 : null,
    volume: last.volume,
    volumeSma20: volSma,
    volumeRatio: volSma ? last.volume / volSma : null,
  };
}
