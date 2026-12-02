function blank(value) {
  return value == null || String(value).trim() === "";
}

function numberOrNull(value) {
  if (blank(value)) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return number;
}

export function readPairFilter(fields) {
  const thousands = (value) => {
    const number = numberOrNull(value);
    return number == null ? null : number * 1000;
  };
  return {
    ageMin: numberOrNull(fields.ageMin),
    ageMax: numberOrNull(fields.ageMax),
    mcapMin: thousands(fields.mcapMin),
    mcapMax: thousands(fields.mcapMax),
    volumeMin: thousands(fields.volumeMin),
    volumeMax: thousands(fields.volumeMax),
    holdersMin: numberOrNull(fields.holdersMin),
    holdersMax: numberOrNull(fields.holdersMax),
    wantX: Boolean(fields.wantX),
    wantWebsite: Boolean(fields.wantWebsite),
    side: fields.side === "buy" || fields.side === "sell" ? fields.side : "all",
    minUsd: numberOrNull(fields.minUsd),
    agedDays: numberOrNull(fields.agedDays),
  };
}

export function appearedAfterStart(address, baseline) {
  return !baseline.has(address);
}

export function pairAgeMinutes(token, now = Date.now()) {
  if (!token.launchedAt) return null;
  return (now - token.launchedAt) / 60000;
}

export function passesPair(token, filter, now = Date.now()) {
  const age = pairAgeMinutes(token, now);
  if (filter.ageMin != null && (age == null || age < filter.ageMin)) return false;
  if (filter.ageMax != null && (age == null || age > filter.ageMax)) return false;
  if (filter.mcapMin != null && token.marketCapUsd < filter.mcapMin) return false;
  if (filter.mcapMax != null && token.marketCapUsd > filter.mcapMax) return false;
  if (filter.volumeMin != null && token.volumeUsd < filter.volumeMin) return false;
  if (filter.volumeMax != null && token.volumeUsd > filter.volumeMax) return false;
  if (filter.holdersMin != null && token.holders < filter.holdersMin) return false;
  if (filter.holdersMax != null && token.holders > filter.holdersMax) return false;
  if (filter.wantX && token.hasX !== true) return false;
  if (filter.wantWebsite && token.hasWebsite !== true) return false;
  return true;
}

export function walletBucket(lastSwapMs, agedDays, now = Date.now()) {
  if (lastSwapMs == null) return { kind: "fresh", days: null };
  const days = Math.floor((now - lastSwapMs) / 86_400_000);
  if (agedDays == null || days >= agedDays) return { kind: "aged", days };
  return { kind: "skip", days };
}
