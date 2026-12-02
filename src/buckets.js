const DAY = 86_400_000;
const AGED_DAYS = 14;
const SMALL_USD = 1;
const SMALL_COUNT = 5;

export function classifyWallet(swaps, token, now = Date.now()) {
  const scanned = String(token || "").toLowerCase();
  const list = [...(swaps || [])].filter((swap) => swap?.time != null).sort((a, b) => b.time - a.time);
  const newest = list[0];
  const lastIsScanned = newest?.token === scanned;
  const otherSwaps = list.filter((swap) => swap.token !== scanned);
  const others = otherSwaps.filter((swap) => !swap.internal);
  const internalOthers = otherSwaps.some((swap) => swap.internal);
  const fresh = others.length === 0;
  const days = others.length ? Math.floor((now - others[0].time) / DAY) : null;
  const aged = days != null && days >= AGED_DAYS;
  const recent = others.slice(0, SMALL_COUNT);
  const fiveSmall = recent.length >= SMALL_COUNT && recent.every((swap) => swap.usd != null && swap.usd < SMALL_USD);
  let streak = 0;
  let boundary = null;
  for (const swap of others) {
    if (swap.usd != null && swap.usd < SMALL_USD) {
      streak += 1;
      continue;
    }
    if (swap.usd != null && swap.usd > SMALL_USD) boundary = swap;
    break;
  }
  const oldBoundary = streak > 0 && streak < SMALL_COUNT && boundary != null && now - boundary.time >= AGED_DAYS * DAY;
  const sam = lastIsScanned && (fiveSmall || oldBoundary);
  if (lastIsScanned && internalOthers && (fresh || aged || sam)) {
    return { fresh: false, aged: false, sam: false, internal: true };
  }
  return { fresh: fresh && !internalOthers, aged, sam, internal: false };
}

function requiredMatches(count) {
  if (count <= 0) return Infinity;
  if (count <= 3) return 1;
  return Math.ceil(count / 2);
}

function containsAll(coins, addresses) {
  const owned = new Set(coins.map((coin) => coin.address));
  for (const address of addresses) {
    if (!owned.has(address)) return false;
  }
  return true;
}

function sharedCoins(members) {
  const [first] = members;
  return first.coins
    .filter((coin) => members.every((member) => member.coins.some((item) => item.address === coin.address)))
    .map((coin) => {
      let symbol = "";
      let time = 0;
      for (const member of members) {
        const match = member.coins.find((item) => item.address === coin.address);
        if (!match) continue;
        if (!symbol && match.symbol) symbol = match.symbol;
        if (match.time > time) time = match.time;
      }
      return { address: coin.address, symbol, time };
    })
    .sort((a, b) => b.time - a.time);
}

export function findBundles(wallets) {
  const lists = (wallets || []).filter((wallet) => wallet?.coins?.length);
  const bundles = new Map();
  for (let left = 0; left < lists.length; left += 1) {
    for (let right = left + 1; right < lists.length; right += 1) {
      const seed = lists[left].coins.filter((coin) => lists[right].coins.some((item) => item.address === coin.address));
      if (seed.length < requiredMatches(lists[left].coins.length)) continue;
      if (seed.length < requiredMatches(lists[right].coins.length)) continue;
      const seedAddresses = seed.map((coin) => coin.address);
      const members = lists.filter((wallet) => (
        containsAll(wallet.coins, seedAddresses) && seed.length >= requiredMatches(wallet.coins.length)
      ));
      if (members.length < 2) continue;
      const coins = sharedCoins(members);
      if (members.some((wallet) => coins.length < requiredMatches(wallet.coins.length))) continue;
      const key = members.map((wallet) => wallet.address).sort().join("|");
      const existing = bundles.get(key);
      if (!existing || coins.length > existing.coins.length) {
        bundles.set(key, {
          wallets: members.map((wallet) => wallet.address),
          coins,
        });
      }
    }
  }
  return [...bundles.values()].sort((a, b) => b.wallets.length - a.wallets.length || b.coins.length - a.coins.length);
}
