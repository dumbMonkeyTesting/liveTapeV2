export const DEFAULT_FILTERS = [
  { type: "all", min: "0", max: "1" },
  { type: "all", min: "1", max: "10" },
  { type: "all", min: "10", max: "100" },
];

export function readBound(value) {
  if (value == null || String(value).trim() === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return number;
}

export function matches(trade, filter) {
  if (filter.type !== "all" && trade.side !== filter.type) return false;
  if (!Number.isFinite(trade.hype)) return false;
  if (filter.min != null && trade.hype < filter.min) return false;
  if (filter.max != null && trade.hype >= filter.max) return false;
  return true;
}
