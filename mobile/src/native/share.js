// Sharing a round from the phone's share sheet. The text is pure (Node tests run it).

/** "+$4.20" / "-0.05 SOL" for a pnl in stake units. */
export function money(pnl, currency) {
  const sign = pnl > 0 ? "+" : pnl < 0 ? "-" : "";
  const a = Math.abs(pnl);
  return currency === "USDC" ? `${sign}$${a.toFixed(2)}` : `${sign}${a.toFixed(a < 1 ? 3 : 2)} SOL`;
}

/** The text a share sends for a round's end. */
export function shareText({ outcome, pnl, asset }, currency) {
  const on = asset ? ` on ${asset}` : "";
  if (outcome === "win") return `Just raced ${money(pnl, currency)}${on} in PaperWheels. Paper cars, real charts.`;
  if (outcome === "liquidated") return `Got liquidated${on} in PaperWheels. The chart drove me off the road.`;
  return `Raced${on} in PaperWheels: ${money(pnl, currency)}. Paper cars, real charts.`;
}
