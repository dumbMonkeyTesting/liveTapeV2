import { hypeBalance, isContract, memeSwaps, recentMemeCoins, touchedToken } from "./alchemy.js";
import { renderBundlePanel } from "./bundle-panel.js";
import { classifyWallet, findBundles } from "./buckets.js";
import { formatHype, formatMc } from "./format.js";
import { loadCandlePage, loadHolders, loadHypeUsd, loadToken, loadTrades } from "./montra.js";
import { fromCard, tradeFromEvent } from "./terminals/montra.js";
import { bindAlchemyKey, mountSidebar, readAlchemyKey } from "./ui.js";

const MAX_WALLETS = 100;
const MAX_TRADE_PAGES = 400;
const HOUR = 60 * 60 * 1000;
const TEN_MIN = 10 * 60 * 1000;

const statusEl = document.querySelector("#status");
const report = document.querySelector("#report");
const scanButton = document.querySelector("#scan");

bindAlchemyKey(document.querySelector("#apiKey"));
mountSidebar("scan");

let scanning = false;

function setStatus(text) {
  statusEl.textContent = text;
}

function numberValue(id, fallback) {
  const number = Number(document.querySelector(`#${id}`).value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return number;
}

function walletLimit() {
  return Math.min(MAX_WALLETS, Math.floor(numberValue("walletCount", 20)));
}

function ageLabel(ms) {
  const minutes = Math.max(0, (Date.now() - ms) / 60000);
  if (minutes < 60) return `${Math.floor(minutes)}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

function formatPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1) return value.toFixed(4);
  return value.toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
}

function formatPct(value) {
  if (!Number.isFinite(value)) return "";
  return `${Math.round(value)}%`;
}

function oneDecimal(value) {
  if (!Number.isFinite(value)) return "—";
  return (Math.round(value * 10) / 10).toString();
}

function elysiumAddress(address) {
  return `https://elysium.kinetiq.xyz/address/${address}`;
}

function gmgnAddress(address) {
  return `https://gmgn.ai/elysium/address/${address}`;
}

function passesMin(trade, minUsd, hypeUsd) {
  if (!hypeUsd || trade.hype == null) return false;
  return trade.hype >= minUsd / hypeUsd;
}

async function earliestBuyers(token, minUsd, hypeUsd) {
  const creator = String(token.creator || "").toLowerCase();
  const card = fromCard(token);
  const buys = [];
  let before;
  for (let page = 0; page < MAX_TRADE_PAGES; page += 1) {
    const json = await loadTrades(token.address, before);
    const rows = json.trades || [];
    if (!rows.length) break;
    for (const row of rows) {
      if (!row.isBuy) continue;
      const wallet = String(row.sender || "").toLowerCase();
      if (!wallet || wallet === creator) continue;
      const trade = tradeFromEvent(card, row, hypeUsd);
      if (!passesMin(trade, minUsd, hypeUsd)) continue;
      buys.push(wallet);
    }
    setStatus(`Reading trades. ${page + 1} pages, ${buys.length} buys over the minimum.`);
    if (rows.length < 200) return uniqueOldest(buys);
    before = rows[rows.length - 1].id;
  }
  throw new Error("This coin has too many trades to reach the first buys.");
}

function uniqueOldest(newestFirst) {
  const wallets = [];
  const seen = new Set();
  for (let index = newestFirst.length - 1; index >= 0; index -= 1) {
    const wallet = newestFirst[index];
    if (seen.has(wallet)) continue;
    seen.add(wallet);
    wallets.push(wallet);
  }
  return wallets;
}

async function hourFlow(address) {
  const cutoff = Date.now() - HOUR;
  let buys = 0;
  let sells = 0;
  let before;
  for (let page = 0; page < 20; page += 1) {
    const json = await loadTrades(address, before);
    const rows = json.trades || [];
    if (!rows.length) break;
    let reached = false;
    for (const row of rows) {
      if (Number(row.t) < cutoff) {
        reached = true;
        break;
      }
      if (row.isBuy) buys += 1;
      else sells += 1;
    }
    if (reached || rows.length < 200) break;
    before = rows[rows.length - 1].id;
  }
  return { buys, sells };
}

function candlePriceUsd(candle, quoteUsd) {
  const close = Number(candle?.close);
  if (!close || !quoteUsd) return null;
  return close * quoteUsd;
}

function priceAt(candles, quoteUsd, target) {
  let chosen = null;
  for (const candle of candles) {
    const time = Number(candle.t);
    if (time > target) continue;
    if (!chosen || time > Number(chosen.t)) chosen = candle;
  }
  return candlePriceUsd(chosen, quoteUsd);
}

function marketMove(token, candles) {
  const quoteUsd = Number(token.quote?.usd) || 0;
  const nowPrice = Number(token.priceUsd);
  const mcap = Number(token.marketCapUsd);
  const supply = nowPrice > 0 ? mcap / nowPrice : null;
  const tenPrice = priceAt(candles, quoteUsd, Date.now() - TEN_MIN);
  const hourPrice = priceAt(candles, quoteUsd, Date.now() - HOUR);
  return {
    fdvThen: tenPrice && supply ? tenPrice * supply : null,
    hourPct: hourPrice && nowPrice ? ((nowPrice - hourPrice) / hourPrice) * 100 : null,
  };
}

function statusMark(token) {
  const ageMin = (Date.now() - Number(token.launchedAt || 0)) / 60000;
  if (ageMin >= 0 && ageMin < 15) return "🆕";
  return "🟡";
}

function link(href, text) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener";
  anchor.textContent = text;
  return anchor;
}

