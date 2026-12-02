import { hypeBalance, lastMemeSwap } from "./alchemy.js";
import { formatAge, formatHype, formatMc, shortWallet } from "./format.js";
import { passesPair, readPairFilter } from "./pairs.js";
import { loadHypeUsd } from "./montra.js";
import { loadBoard, loadSocials, openTrades } from "./terminals/montra.js";
import { bindAlchemyKey, copyWallet, mountSidebar, readAlchemyKey } from "./ui.js";

const WATCH_MS = 5 * 60 * 1000;
const FAIL_POLLS = 2;
const PASS_POLLS = 2;
const MAX_ROWS = 300;
const LANES = [
  { name: "new", prefix: "new", stage: "new", label: "New" },
  { name: "graduated", prefix: "grad", stage: "graduated", label: "Graduated" },
];

const statusEl = document.querySelector("#status");
const toast = document.querySelector("#toast");
const tables = {
  new: {
    freshBody: document.querySelector("#newFreshBody"),
    agedBody: document.querySelector("#newAgedBody"),
    freshEmpty: document.querySelector("#newFreshEmpty"),
    agedEmpty: document.querySelector("#newAgedEmpty"),
  },
  graduated: {
    freshBody: document.querySelector("#gradFreshBody"),
    agedBody: document.querySelector("#gradAgedBody"),
    freshEmpty: document.querySelector("#gradFreshEmpty"),
    agedEmpty: document.querySelector("#gradAgedEmpty"),
  },
};

bindAlchemyKey(document.querySelector("#apiKey"));
mountSidebar("sus");

function emptyLane() {
  return {
    filter: readPairFilter({}),
    watching: new Map(),
    matched: 0,
    fresh: [],
    aged: [],
  };
}

const state = {
  running: false,
  polling: false,
  minUsd: null,
  agedDays: null,
  hypeUsd: 0,
  startedAt: 0,
  lanes: { new: emptyLane(), graduated: emptyLane() },
  streams: new Map(),
  seen: new Set(),
  wallets: new Map(),
  queue: [],
  pumping: false,
  pollTimer: 0,
  generation: 0,
  pollCount: 0,
  tokens: new Map(),
  streaks: new Map(),
  done: new Set(),
  cutoff: { new: { address: "", at: 0 }, graduated: { address: "", at: 0 } },
  sawStart: false,
  opened: new Set(),
};

function setStatus(text) {
  statusEl.textContent = text;
}

function fieldValue(id) {
  return document.querySelector(`#${id}`).value;
}

function laneOn(prefix) {
  return document.querySelector(`#${prefix}Watch`).checked;
}

function readLane(prefix) {
  return readPairFilter({
    ageMin: fieldValue(`${prefix}AgeMin`),
    ageMax: fieldValue(`${prefix}AgeMax`),
    mcapMin: fieldValue(`${prefix}McapMin`),
    mcapMax: fieldValue(`${prefix}McapMax`),
    volumeMin: fieldValue(`${prefix}VolumeMin`),
    volumeMax: fieldValue(`${prefix}VolumeMax`),
    holdersMin: fieldValue(`${prefix}HoldersMin`),
    holdersMax: fieldValue(`${prefix}HoldersMax`),
    wantX: document.querySelector(`#${prefix}WantX`).checked,
    wantWebsite: document.querySelector(`#${prefix}WantWebsite`).checked,
    side: document.querySelector(`#${prefix}Side`).value,
    minUsd: fieldValue("minUsd"),
    agedDays: fieldValue("agedDays"),
  });
}

function applyFilters() {
  for (const lane of LANES) state.lanes[lane.name].filter = readLane(lane.prefix);
  state.minUsd = state.lanes.new.filter.minUsd;
  state.agedDays = state.lanes.new.filter.agedDays;
  renderTables();
}

