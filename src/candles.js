import { loadCandlePage, loadTrades } from "./montra.js";

export const FRAMES = [
  { id: "1s", label: "1s", seconds: 1 },
  { id: "1m", label: "1m", seconds: 60, interval: "1m" },
  { id: "5m", label: "5m", seconds: 300, interval: "5m" },
  { id: "1h", label: "1h", seconds: 3600, interval: "1h" },
  { id: "12h", label: "12h", seconds: 43200, interval: "1h" },
  { id: "1d", label: "1d", seconds: 86400, interval: "1d" },
];

const FRAME_BY_ID = new Map(FRAMES.map((frame) => [frame.id, frame]));
const MAX_TRADE_PAGES = 20;

export function frameById(id) {
  return FRAME_BY_ID.get(id) || FRAMES[0];
}

function bucketPoints(points, seconds) {
  const map = new Map();
  for (const point of points) {
    const time = Math.floor(point.time / seconds) * seconds;
    const candle = map.get(time);
    if (!candle) {
      map.set(time, { time, open: point.mc, high: point.mc, low: point.mc, close: point.mc });
    } else {
      candle.high = Math.max(candle.high, point.mc);
      candle.low = Math.min(candle.low, point.mc);
      candle.close = point.mc;
    }
  }
  return [...map.values()].sort((a, b) => a.time - b.time);
}

function mcOf(price, circulating, quoteUsd) {
  const value = Number(price) * circulating * Number(quoteUsd);
  return Number.isFinite(value) && value > 0 ? value : null;
}

async function tradeCandles(address, circulating, quoteUsd, seconds) {
  const points = [];
  let before = null;
  let pages = 0;
  let truncated = false;
  while (pages < MAX_TRADE_PAGES) {
    const result = await loadTrades(address, before);
    const trades = result.trades || [];
    if (!trades.length) break;
    for (const trade of trades) {
      const mc = mcOf(trade.price, circulating, quoteUsd);
      const time = Math.floor(Number(trade.t) / 1000);
      if (!mc || time < 1_000_000_000) continue;
      points.push({ time, mc });
    }
    pages += 1;
    before = trades[trades.length - 1].id;
    if (trades.length < 200) break;
    if (pages >= MAX_TRADE_PAGES) truncated = true;
  }
  points.sort((a, b) => a.time - b.time);
  return { candles: bucketPoints(points, seconds), truncated, source: "trades" };
}

async function montraCandles(address, interval, seconds, circulating) {
  const rows = [];
  let to = null;
  for (let page = 0; page < 6; page += 1) {
    const result = await loadCandlePage(address, interval, to);
    const list = result.candles || [];
    if (!list.length) break;
    rows.push(...list);
    if (list.length < 2000) break;
    to = Number(list[0].t) - 1;
  }
  const points = [];
  for (const row of rows) {
    const usd = Number(row.quoteUsd);
    if (!usd) continue;
    const time = Math.floor(Number(row.t) / 1000);
    const open = mcOf(row.open, circulating, usd);
    const high = mcOf(row.high, circulating, usd);
    const low = mcOf(row.low, circulating, usd);
    const close = mcOf(row.close, circulating, usd);
    if (![time, open, high, low, close].every((value) => Number.isFinite(value) && value > 0)) continue;
    points.push({ time, open, high, low, close });
  }
  points.sort((a, b) => a.time - b.time);
  if (interval === "1h" && seconds === 43200) {
    const map = new Map();
    for (const candle of points) {
      const time = Math.floor(candle.time / seconds) * seconds;
      const existing = map.get(time);
      if (!existing) {
        map.set(time, { ...candle, time });
      } else {
        existing.high = Math.max(existing.high, candle.high);
        existing.low = Math.min(existing.low, candle.low);
        existing.close = candle.close;
      }
    }
    return { candles: [...map.values()].sort((a, b) => a.time - b.time), truncated: false, source: "montra" };
  }
  return { candles: points, truncated: false, source: "montra" };
}

export async function loadCandles({ address, frame, circulating, quoteUsd }) {
  const spec = frameById(frame);
  if (!spec.interval) return tradeCandles(address, circulating, quoteUsd, spec.seconds);
  return montraCandles(address, spec.interval, spec.seconds, circulating);
}
