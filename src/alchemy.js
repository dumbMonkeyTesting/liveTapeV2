import { wholeAmount } from "./montra.js";

const QUOTE_SYMBOLS = new Set(["HYPE", "WHYPE", "USDC", "USDT", "USD", "USDBC", "WETH"]);
const STABLE_SYMBOLS = new Set(["USDC", "USDT", "USD", "USDBC"]);
const QUOTE_ADDRESSES = new Set(["0xba876237b0f021a6c6d852d6c26e107997cc5e81"]);
const MAX_PAGES = 20;

function endpoint(apiKey) {
  return `https://elysium-mainnet.g.alchemy.com/v2/${encodeURIComponent(apiKey.trim())}`;
}

async function rpc(apiKey, method, params) {
  let delay = 400;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(endpoint(apiKey), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (response.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= 2;
      continue;
    }
    if (!response.ok) throw new Error(`Alchemy HTTP ${response.status}`);
    const json = await response.json();
    if (json.error) throw new Error(json.error.message || "Alchemy error");
    return json.result;
  }
  throw new Error("Alchemy is rate limiting. Try again in a moment.");
}

function isQuote(transfer) {
  if (transfer.category === "external" || transfer.category === "internal") return true;
  if (QUOTE_SYMBOLS.has(String(transfer.asset || "").toUpperCase())) return true;
  return QUOTE_ADDRESSES.has(assetAddress(transfer));
}

function assetAddress(leg) {
  return String(leg.rawContract?.address || "").toLowerCase();
}

function isMemeSwap(legs, wallet, ignoreToken) {
  const address = wallet.toLowerCase();
  const ignore = (ignoreToken || "").toLowerCase();
  let inbound = false;
  let outbound = false;
  let meme = false;
  for (const leg of legs) {
    if (leg.from?.toLowerCase() === address) outbound = true;
    if (leg.to?.toLowerCase() === address) inbound = true;
    if (!isQuote(leg) && assetAddress(leg) !== ignore) meme = true;
  }
  return inbound && outbound && meme;
}

function blockNumber(leg) {
  return Number.parseInt(leg?.blockNum || "0x0", 16) || 0;
}

function swapTime(legs) {
  const stamp = legs.find((leg) => leg.metadata?.blockTimestamp)?.metadata.blockTimestamp;
  const time = stamp ? Date.parse(stamp) : NaN;
  return Number.isFinite(time) ? time : null;
}

async function pageTransfers(apiKey, address, direction, pageKey) {
  const params = {
    category: ["external", "internal", "erc20"],
    order: "desc",
    maxCount: "0x32",
    withMetadata: true,
    excludeZeroValue: true,
  };
  params[direction] = address;
  if (pageKey) params.pageKey = pageKey;
  return rpc(apiKey, "alchemy_getAssetTransfers", [params]);
}

function remember(byHash, transfers, skip) {
  for (const leg of transfers || []) {
    const hash = String(leg.hash || "").toLowerCase();
    if (!hash || hash === skip) continue;
    const legs = byHash.get(hash) || [];
    legs.push(leg);
    byHash.set(hash, legs);
  }
}

function oldestBlock(transfers) {
  let oldest = null;
  for (const leg of transfers || []) {
    const block = blockNumber(leg);
    if (oldest == null || block < oldest) oldest = block;
  }
  return oldest;
}

export async function lastMemeSwap(apiKey, wallet, skipHash, ignoreToken) {
  const byHash = new Map();
  const skip = (skipHash || "").toLowerCase();
  let fromKey;
  let toKey;
  let fromDone = false;
  let toDone = false;
  let fromFloor = null;
  let toFloor = null;
  for (let page = 0; page < MAX_PAGES && (!fromDone || !toDone); page += 1) {
    const [outgoing, incoming] = await Promise.all([
      fromDone ? null : pageTransfers(apiKey, wallet, "fromAddress", fromKey),
      toDone ? null : pageTransfers(apiKey, wallet, "toAddress", toKey),
    ]);
    if (outgoing) {
      remember(byHash, outgoing.transfers, skip);
      const oldest = oldestBlock(outgoing.transfers);
      if (oldest != null) fromFloor = oldest;
      fromKey = outgoing.pageKey || null;
      fromDone = !fromKey;
    }
    if (incoming) {
      remember(byHash, incoming.transfers, skip);
      const oldest = oldestBlock(incoming.transfers);
      if (oldest != null) toFloor = oldest;
      toKey = incoming.pageKey || null;
      toDone = !toKey;
    }
    let newest = null;
    for (const legs of byHash.values()) {
      const block = blockNumber(legs[0]);
      const seenFrom = fromDone || (fromFloor != null && fromFloor <= block);
      const seenTo = toDone || (toFloor != null && toFloor <= block);
      if (!seenFrom || !seenTo || !isMemeSwap(legs, wallet, ignoreToken)) continue;
      const time = swapTime(legs);
      if (time == null) continue;
      if (newest == null || time > newest) newest = time;
    }
    if (newest != null) return { time: newest, complete: true };
    if (fromDone && toDone) return { time: null, complete: true };
  }
  return { time: null, complete: false };
}