function describe() {
  const watches = [];
  const seen = new Set();
  for (const watch of state.streams.values()) {
    const address = String(watch.token?.address || "").toLowerCase();
    const symbol = watch.token?.symbol || "";
    if (!symbol || !address || seen.has(address)) continue;
    seen.add(address);
    watches.push({ symbol, address });
  }
  statusEl.replaceChildren();
  if (!watches.length) {
    statusEl.textContent = state.running ? "Waiting for a new pair." : "Watching:";
    return;
  }
  statusEl.append("Watching: ");
  watches.forEach((watch, index) => {
    if (index) statusEl.append(", ");
    const anchor = document.createElement("a");
    anchor.className = "watch-link";
    anchor.href = `https://gmgn.ai/elysium/token/${watch.address}`;
    anchor.target = "_blank";
    anchor.rel = "noopener";
    anchor.textContent = watch.symbol;
    statusEl.append(anchor);
  });
}

function usdText(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1000) return value.toFixed(0);
  if (value >= 1) return value.toFixed(2);
  return value.toFixed(4);
}

function renderRow(trade, days) {
  const tr = document.createElement("tr");
  const sideClass = trade.side === "buy" ? "buy" : "sell";
  const time = document.createElement("td");
  const link = document.createElement("a");
  link.className = "tx";
  link.href = `https://elysium.kinetiq.xyz/tx/${trade.txHash}`;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = formatAge(trade.time * 1000);
  time.appendChild(link);
  tr.appendChild(time);
  const type = document.createElement("td");
  type.className = sideClass;
  type.textContent = trade.side === "buy" ? "Buy" : "Sell";
  tr.appendChild(type);
  const token = document.createElement("td");
  token.textContent = trade.symbol || shortWallet(trade.token);
  tr.appendChild(token);
  const mc = document.createElement("td");
  mc.textContent = formatMc(trade.mc);
  tr.appendChild(mc);
  const usd = document.createElement("td");
  usd.className = sideClass;
  usd.textContent = usdText(trade.usd);
  tr.appendChild(usd);
  if (days != null) {
    const age = document.createElement("td");
    age.textContent = `${days}d`;
    tr.appendChild(age);
  }
  const walletCell = document.createElement("td");
  const wallet = document.createElement("button");
  wallet.type = "button";
  wallet.className = "trader";
  wallet.textContent = shortWallet(trade.wallet);
  wallet.dataset.wallet = trade.wallet;
  walletCell.appendChild(wallet);
  tr.appendChild(walletCell);
  const balance = document.createElement("td");
  balance.className = "bal";
  balance.dataset.wallet = trade.wallet;
  const cached = balanceCache.get(trade.wallet);
  balance.textContent = cached == null ? "…" : `${formatHype(cached)} $Hype`;
  tr.appendChild(balance);
  return tr;
}

const balanceCache = new Map();
const balanceJobs = new Set();

function requestBalance(wallet) {
  if (!wallet || balanceCache.has(wallet) || balanceJobs.has(wallet)) return;
  const key = readAlchemyKey();
  if (!key) return;
  balanceJobs.add(wallet);
  hypeBalance(key, wallet).then((amount) => {
    balanceCache.set(wallet, amount);
    for (const cell of document.querySelectorAll(`td.bal[data-wallet="${wallet}"]`)) {
      cell.textContent = `${formatHype(amount)} $Hype`;
    }
  }).catch(() => {
    for (const cell of document.querySelectorAll(`td.bal[data-wallet="${wallet}"]`)) {
      cell.textContent = "— $Hype";
    }
  }).finally(() => {
    balanceJobs.delete(wallet);
  });
}

function passesSide(trade, filter) {
  const side = filter?.side || "all";
  if (side === "all") return true;
  return trade.side === side;
}

function renderTables() {
  for (const lane of LANES) {
    const board = state.lanes[lane.name];
    const view = tables[lane.name];
    const shown = (trade) => passesSide(trade, board.filter);
    const fresh = board.fresh.filter(shown);
    const aged = board.aged.filter(shown);
    view.freshBody.replaceChildren(...fresh.map((trade) => renderRow(trade)));
    view.agedBody.replaceChildren(...aged.map((trade) => renderRow(trade, trade.days)));
    view.freshEmpty.hidden = fresh.length > 0;
    view.agedEmpty.hidden = aged.length > 0;
  }
  for (const cell of document.querySelectorAll("td.bal")) requestBalance(cell.dataset.wallet);
}

