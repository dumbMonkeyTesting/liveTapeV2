import { circulatingOf, getJson, loadToken, streamUrl, wholeAmount } from "../montra.js";

export const id = "montra";

export function fromCard(token) {
  return {
    terminal: id,
    address: token.address.toLowerCase(),
    symbol: token.symbol || "",
    name: token.name || "",
    launchedAt: Number(token.launchedAt) || 0,
    marketCapUsd: Number(token.marketCapUsd) || 0,
    volumeUsd: Number(token.volume24hUsd) || 0,
    holders: Number(token.holders) || 0,
    graduatedAt: Number(token.graduation?.graduatedAt) || 0,
    quoteSymbol: token.quote?.symbol || "",
    quoteNative: Boolean(token.quote?.native) || token.quote?.symbol === "HYPE",
    quoteDecimals: Number(token.quote?.decimals ?? 18),
    quoteUsd: Number(token.quote?.usd) || 0,
    circulating: circulatingOf(token),
    hasX: null,
    hasWebsite: null,
  };
}

export async function loadBoard(stage, page = 1) {
  const sort = stage === "graduated" ? "graduated" : "new";
  const json = await getJson(`/montra/api/tokens?sort=${sort}&stage=${stage}&limit=100&page=${page}`);
  return (json.tokens || []).map(fromCard);
}

export async function loadSocials(token) {
  if (token.hasX != null && token.hasWebsite != null) return token;
  const full = await loadToken(token.address);
  const metadata = full.metadata || {};
  const fresh = fromCard(full);
  token.hasX = Boolean(String(metadata.twitter || "").trim());
  token.hasWebsite = Boolean(String(metadata.website || "").trim());
  token.marketCapUsd = fresh.marketCapUsd;
  token.volumeUsd = fresh.volumeUsd;
  token.holders = fresh.holders;
  token.graduatedAt = fresh.graduatedAt || token.graduatedAt;
  if (fresh.quoteUsd > 0) token.quoteUsd = fresh.quoteUsd;
  if (fresh.circulating > 0) token.circulating = fresh.circulating;
  return token;
}

export function tradeHype(token, quoteAmount, hypeUsd) {
  const quote = wholeAmount(quoteAmount, token.quoteDecimals);
  if (token.quoteNative || token.quoteSymbol === "HYPE" || token.quoteSymbol === "WHYPE") return quote;
  if (!token.quoteUsd || !hypeUsd) return null;
  return (quote * token.quoteUsd) / hypeUsd;
}

export function tradeFromEvent(token, data, hypeUsd) {
  const hype = tradeHype(token, data.quoteAmount, hypeUsd);
  const usd = hype != null && hypeUsd ? hype * hypeUsd : null;
  const price = Number(data.price);
  const mc = price > 0 && token.quoteUsd > 0 ? price * token.circulating * token.quoteUsd : token.marketCapUsd;
  return {
    id: data.id,
    txHash: data.txHash,
    wallet: String(data.sender || "").toLowerCase(),
    side: data.isBuy ? "buy" : "sell",
    time: Math.floor(Number(data.t) / 1000) || Math.floor(Date.now() / 1000),
    hype: Number.isFinite(hype) ? hype : null,
    usd: Number.isFinite(usd) ? usd : null,
    mc: Number.isFinite(mc) ? mc : 0,
    symbol: token.symbol,
    token: token.address,
  };
}

export function openTrades(token, onTrade, hypeUsd) {
  const socket = new EventSource(streamUrl(token.address));
  socket.addEventListener("trade", (event) => {
    try {
      const price = typeof hypeUsd === "function" ? hypeUsd() : hypeUsd;
      onTrade(tradeFromEvent(token, JSON.parse(event.data), price));
    } catch {
      // A live event that is not a trade.
    }
  });
  return () => socket.close();
}
