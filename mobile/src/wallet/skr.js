// Pay with SKR: Jupiter swaps the phone wallet's SKR into exactly the USDC asked for and sends
// it to the game key (`receiver`), in one transaction the phone wallet signs. Only Jupiter's own
// routes (JupiterZ excluded): those need nobody's signature but the phone wallet's, so a wallet
// that adjusts the fee before signing (Seed Vault does) can't break the swap. No React here.

/** The /order URL: SKR in, exactly `usdcOut` micro-USDC out to `receiver`. */
export function orderUrl({ api, skr, usdc, usdcOut, taker, receiver }) {
  const q = new URLSearchParams({
    inputMint: skr,
    outputMint: usdc,
    amount: String(usdcOut),
    swapMode: "ExactOut",
    excludeRouters: "jupiterz",
  });
  if (taker) q.set("taker", taker);
  if (receiver) q.set("receiver", receiver);
  return `${api}/order?${q}`;
}

/** Jupiter's answer → { skrIn, usdcOut, tx (base64, null for a quote), lastValidBlockHeight }.
 *  Throws a sentence a player can read when there's no swap to sign. */
export function readOrder(body, { quote = false } = {}) {
  if (!body || typeof body !== "object") throw new Error("Couldn't get an SKR price. Try again.");
  const why = `${body.error ?? ""} ${body.errorMessage ?? ""}`.trim();
  if (/insufficient|not enough|balance/i.test(why)) throw new Error("Your wallet doesn't have enough for that: the SKR, plus a little SOL for the fee.");
  if (!body.inAmount || !body.outAmount) throw new Error(why ? `No SKR swap right now: ${why}` : "No SKR swap right now. Try again.");
  if (!quote && !body.transaction) throw new Error(why ? `No SKR swap right now: ${why}` : "No SKR swap right now. Try again.");
  return {
    skrIn: BigInt(body.inAmount),
    usdcOut: BigInt(body.outAmount),
    tx: body.transaction || null,
    lastValidBlockHeight: Number(body.lastValidBlockHeight) || null,
  };
}

/** One /order call. `params` as orderUrl; no taker = a price quote only. */
export async function skrOrder(fetchFn, params) {
  const res = await fetchFn(orderUrl(params), { headers: { accept: "application/json" } });
  if (res.status === 429) throw new Error("Too many SKR prices asked for. Wait a moment and try again.");
  let body = null;
  try {
    body = await res.json();
  } catch {
    // not JSON: readOrder says so
  }
  return readOrder(body, { quote: !params.taker });
}