function renderCard(token, holders, hour, fdvThen) {
  report.replaceChildren();
  const card = document.createElement("section");
  card.className = "scan-card";
  const price = Number(token.priceUsd);
  const mcap = Number(token.marketCapUsd);
  const change = Number(token.change24hPct);
  const quote = token.quote?.symbol || "";
  const title = document.createElement("div");
  title.className = "scan-title";
  const mark = statusMark(token);
  if (token.poolId) title.appendChild(link(`https://dexscreener.com/elysium/${token.poolId}`, mark));
  else title.append(mark);
  title.appendChild(link(`https://montramarkets.xyz/token/${token.address}`, token.symbol || token.name || "Token"));
  const stats = document.createElement("span");
  stats.textContent = `[${formatMc(mcap).replace("$", "")}/${formatPct(change) || "—"}] $${token.symbol || ""}/${quote}`;
  title.appendChild(stats);
  card.appendChild(title);

  addLine(card, `🌐 Elysium @ Montra`);
  addLine(card, `💰 USD: ${formatPrice(price)}`);
  const fdv = document.createElement("div");
  fdv.className = "scan-line";
  fdv.textContent = fdvThen
    ? `💎 FDV: ${formatMc(fdvThen)} ⇨ ${formatMc(mcap)} [10m]`
    : `💎 FDV: ${formatMc(mcap)}`;
  card.appendChild(fdv);
  const poolValue = holders?.inPoolPct ? (Number(holders.inPoolPct) / 100) * mcap : null;
  if (poolValue) addLine(card, `💦 Liq: ${formatMc(poolValue)}`);
  addLine(card, `📊 Vol: ${formatMc(Number(token.volume24hUsd))} · Age: ${ageLabel(Number(token.launchedAt) || Date.now())}`);
  const hourPct = hour?.pct;
  const hourIcon = !Number.isFinite(hourPct) ? "🚀" : hourPct >= 0 ? "📈" : "📉";
  addLine(
    card,
    `${hourIcon} 1H: ${formatMc(Number(token.volume1hUsd))}${Number.isFinite(hourPct) ? ` · ${formatPct(hourPct)}` : ""} 🅑 ${hour?.buys ?? 0} Ⓢ ${hour?.sells ?? 0}`,
  );

  const th = document.createElement("div");
  th.className = "scan-line";
  th.append("👥 TH: ");
  const people = (holders?.holders || []).slice(0, 5);
  people.forEach((holder, index) => {
    const holderLink = link(elysiumAddress(holder.address), oneDecimal(holder.pct));
    if (holder.isCreator) {
      const strong = document.createElement("strong");
      strong.appendChild(holderLink);
      th.append(strong);
    } else {
      th.append(holderLink);
    }
    if (index < people.length - 1) th.append(" · ");
  });
  if (Number.isFinite(Number(holders?.top10Pct))) {
    th.append(` [${oneDecimal(holders.top10Pct)}%]`);
  }
  card.appendChild(th);

  const buckets = document.createElement("div");
  buckets.className = "buckets";
  buckets.append(
    bucket("fresh", "🌱", "Fresh"),
    bucket("internal", "🔄", "Internal Transfer"),
    bucket("aged", "💤", "Old"),
    bucket("sam", "👁", "Small amnt wallets"),
    bucket("normie", "👤", "Normies"),
  );
  card.appendChild(buckets);
  report.appendChild(card);
}