function pushRow(list, trade) {
  list.unshift(trade);
  if (list.length > MAX_ROWS) list.pop();
  renderTables();
}

function priorDays(lastSwap, trade) {
  if (lastSwap == null) return null;
  return Math.floor((trade.time * 1000 - lastSwap) / 86_400_000);
}

function placeTrade(trade, lastSwap) {
  const board = state.lanes[trade.lane];
  if (!board) return;
  const days = priorDays(lastSwap, trade);
  if (lastSwap == null) pushRow(board.fresh, trade);
  if (days != null && (state.agedDays == null || days >= state.agedDays)) {
    pushRow(board.aged, { ...trade, days });
  }
}

async function classify(trade) {
  const key = `${trade.wallet}:${trade.token}`;
  const cached = state.wallets.get(key);
  if (cached?.unknown) return;
  let lastSwap = cached?.lastSwap ?? null;
  if (!cached) {
    try {
      const found = await lastMemeSwap(readAlchemyKey(), trade.wallet, trade.txHash, trade.token);
      if (!found.complete && found.time == null) {
        state.wallets.set(key, { unknown: true });
        return;
      }
      lastSwap = found.time;
    } catch (error) {
      setStatus(error.message || "Could not read a wallet.");
      return;
    }
    state.wallets.set(key, { lastSwap });
  }
  placeTrade(trade, lastSwap);
}

async function pump() {
  if (state.pumping) return;
  state.pumping = true;
  while (state.running && state.queue.length) {
    const trade = state.queue.shift();
    try {
      await classify(trade);
    } catch (error) {
      setStatus(error.message || "Could not read a wallet.");
    }
  }
  state.pumping = false;
  if (state.running) describe();
}

function passesMin(trade) {
  if (state.minUsd == null) return true;
  if (!state.hypeUsd || trade.hype == null) return false;
  return trade.hype >= state.minUsd / state.hypeUsd;
}

async function refreshHype() {
  state.hypeUsd = await loadHypeUsd();
}

function onTrade(trade) {
  if (!state.running) return;
  if (!trade.wallet || !trade.txHash) return;
  const watch = state.streams.get(trade.token);
  const startedAt = watch ? watchStart(watch) : null;
  if (!watch || startedAt == null || trade.time * 1000 < startedAt) return;
  if (!passesMin(trade)) return;
  const lanes = [...watch.timers.keys()];
  let queued = false;
  for (const laneName of lanes) {
    const key = `${laneName}:${trade.txHash}:${trade.wallet}`;
    if (!passesSide(trade, state.lanes[laneName].filter)) continue;
    if (state.seen.has(key)) continue;
    state.seen.add(key);
    state.queue.push({ ...trade, lane: laneName });
    queued = true;
  }
  if (queued) pump();
}

function watchKey(laneName, address) {
  return `${laneName}:${address}`;
}

function laneWatching(address) {
  for (const lane of LANES) {
    if (state.lanes[lane.name].watching.has(address)) return lane.name;
  }
  return "";
}

function watchStart(watch) {
  let earliest = null;
  for (const started of watch.laneStarted?.values() || []) {
    if (earliest == null || started < earliest) earliest = started;
  }
  return earliest;
}

function startWatch(laneName, token) {
  const key = watchKey(laneName, token.address);
  if (state.done.has(key)) return;
  const lane = state.lanes[laneName];
  if (lane.watching.has(token.address)) return;
  let watch = state.streams.get(token.address);
  if (!watch) {
    const stop = openTrades(token, onTrade, () => state.hypeUsd);
    watch = { stop, timers: new Map(), laneStarted: new Map(), token };
    state.streams.set(token.address, watch);
  }
  if (watch.timers.has(laneName)) return;
  const startedAt = Date.now();
  watch.laneStarted.set(laneName, startedAt);
  const timer = window.setTimeout(() => releaseLane(laneName, token.address, true), WATCH_MS);
  watch.timers.set(laneName, timer);
  watch.token = token;
  lane.watching.set(token.address, watch);
  state.opened.add(key);
  describe();
}

