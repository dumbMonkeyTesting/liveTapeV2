import { createChart } from "lightweight-charts";
import { FRAMES, loadCandles } from "./candles.js";
import { DEFAULT_FILTERS, matches, readBound } from "./filters.js";
import { formatAge, formatMc, formatQuote, shortWallet } from "./format.js";
import { circulatingOf, loadHypeUsd, loadToken, streamUrl, tokenPage, wholeAmount } from "./montra.js";
import { bindAlchemyKey, mountSidebar } from "./ui.js";

const MAX_TRADES = 8000;
const MAX_ROWS = 300;

const apiKeyInput = document.querySelector("#apiKey");
const caInput = document.querySelector("#ca");
const watchButton = document.querySelector("#watch");
const stopButton = document.querySelector("#stop");
const statusEl = document.querySelector("#status");
const coinName = document.querySelector("#coinName");
const mcNow = document.querySelector("#mcNow");
const boards = document.querySelector("#boards");
const chartEl = document.querySelector("#chart");
const chartNote = document.querySelector("#chartNote");
const framesEl = document.querySelector("#frames");
const addColumnButton = document.querySelector("#addColumn");
const coinLink = document.querySelector("#coinLink");
const coinAddress = document.querySelector("#coinAddress");
const infoButton = document.querySelector("#info");
const infoPop = document.querySelector("#infoPop");
const toast = document.querySelector("#toast");

const chart = createChart(chartEl, {
  width: chartEl.clientWidth,
  height: 380,
  layout: { background: { color: "#13171d" }, textColor: "#8d98a6" },
  grid: { vertLines: { color: "#222833" }, horzLines: { color: "#222833" } },
  rightPriceScale: { borderColor: "#262d37" },
  timeScale: { borderColor: "#262d37", timeVisible: true, secondsVisible: true, barSpacing: 8, rightOffset: 3 },
  localization: { priceFormatter: (price) => formatMc(price) },
  crosshair: { mode: 0 },
});
const series = chart.addCandlestickSeries({
  upColor: "#3ddc97",
  downColor: "#ff5d73",
  borderUpColor: "#3ddc97",
  borderDownColor: "#ff5d73",
  wickUpColor: "#3ddc97",
  wickDownColor: "#ff5d73",
});
new ResizeObserver(() => {
  chart.applyOptions({ width: chartEl.clientWidth });
}).observe(chartEl);

const state = {
  watching: false,
  token: "",
  quoteSymbol: "HYPE",
  quoteNative: true,
  quoteDecimals: 18,
  quoteUsd: 0,
  hypeUsd: 0,
  circulating: 0,
  mc: null,
  trades: [],
  seen: new Set(),
  socket: null,
  tickTimer: 0,
  priceTimer: 0,
  candle: null,
  lastTime: 0,
  frame: "1s",
  chartToken: 0,
  chartReady: false,
};

const WINDOWS = { "1s": 180, "1m": 180, "5m": 144, "1h": 72, "12h": 48, "1d": 60 };

const filters = DEFAULT_FILTERS.map((filter) => ({ ...filter }));

function setStatus(text) {
  statusEl.textContent = text;
}

function showMc() {
  mcNow.textContent = state.mc == null ? "—" : formatMc(state.mc);
  return state.mc;
}

function candleStamp(time) {
  const size = FRAMES.find((frame) => frame.id === state.frame)?.seconds || 1;
  return Math.floor(time / size) * size;
}

function pushCandle(time, price, fromTrade) {
  if (!state.chartReady || !Number.isFinite(price) || price <= 0) return;
  let stamp = candleStamp(time);
  if (stamp < state.lastTime) stamp = state.lastTime;
  if (!state.candle || state.candle.time !== stamp) {
    const open = state.candle ? state.candle.close : price;
    state.candle = {
      time: stamp,
      open,
      high: Math.max(open, price),
      low: Math.min(open, price),
      close: price,
    };
  } else if (fromTrade) {
    state.candle.high = Math.max(state.candle.high, price);
    state.candle.low = Math.min(state.candle.low, price);
    state.candle.close = price;
  } else {
    return;
  }
  state.lastTime = stamp;
  series.update(state.candle);
}

