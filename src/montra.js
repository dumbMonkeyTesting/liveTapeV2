const API = "/montra";

export function tokenPage(address) {
  return `https://montramarkets.xyz/token/${address}`;
}

export function streamUrl(address) {
  return `${API}/api/tokens/${address}/stream`;
}

function retryable(status, detail) {
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return /busy/i.test(detail || "");
}

export async function getJson(url) {
  let delay = 800;
  let lastDetail = "";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) return response.json();
    let detail = "";
    try {
      detail = (await response.json())?.error || "";
    } catch {
      detail = "";
    }
    lastDetail = detail;
    if (retryable(response.status, detail) && attempt < 7) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= 2;
      continue;
    }
    const error = new Error(detail ? `Montra: ${detail}` : `Montra HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  throw new Error(lastDetail ? `Montra: ${lastDetail}` : "Montra is busy. Try again in a moment.");
}

export function wholeAmount(raw, decimals) {
  if (raw == null) return 0;
  const text = String(raw).trim();
  if (!text || text === "0") return 0;
  const negative = text.startsWith("-");
  const digits = negative ? text.slice(1) : text;
  if (!/^\d+$/.test(digits)) {
    const value = Number(text);
    return Number.isFinite(value) ? value : 0;
  }
  const places = Number(decimals) || 0;
  const padded = digits.padStart(places + 1, "0");
  const whole = padded.slice(0, padded.length - places);
  const frac = padded.slice(padded.length - places, padded.length - places + 12).replace(/0+$/, "");
  const value = Number(frac ? `${whole}.${frac}` : whole);
  return negative ? -value : value;
}

export function circulatingOf(token) {
  return wholeAmount(token.supply, 18) - wholeAmount(token.burned || "0", 18);
}

export async function loadToken(address) {
  return getJson(`${API}/api/tokens/${address}`);
}

export async function loadHolders(address) {
  return getJson(`${API}/api/tokens/${address}/holders?limit=10`);
}

export async function loadHypeUsd() {
  const config = await getJson(`${API}/api/config`);
  const hype = (config.quotes || []).find((quote) => quote.native || quote.symbol === "HYPE");
  const price = Number(hype?.usd);
  if (!price) throw new Error("HYPE price unavailable");
  return price;
}

function withQuery(path, params) {
  const url = new URL(path, window.location.origin);
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  }
  return url;
}

export async function loadTrades(address, before) {
  return getJson(withQuery(`${API}/api/tokens/${address}/trades`, { limit: 200, before }));
}

export async function loadCandlePage(address, interval, to) {
  return getJson(withQuery(`${API}/api/tokens/${address}/candles`, { interval, limit: 2000, to }));
}