function legAmount(leg) {
  const direct = Number(leg.value);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const hex = leg.rawContract?.value;
  if (!hex) return null;
  const rawDecimals = String(leg.rawContract?.decimal ?? "");
  const parsed = rawDecimals.startsWith("0x") || rawDecimals.startsWith("0X")
    ? Number.parseInt(rawDecimals, 16)
    : Number(rawDecimals);
  const decimals = Number.isFinite(parsed) ? parsed : 18;
  try {
    return wholeAmount(BigInt(hex).toString(10), decimals);
  } catch {
    return null;
  }
}

function legUsd(leg, hypeUsd, quote) {
  const amount = legAmount(leg);
  if (amount == null) return null;
  const symbol = String(leg.asset || "").toUpperCase();
  const address = assetAddress(leg);
  const quoteAddress = String(quote?.address || "").toLowerCase();
  const quoteSymbol = String(quote?.symbol || "").toUpperCase();
  if (STABLE_SYMBOLS.has(symbol)) return amount;
  if (leg.category === "external" || leg.category === "internal" || symbol === "HYPE" || symbol === "WHYPE" || QUOTE_ADDRESSES.has(address)) {
    return hypeUsd ? amount * hypeUsd : null;
  }
  if (quoteAddress && address === quoteAddress) {
    if (quote?.native || quoteSymbol === "HYPE" || quoteSymbol === "WHYPE") return hypeUsd ? amount * hypeUsd : null;
    return quote?.usd ? amount * quote.usd : null;
  }
  if (quoteSymbol && symbol === quoteSymbol && quote?.usd) return amount * quote.usd;
  return null;
}

function swapUsd(legs, hypeUsd, quote) {
  let best = null;
  for (const leg of legs) {
    if (!isQuote(leg)) continue;
    const usd = legUsd(leg, hypeUsd, quote);
    if (usd == null) continue;
    if (best == null || usd > best) best = usd;
  }
  return best;
}

function memeToken(legs) {
  for (const leg of legs) {
    if (isQuote(leg)) continue;
    const address = assetAddress(leg);
    if (address) return address;
  }
  return "";
}

function memeSymbol(legs) {
  for (const leg of legs) {
    if (isQuote(leg)) continue;
    const symbol = String(leg.asset || "").trim();
    if (symbol) return symbol;
  }
  return "";
}

function seenSwaps(byHash, wallet, hypeUsd, quote, fromDone, toDone, fromFloor, toFloor) {
  const swaps = [];
  for (const legs of byHash.values()) {
    const block = blockNumber(legs[0]);
    const seenFrom = fromDone || (fromFloor != null && fromFloor <= block);
    const seenTo = toDone || (toFloor != null && toFloor <= block);
    if (!seenFrom || !seenTo || !isMemeSwap(legs, wallet, "")) continue;
    const time = swapTime(legs);
    if (time == null) continue;
    swaps.push({
      time,
      usd: swapUsd(legs, hypeUsd, quote),
      token: memeToken(legs),
      symbol: memeSymbol(legs),
      internal: legs.some((leg) => leg.category === "internal"),
    });
  }
  swaps.sort((a, b) => b.time - a.time);
  return swaps;
}

export async function hypeBalance(apiKey, wallet) {
  const hex = await rpc(apiKey, "eth_getBalance", [wallet, "latest"]);
  return wholeAmount(BigInt(hex).toString(10), 18);
}

export async function isContract(apiKey, wallet) {
  const code = await rpc(apiKey, "eth_getCode", [wallet, "latest"]);
  if (!code || code === "0x") return false;
  return true;
}