function releaseLane(laneName, address, done) {
  const lane = state.lanes[laneName];
  const watch = state.streams.get(address);
  const timer = watch?.timers.get(laneName);
  if (timer) window.clearTimeout(timer);
  watch?.timers.delete(laneName);
  watch?.laneStarted?.delete(laneName);
  lane.watching.delete(address);
  const key = watchKey(laneName, address);
  if (done) state.done.add(key);
  else state.streaks.set(key, { pass: 0, fail: 0 });
  if (watch && watch.timers.size === 0) {
    watch.stop();
    state.streams.delete(address);
  }
  if (state.running) describe();
}

function remember(token) {
  const prev = state.tokens.get(token.address);
  if (!prev) {
    const created = { ...token };
    state.tokens.set(token.address, created);
    return created;
  }
  const hasX = prev.hasX;
  const hasWebsite = prev.hasWebsite;
  const graduatedAt = prev.graduatedAt;
  Object.assign(prev, token, { hasX, hasWebsite });
  if (!prev.graduatedAt && graduatedAt) prev.graduatedAt = graduatedAt;
  return prev;
}

function tipOf(laneName, listed) {
  const token = listed[0];
  if (!token) return { address: "", at: 0 };
  return {
    address: token.address,
    at: laneName === "graduated" ? token.graduatedAt : token.launchedAt,
  };
}

function alreadyThere(laneName, token) {
  const mark = state.cutoff[laneName];
  if (!mark.at) return false;
  if (token.address === mark.address) return true;
  const at = laneName === "graduated" ? token.graduatedAt : token.launchedAt;
  return at <= mark.at;
}

function judge(token) {
  if (token.graduatedAt && laneWatching(token.address) === "new") releaseLane("new", token.address, false);
  const laneName = token.graduatedAt ? "graduated" : "new";
  const key = watchKey(laneName, token.address);
  if (state.done.has(key)) return;
  const lane = state.lanes[laneName];
  const prefix = laneName === "graduated" ? "grad" : "new";
  if (!laneOn(prefix)) {
    if (laneWatching(token.address) === laneName) releaseLane(laneName, token.address, false);
    return;
  }
  const watching = laneWatching(token.address) === laneName;
  if (!watching && alreadyThere(laneName, token)) return;
  if (!watching && (lane.filter.wantX || lane.filter.wantWebsite) && (token.hasX == null || token.hasWebsite == null)) return;
  const filter = watching ? { ...lane.filter, wantX: false, wantWebsite: false } : lane.filter;
  const ok = passesPair(token, filter);
  const streak = state.streaks.get(key) || { pass: 0, fail: 0 };
  if (ok) {
    streak.pass += 1;
    streak.fail = 0;
  } else {
    streak.fail += 1;
    streak.pass = 0;
  }
  state.streaks.set(key, streak);
  const passesNeeded = state.opened.has(key) ? PASS_POLLS : 1;
  if (watching && streak.fail >= FAIL_POLLS) releaseLane(laneName, token.address, false);
  else if (!watching && ok && streak.pass >= passesNeeded) startWatch(laneName, token);
}

async function loadPage(stage) {
  return loadBoard(stage, 1);
}

async function poll() {
  if (!state.running || state.polling) return;
  const generation = state.generation;
  state.polling = true;
  state.pollCount += 1;
  const errors = [];
  for (const lane of LANES) {
    if (laneOn(lane.prefix)) continue;
    for (const address of [...state.lanes[lane.name].watching.keys()]) releaseLane(lane.name, address, false);
  }
  if (!state.sawStart) {
    try {
      const cutoff = { new: { address: "", at: 0 }, graduated: { address: "", at: 0 } };
      let complete = true;
      for (const lane of LANES) {
        const listed = await loadPage(lane.stage);
        if (generation !== state.generation) {
          complete = false;
          break;
        }
        cutoff[lane.name] = tipOf(lane.name, listed);
      }
      if (complete && generation === state.generation && state.running) {
        state.cutoff = cutoff;
        state.sawStart = true;
        describe();
      }
    } catch (error) {
      if (generation === state.generation && state.running) setStatus(error.message || "Could not read the board.");
    }
    state.polling = false;
    return;
  }
  const observed = new Map();
  for (const lane of LANES) {
    if (!laneOn(lane.prefix)) continue;
    try {
      const listed = await loadPage(lane.stage);
      if (generation !== state.generation) break;
      for (const token of listed) observed.set(token.address, remember(token));
    } catch (error) {
      errors.push(error.message || `Could not read ${lane.label.toLowerCase()} pairs.`);
    }
  }
  const needSocial = [];
  for (const token of observed.values()) {
    const laneName = token.graduatedAt ? "graduated" : "new";
    if (state.done.has(watchKey(laneName, token.address)) || laneWatching(token.address)) continue;
    const lane = state.lanes[laneName];
    if ((lane.filter.wantX || lane.filter.wantWebsite) && (token.hasX == null || token.hasWebsite == null)) needSocial.push(token);
  }
  for (let index = 0; index < needSocial.length; index += 4) {
    await Promise.all(needSocial.slice(index, index + 4).map((token) => loadSocials(token).catch(() => token)));
    if (generation !== state.generation) break;
  }
  if (generation === state.generation) {
    for (const token of observed.values()) judge(token);
  }
  state.polling = false;
  if (generation !== state.generation || !state.running) return;
  if (errors.length) setStatus(errors.join(" "));
  else describe();
}