function addLine(parent, text) {
  const line = document.createElement("div");
  line.className = "scan-line";
  line.textContent = text;
  parent.appendChild(line);
}

function bucket(kind, icon, label) {
  const block = document.createElement("section");
  block.className = "bucket";
  block.dataset.kind = kind;
  const row = document.createElement("div");
  row.className = "bucket-row";
  const glyph = document.createElement("span");
  glyph.textContent = icon;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "count-num";
  button.textContent = "0";
  button.setAttribute("aria-expanded", "false");
  const name = document.createElement("span");
  name.textContent = label;
  const list = document.createElement("ul");
  list.className = "bucket-list";
  list.hidden = true;
  button.addEventListener("click", () => {
    const open = list.hidden;
    list.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && showsBalance(kind)) loadHypeBalances(list);
  });
  row.append(glyph, button, name);
  block.append(row, list);
  return block;
}

function fillBuckets(groups) {
  for (const kind of ["fresh", "internal", "aged", "sam", "normie"]) {
    const block = report.querySelector(`[data-kind="${kind}"]`);
    const button = block.querySelector("button");
    const list = block.querySelector("ul");
    const wallets = groups[kind];
    const wasOpen = button.getAttribute("aria-expanded") === "true";
    button.textContent = String(wallets.length);
    list.replaceChildren(...wallets.map((address) => walletItem(address, showsBalance(kind))));
    list.hidden = !wasOpen;
    if (showsBalance(kind) && wasOpen) loadHypeBalances(list);
  }
}

function showsBalance(kind) {
  return kind === "fresh" || kind === "aged";
}

async function loadHypeBalances(list) {
  const key = readAlchemyKey();
  const rows = [...list.querySelectorAll(".hype-balance")];
  if (!key) {
    for (const row of rows) row.textContent = "— $Hype";
    return;
  }
  await Promise.all(rows.map(async (row) => {
    row.textContent = "… $Hype";
    try {
      const amount = await hypeBalance(key, row.dataset.wallet);
      row.textContent = `${formatHype(amount)} $Hype`;
    } catch {
      row.textContent = "— $Hype";
    }
  }));
}

function walletItem(address, withBalance = false) {
  const item = document.createElement("li");
  const text = document.createElement("span");
  text.textContent = address;
  item.append(text, link(elysiumAddress(address), "Elysium"), link(gmgnAddress(address), "GMGN"));
  if (withBalance) {
    const balance = document.createElement("span");
    balance.className = "hype-balance";
    balance.dataset.wallet = address;
    item.append(balance);
  }
  return item;
}