function resetChart() {
  state.chartReady = false;
  state.chartToken += 1;
  state.candle = null;
  state.lastTime = 0;
  series.setData([]);
  chartNote.textContent = "";
}

async function loadChart() {
  if (!state.token) return;
  const token = ++state.chartToken;
  const frame = state.frame;
  const address = state.token;
  state.chartReady = false;
  chartNote.textContent = "Loading chart history…";
  try {
    const result = await loadCandles({
      address,
      frame,
      circulating: state.circulating,
      quoteUsd: state.quoteUsd,
    });
    if (token !== state.chartToken || address !== state.token || frame !== state.frame) return;
    series.setData(result.candles);
    state.candle = result.candles.at(-1) || null;
    state.lastTime = state.candle?.time || 0;
    state.chartReady = true;
    chart.applyOptions({ timeScale: { secondsVisible: frame === "1s" } });
    const count = result.candles.length;
    const windowSize = WINDOWS[frame] || 180;
    if (count > windowSize) {
      chart.timeScale().setVisibleRange({
        from: result.candles[count - windowSize].time,
        to: result.candles[count - 1].time,
      });
    } else if (count) {
      chart.timeScale().fitContent();
    }
    if (state.mc != null) pushCandle(Math.floor(Date.now() / 1000), state.mc, true);
    chartNote.textContent = result.truncated
      ? `${count} candles, latest trades only. Use 1m or higher for the full life of the coin.`
      : count
        ? `${count} candles`
        : "No chart history yet";
  } catch (error) {
    if (token !== state.chartToken) return;
    state.chartReady = true;
    chartNote.textContent = error.message || "Chart history failed";
  }
}

function applyQuoteLabels() {
  for (const head of boards.querySelectorAll(".size-head")) head.textContent = "Total HYPE";
  for (const input of boards.querySelectorAll('[data-field="min"]')) input.placeholder = "Min HYPE";
  for (const input of boards.querySelectorAll('[data-field="max"]')) input.placeholder = "Max HYPE";
}

function renderBoards() {
  applyQuoteLabels();
  for (const board of boards.querySelectorAll(".board")) {
    const index = Number(board.dataset.index);
    const filter = {
      type: filters[index].type,
      min: readBound(filters[index].min),
      max: readBound(filters[index].max),
    };
    const rows = state.trades.filter((trade) => matches(trade, filter)).slice(0, MAX_ROWS);
    const body = board.querySelector("tbody");
    const empty = board.querySelector(".empty");
    body.replaceChildren();
    empty.hidden = rows.length > 0;
    for (const trade of rows) {
      const tr = document.createElement("tr");
      const sideClass = trade.side === "buy" ? "buy" : "sell";
      tr.innerHTML = `
        <td><a class="tx" href="https://elysium.kinetiq.xyz/tx/${trade.signature}" target="_blank" rel="noopener">${formatAge(trade.time * 1000)}</a></td>
        <td class="${sideClass}">${trade.side === "buy" ? "Buy" : "Sell"}</td>
        <td>${formatMc(trade.mc)}</td>
        <td class="${sideClass}">${formatQuote(trade.hype)}</td>`;
      const walletCell = document.createElement("td");
      const wallet = document.createElement("button");
      wallet.type = "button";
      wallet.className = "trader";
      wallet.textContent = shortWallet(trade.user);
      wallet.dataset.wallet = trade.user || "";
      walletCell.appendChild(wallet);
      tr.appendChild(walletCell);
      body.appendChild(tr);
    }
  }
}

