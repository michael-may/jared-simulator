/**
 * SNIPPET: Candlestick chart setup + bar aggregation (lightweight-charts v5)
 *
 * Origin: trading UI rewrite, Dec 2025 playtest cycle — verified rendering in
 * headless Chromium with zero page errors.
 *
 * What it does:
 *  1. Creates a TradingView-style dark candlestick chart
 *  2. Aggregates frequent price ticks (our engine ticks every ~2s) into fixed
 *     wall-clock bars: each tick extends the current bar's high/low/close; a
 *     new bar opens at the previous close.
 *
 * Depends on: lightweight-charts ^5.3, and an asset price source.
 *
 * Gotchas:
 *  - Chart time axis MUST be wall-clock seconds, ascending — game elapsedMs
 *    starts at ~0 and lightweight-charts asserts on non-ascending/duplicate times.
 *  - Within a bar bucket, call series.update(bar) (not setData) to move the
 *    live candle; setData only on symbol switch / init.
 *  - Colors here are TradingView-inspired, deliberately not copied assets.
 */

import {
  BarData,
  CandlestickSeries,
  IChartApi,
  ISeriesApi,
  UTCTimestamp,
  createChart,
} from 'lightweight-charts';

const BAR_SEC = 5; // one candle per 5s of wall-clock time
const UP = '#26a69a';
const DOWN = '#ef5350';

interface Candle extends BarData {
  time: UTCTimestamp;
}

export function createCandleChart(el: HTMLElement): {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
} {
  const chart = createChart(el, {
    layout: { background: { color: '#131722' }, textColor: '#b2b5be', fontSize: 11 },
    grid: { vertLines: { color: '#1e222d' }, horzLines: { color: '#1e222d' } },
    crosshair: {
      vertLine: { color: '#758696', labelBackgroundColor: '#363a45' },
      horzLine: { color: '#758696', labelBackgroundColor: '#363a45' },
    },
    rightPriceScale: { borderColor: '#2a2e39' },
    timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#2a2e39' },
    autoSize: true,
  });
  const series = chart.addSeries(CandlestickSeries, {
    upColor: UP,
    downColor: DOWN,
    wickUpColor: UP,
    wickDownColor: DOWN,
    borderVisible: false,
  });
  return { chart, series };
}

/** Aggregates a price tick into a bar series. Mutates `bars` in place. */
export function pushTick(bars: Candle[], timeSec: number, price: number): void {
  const bucket = (Math.floor(timeSec / BAR_SEC) * BAR_SEC) as UTCTimestamp;
  const last = bars[bars.length - 1];
  if (last && last.time === bucket) {
    last.close = price;
    last.high = Math.max(last.high, price);
    last.low = Math.min(last.low, price);
  } else {
    const open = last ? last.close : price;
    bars.push({ time: bucket, open, high: Math.max(open, price), low: Math.min(open, price), close: price });
    if (bars.length > 600) bars.splice(0, bars.length - 600);
  }
}

/** Synthesizes seed bars so a fresh chart isn't empty. */
export function seedBars(price: number, volatility: number, count = 90): Candle[] {
  const nowBucket = Math.floor(Date.now() / 1000 / BAR_SEC) * BAR_SEC;
  const bars: Candle[] = [];
  let close = price * (0.9 + Math.random() * 0.2);
  for (let i = count; i > 0; i--) {
    const open = close;
    close = Math.max(0.01, close * (1 + (Math.random() - 0.5) * volatility));
    bars.push({
      time: (nowBucket - i * BAR_SEC) as UTCTimestamp,
      open,
      high: Math.max(open, close) * (1 + Math.random() * volatility * 0.4),
      low: Math.min(open, close) * (1 - Math.random() * volatility * 0.4),
      close,
    });
  }
  bars.push({
    time: nowBucket as UTCTimestamp,
    open: close,
    high: Math.max(close, price),
    low: Math.min(close, price),
    close: price,
  });
  return bars;
}