export async function touchedToken(apiKey, wallet, token) {
  const base = {
    contractAddresses: [token],
    category: ["erc20"],
    maxCount: "0x1",
    order: "desc",
  };
  const [incoming, outgoing] = await Promise.all([
    rpc(apiKey, "alchemy_getAssetTransfers", [{ ...base, toAddress: wallet }]),
    rpc(apiKey, "alchemy_getAssetTransfers", [{ ...base, fromAddress: wallet }]),
  ]);
  return Boolean(incoming?.transfers?.length || outgoing?.transfers?.length);
}

function hasRecentHistory(swaps, token) {
  if (!swaps.length) return false;
  return swaps.filter((swap) => swap.token !== token).length >= 6;
}

export async function memeSwaps(apiKey, wallet, token, hypeUsd, quote) {
  const scanned = String(token || "").toLowerCase();
  const byHash = new Map();
  let fromKey;
  let toKey;
  let fromDone = false;
  let toDone = false;
  let fromFloor = null;
  let toFloor = null;
  for (let page = 0; page < MAX_PAGES && (!fromDone || !toDone); page += 1) {
    const [outgoing, incoming] = await Promise.all([
      fromDone ? null : pageTransfers(apiKey, wallet, "fromAddress", fromKey),
      toDone ? null : pageTransfers(apiKey, wallet, "toAddress", toKey),
    ]);
    if (outgoing) {
      remember(byHash, outgoing.transfers, "");
      const oldest = oldestBlock(outgoing.transfers);
      if (oldest != null) fromFloor = oldest;
      fromKey = outgoing.pageKey || null;
      fromDone = !fromKey;
    }
    if (incoming) {
      remember(byHash, incoming.transfers, "");
      const oldest = oldestBlock(incoming.transfers);
      if (oldest != null) toFloor = oldest;
      toKey = incoming.pageKey || null;
      toDone = !toKey;
    }
    const swaps = seenSwaps(byHash, wallet, hypeUsd, quote, fromDone, toDone, fromFloor, toFloor);
    if (hasRecentHistory(swaps, scanned)) return { swaps, complete: true };
    if (fromDone && toDone) return { swaps, complete: true };
  }
  const swaps = seenSwaps(byHash, wallet, hypeUsd, quote, fromDone, toDone, fromFloor, toFloor);
  return { swaps, complete: fromDone && toDone };
}

const BUNDLE_COINS = 7;

function otherCoins(swaps, scanned) {
  const coins = [];
  const seen = new Set();
  for (const swap of swaps) {
    if (!swap.token || swap.token === scanned || seen.has(swap.token)) continue;
    seen.add(swap.token);
    coins.push({ address: swap.token, symbol: swap.symbol || "", time: swap.time });
    if (coins.length >= BUNDLE_COINS) break;
  }
  return coins;
}

export async function recentMemeCoins(apiKey, wallet, token, hypeUsd, quote) {
  const scanned = String(token || "").toLowerCase();
  const byHash = new Map();
  let fromKey;
  let toKey;
  let fromDone = false;
  let toDone = false;
  let fromFloor = null;
  let toFloor = null;
  for (let page = 0; page < MAX_PAGES && (!fromDone || !toDone); page += 1) {
    const [outgoing, incoming] = await Promise.all([
      fromDone ? null : pageTransfers(apiKey, wallet, "fromAddress", fromKey),
      toDone ? null : pageTransfers(apiKey, wallet, "toAddress", toKey),
    ]);
    if (outgoing) {
      remember(byHash, outgoing.transfers, "");
      const oldest = oldestBlock(outgoing.transfers);
      if (oldest != null) fromFloor = oldest;
      fromKey = outgoing.pageKey || null;
      fromDone = !fromKey;
    }
    if (incoming) {
      remember(byHash, incoming.transfers, "");
      const oldest = oldestBlock(incoming.transfers);
      if (oldest != null) toFloor = oldest;
      toKey = incoming.pageKey || null;
      toDone = !toKey;
    }
    const swaps = seenSwaps(byHash, wallet, hypeUsd, quote, fromDone, toDone, fromFloor, toFloor);
    if (otherCoins(swaps, scanned).length >= BUNDLE_COINS) return otherCoins(swaps, scanned);
    if (fromDone && toDone) return otherCoins(swaps, scanned);
  }
  return otherCoins(seenSwaps(byHash, wallet, hypeUsd, quote, fromDone, toDone, fromFloor, toFloor), scanned);
}