function createBoard(index) {
  const filter = filters[index];
  const board = document.createElement("section");
  board.className = "board";
  board.dataset.index = String(index);
  board.innerHTML = `
    <header>
      <div class="filters">
        <select data-field="type">
          <option value="all">All</option>
          <option value="buy">Buy</option>
          <option value="sell">Sell</option>
        </select>
        <input data-field="min" inputmode="decimal" placeholder="Min HYPE" />
        <input data-field="max" inputmode="decimal" placeholder="Max HYPE" />
      </div>
    </header>
    <div class="rows">
      <table>
        <thead>
          <tr><th>Age</th><th>Type</th><th>MC</th><th class="size-head">Total HYPE</th><th>Trader</th></tr>
        </thead>
        <tbody></tbody>
      </table>
      <div class="empty">No trades in this range yet</div>
    </div>`;
  const type = board.querySelector('[data-field="type"]');
  const min = board.querySelector('[data-field="min"]');
  const max = board.querySelector('[data-field="max"]');
  type.value = filter.type;
  min.value = filter.min;
  max.value = filter.max;
  const sync = () => {
    filters[index].type = type.value;
    filters[index].min = min.value;
    filters[index].max = max.value;
    renderBoards();
  };
  type.addEventListener("change", sync);
  min.addEventListener("input", sync);
  max.addEventListener("input", sync);
  return board;
}

function buildBoards() {
  boards.replaceChildren();
  filters.forEach((_, index) => boards.appendChild(createBoard(index)));
  renderBoards();
}

let toastTimer = 0;

function showCopied() {
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 1600);
}