async function scan() {
  if (scanning) return;
  const key = readAlchemyKey();
  const address = document.querySelector("#ca").value.trim().toLowerCase();
  if (!key) {
    setStatus("Paste an Alchemy key first. Each visitor uses their own key.");
    return;
  }
  if (!/^0x[a-f0-9]{40}$/.test(address)) {
    setStatus("Paste a token address.");
    return;
  }
  const minUsd = numberValue("minUsd", 50);
  const limit = walletLimit();
  scanning = true;
  scanButton.disabled = true;
  report.replaceChildren();
  setStatus("Loading the coin.");
  try {
    const [token, hypeUsd] = await Promise.all([loadToken(address), loadHypeUsd()]);
    const [holders, hourTrades, candles] = await Promise.all([
      loadHolders(address).catch(() => null),
      hourFlow(address).catch(() => ({ buys: 0, sells: 0 })),
      loadCandlePage(address, "1m").catch(() => ({ candles: [] })),
    ]);
    const move = marketMove(token, candles.candles || []);
    renderCard(token, holders, { ...hourTrades, pct: move.hourPct }, move.fdvThen);
    const buyers = await earliestBuyers(token, minUsd, hypeUsd);
    const quote = {
      address: String(token.quote?.address || "").toLowerCase(),
      symbol: token.quote?.symbol || "",
      usd: Number(token.quote?.usd) || 0,
      native: Boolean(token.quote?.native),
    };
    const groups = { fresh: [], internal: [], aged: [], sam: [], normie: [] };
    let accepted = 0;
    for (const wallet of buyers) {
      if (accepted >= limit) break;
      let contract = false;
      try {
        contract = await isContract(key, wallet);
      } catch (error) {
        setStatus(error.message || "Could not read a wallet.");
        continue;
      }
      if (contract) continue;
      let touched = false;
      try {
        touched = await touchedToken(key, wallet, address);
      } catch (error) {
        setStatus(error.message || "Could not read a wallet.");
        continue;
      }
      if (!touched) continue;
      setStatus(`Checking wallet ${accepted + groups.internal.length + 1} of ${limit}.`);
      let found;
      try {
        found = await memeSwaps(key, wallet, address, hypeUsd, quote);
      } catch (error) {
        setStatus(error.message || "Could not read a wallet.");
        continue;
      }
      if (!found.complete && !found.swaps.some((swap) => swap.token && swap.token !== address)) continue;
      const bucketed = classifyWallet(found.swaps, address);
      if (bucketed.internal) {
        groups.internal.push(wallet);
        fillBuckets(groups);
        continue;
      }
      accepted += 1;
      if (bucketed.fresh) groups.fresh.push(wallet);
      if (bucketed.aged) groups.aged.push(wallet);
      if (bucketed.sam) groups.sam.push(wallet);
      if (!bucketed.fresh && !bucketed.aged && !bucketed.sam) groups.normie.push(wallet);
      fillBuckets(groups);
    }
    fillBuckets(groups);
    setStatus(`Checking ${groups.normie.length} normies for bundles.`);
    const histories = [];
    for (const wallet of groups.normie) {
      try {
        const coins = await recentMemeCoins(key, wallet, address, hypeUsd, quote);
        histories.push({ address: wallet, coins });
      } catch (error) {
        setStatus(error.message || "Could not read a wallet.");
      }
    }
    report.appendChild(renderBundlePanel(findBundles(histories)));
    const scannedCount = accepted + groups.internal.length;
    setStatus(`Scanned ${scannedCount} wallets. ${groups.internal.length} internal transfer${groups.internal.length === 1 ? "" : "s"} added on top of ${limit}.`);
  } catch (error) {
    setStatus(error.message || "Scan failed.");
  } finally {
    scanning = false;
    scanButton.disabled = false;
  }
}

document.querySelector("#scan").addEventListener("click", scan);
document.querySelector("#ca").addEventListener("keydown", (event) => {
  if (event.key === "Enter") scan();
});