function closeStreams() {
  for (const watch of state.streams.values()) {
    for (const timer of watch.timers.values()) window.clearTimeout(timer);
    watch.stop();
  }
  state.streams.clear();
}

function stopScan() {
  state.generation += 1;
  state.running = false;
  state.polling = false;
  window.clearInterval(state.pollTimer);
  closeStreams();
  state.queue = [];
  state.pollCount = 0;
  state.tokens.clear();
  state.streaks.clear();
  state.done.clear();
  state.cutoff = { new: { address: "", at: 0 }, graduated: { address: "", at: 0 } };
  state.sawStart = false;
  state.opened.clear();
  for (const lane of Object.values(state.lanes)) {
    lane.watching.clear();
    lane.matched = 0;
  }
}

async function startScan() {
  if (!readAlchemyKey()) {
    setStatus("Paste an Alchemy key first. Each visitor uses their own key.");
    return;
  }
  applyFilters();
  stopScan();
  const generation = state.generation;
  state.startedAt = Date.now();
  state.running = true;
  setStatus("Waiting for a new pair.");
  try {
    await refreshHype();
  } catch (error) {
    state.running = false;
    setStatus(error.message || "HYPE price unavailable.");
    return;
  }
  if (generation !== state.generation) return;
  await poll();
  if (generation !== state.generation || !state.running) return;
  state.pollTimer = window.setInterval(() => {
    refreshHype().catch(() => {});
    poll();
  }, 1000);
}

function popFor(name) {
  return document.querySelector(`#${name}FilterPop`);
}

function closePops(except) {
  for (const name of ["new", "grad"]) {
    if (name === except) continue;
    popFor(name).hidden = true;
  }
}

for (const name of ["new", "grad"]) {
  document.querySelector(`#${name}FilterToggle`).addEventListener("click", (event) => {
    event.stopPropagation();
    const pop = popFor(name);
    const open = pop.hidden;
    closePops(open ? name : null);
    pop.hidden = !open;
  });
  document.querySelector(`#${name}FilterClose`).addEventListener("click", () => {
    popFor(name).hidden = true;
  });
  document.querySelector(`#${name}Apply`).addEventListener("click", () => {
    applyFilters();
    popFor(name).hidden = true;
    if (state.running) poll();
  });
  document.querySelector(`#${name}Watch`).addEventListener("change", () => {
    if (state.running) poll();
  });
}

document.querySelector("#start").addEventListener("click", startScan);
document.querySelector("#stop").addEventListener("click", () => {
  stopScan();
  describe();
});
document.body.addEventListener("click", (event) => {
  const button = event.target.closest("button.trader");
  if (!button) return;
  copyWallet(button.dataset.wallet || "");
  toast.hidden = false;
  window.setTimeout(() => {
    toast.hidden = true;
  }, 1600);
});
document.addEventListener("click", (event) => {
  for (const name of ["new", "grad"]) {
    const pop = popFor(name);
    if (pop.hidden || pop.contains(event.target)) continue;
    pop.hidden = true;
  }
});
renderTables();