async function copyWallet(address) {
  try {
    await navigator.clipboard.writeText(address);
  } catch {
    const area = document.createElement("textarea");
    area.value = address;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  showCopied();
}

function addColumn() {
  filters.push({ type: "all", min: "", max: "" });
  boards.appendChild(createBoard(filters.length - 1));
  renderBoards();
}

function addTrade(trade) {
  const key = `${trade.id}:${trade.user}:${trade.side}:${trade.hype}`;
  if (state.seen.has(key)) return;
  state.seen.add(key);
  state.trades.unshift(trade);
  if (state.trades.length > MAX_TRADES) {
    const dropped = state.trades.pop();
    state.seen.delete(`${dropped.id}:${dropped.user}:${dropped.side}:${dropped.hype}`);
  }
  showMc();
  if (state.chartReady) pushCandle(trade.time, trade.mc || state.mc, true);
  renderBoards();
  if (state.watching) {
    const count = state.trades.length;
    setStatus(`Watching ${shortWallet(state.token)} from now. ${count} trade${count === 1 ? "" : "s"}.`);
  }
}

function toHype(quoteAmount) {
  if (!Number.isFinite(quoteAmount)) return null;
  if (state.quoteNative) return quoteAmount;
  if (!state.quoteUsd || !state.hypeUsd) return null;
  return (quoteAmount * state.quoteUsd) / state.hypeUsd;
}

function applyToken(token) {
  state.quoteSymbol = token.quote?.symbol || "HYPE";
  state.quoteNative = Boolean(token.quote?.native) || state.quoteSymbol === "HYPE";
  state.quoteDecimals = Number(token.quote?.decimals ?? 18);
  state.quoteUsd = Number(token.quote?.usd) || 0;
  state.circulating = circulatingOf(token);
  const mc = Number(token.marketCapUsd);
  state.mc = Number.isFinite(mc) && mc > 0 ? mc : null;
  coinName.textContent = token.symbol || shortWallet(state.token);
  showMc();
  applyQuoteLabels();
}

function onStreamTrade(data) {
  const quote = wholeAmount(data.quoteAmount, state.quoteDecimals);
  const hype = toHype(quote);
  if (!Number.isFinite(hype) || hype < 0) return;
  const mc = Number(data.price) * state.circulating * state.quoteUsd;
  if (Number.isFinite(mc) && mc > 0) state.mc = mc;
  addTrade({
    id: data.id,
    signature: data.txHash,
    side: data.isBuy ? "buy" : "sell",
    hype,
    user: data.sender,
    time: Math.floor(Number(data.t) / 1000) || Math.floor(Date.now() / 1000),
    mc: Number.isFinite(mc) && mc > 0 ? mc : 0,
  });
}

function connect() {
  if (!state.watching) return;
  const socket = new EventSource(streamUrl(state.token));
  state.socket = socket;
  socket.addEventListener("open", () => {
    if (state.socket !== socket || !state.watching) return;
    const count = state.trades.length;
    setStatus(count
      ? `Watching ${shortWallet(state.token)} from now. ${count} trade${count === 1 ? "" : "s"}.`
      : `Watching ${shortWallet(state.token)} from now. Older trades are not loaded.`);
  });
  socket.addEventListener("trade", (event) => {
    try {
      onStreamTrade(JSON.parse(event.data));
    } catch (error) {
      setStatus(error.message || "Could not read a trade");
    }
  });
  socket.addEventListener("error", () => {
    if (!state.watching || state.socket !== socket) return;
    setStatus("Connection dropped. Reconnecting.");
  });
}

function stop({ keepRows = true } = {}) {
  state.watching = false;
  window.clearInterval(state.tickTimer);
  window.clearInterval(state.priceTimer);
  if (state.socket) {
    state.socket.close();
    state.socket = null;
  }
  if (!keepRows) {
    state.trades = [];
    state.seen.clear();
    state.mc = null;
    resetChart();
    showMc();
    renderBoards();
  }
}

async function refreshQuote() {
  try {
    const [token, hypeUsd] = await Promise.all([loadToken(state.token), loadHypeUsd()]);
    if (!state.watching) return;
    state.hypeUsd = hypeUsd;
    applyToken(token);
    if (state.mc != null) pushCandle(Math.floor(Date.now() / 1000), state.mc, false);
  } catch {
    // The next trade still arrives. Market cap waits for a quote price.
  }
}

function validToken(value) {
  return /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

async function watch() {
  const token = caInput.value.trim().toLowerCase();
  if (!validToken(token)) {
    setStatus("That coin address is not an Elysium token address.");
    return;
  }
  if (token !== state.token && filters.length > DEFAULT_FILTERS.length) {
    filters.length = DEFAULT_FILTERS.length;
    buildBoards();
  }
  stop({ keepRows: false });
  state.watching = true;
  state.token = token;
  coinAddress.textContent = token;
  coinLink.href = tokenPage(token);
  setStatus("Reading the current market cap, then listening for new trades.");
  let info;
  try {
    info = await loadToken(token);
  } catch (error) {
    stop({ keepRows: false });
    coinName.textContent = "Market cap";
    const missing = error.status === 404;
    setStatus(missing
      ? "Montra does not list this token, so there is no tape or chart for it."
      : (error.message || "Could not read this token."));
    chartNote.textContent = missing ? "Not a Montra token." : (error.message || "Chart history failed");
    return;
  }
  if (!state.watching) return;
  try {
    state.hypeUsd = await loadHypeUsd();
  } catch {
    state.hypeUsd = 0;
  }
  applyToken(info);
  if (!state.watching) return;
  state.tickTimer = window.setInterval(() => {
    if (state.mc != null) pushCandle(Math.floor(Date.now() / 1000), state.mc, false);
  }, 1000);
  state.priceTimer = window.setInterval(refreshQuote, 30000);
  loadChart();
  connect();
}

bindAlchemyKey(apiKeyInput);
mountSidebar("tape");

watchButton.addEventListener("click", () => {
  watch();
});
stopButton.addEventListener("click", () => {
  stop({ keepRows: true });
  setStatus("Stopped. Trades already on screen stay here until you watch again.");
});
caInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") watch();
});

for (const frame of FRAMES) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.frame = frame.id;
  button.textContent = frame.label;
  if (frame.id === state.frame) button.classList.add("active");
  button.addEventListener("click", () => {
    state.frame = frame.id;
    for (const item of framesEl.querySelectorAll("button")) {
      item.classList.toggle("active", item === button);
    }
    chart.applyOptions({ timeScale: { secondsVisible: frame.id === "1s" } });
    if (state.token) loadChart();
  });
  framesEl.appendChild(button);
}

addColumnButton.addEventListener("click", addColumn);
infoButton.addEventListener("click", (event) => {
  event.stopPropagation();
  infoPop.hidden = !infoPop.hidden;
});
document.addEventListener("click", (event) => {
  if (infoPop.hidden || infoPop.contains(event.target)) return;
  infoPop.hidden = true;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") infoPop.hidden = true;
});
boards.addEventListener("click", (event) => {
  const button = event.target.closest("button.trader");
  if (!button) return;
  const address = button.dataset.wallet;
  if (!address) return;
  copyWallet(address);
});
buildBoards();
