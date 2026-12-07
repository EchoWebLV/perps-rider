/* ============================================================================
   account-watch.ts — accountSubscribe over one raw websocket, with reconnect
   ----------------------------------------------------------------------------
   One socket, one subscription per account; every notification hands the
   account's bytes (and lamports) to onData. A raw WebSocket, not web3.js's
   rpc-websockets client, so the same code serves the ER and L1 and the tests
   drive it with a fake socket. Used by er-feed (prices, ~20 pushes/s) and by
   chain-round (pot, wallet, round, play balance: pushes only when they change).
   ============================================================================ */

export type Commitment = "processed" | "confirmed" | "finalized";

export interface WatchOpts {
  url: string;
  /** key → account (base58) */
  accounts: Record<string, string>;
  /** `slot` is the notification's context slot: it orders this account's states */
  onData: (key: string, data: Uint8Array, lamports: number, slot: number) => void;
  commitment?: Commitment;
  /** close and reopen a socket that sent nothing for this long; only for accounts that tick
   *  often (price feeds). Off by default: a quiet socket on a rarely-changing account is fine. */
  stallMs?: number;
  /** a dropped socket is back and every subscription confirmed: changes made during the gap
   *  were never pushed, so the caller reads once */
  onReconnect?: () => void;
  /** test seam; defaults to the global WebSocket */
  WebSocketImpl?: typeof WebSocket;
}
export interface WatchHandle { stop: () => void; }

const RECONNECT_MS = [500, 1000, 2000, 5000];

/** An RPC's websocket URL, by web3.js's rule: http → ws, https → wss, an explicit port + 1. */
export function wsUrlOf(rpc: string): string {
  const m = /^(https?):\/\/([^/:]+)(?::(\d+))?(.*)$/.exec(rpc);
  if (!m) return rpc;
  const [, proto, host, port, rest] = m;
  return `${proto === "https" ? "wss" : "ws"}://${host}${port ? `:${Number(port) + 1}` : ""}${rest}`;
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function watchAccounts(opts: WatchOpts): WatchHandle {
  const WS = opts.WebSocketImpl ?? WebSocket;
  const keys = Object.keys(opts.accounts);
  const commitment = opts.commitment ?? "processed";
  let ws: WebSocket | null = null;
  let killed = false;
  let tries = 0;
  let opened = 0; // sockets that reached open; past the first, a full set of acks is a reconnect
  let lastMsg = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let stall: ReturnType<typeof setInterval> | null = null;

  function open(): void {
    if (killed) return;
    const sock = new WS(opts.url);
    ws = sock;
    const byReq = new Map<number, string>(); // request id → key
    const bySub = new Map<number, string>(); // subscription id → key
    const slotOf = new Map<string, number>(); // newest slot delivered per key, this socket
    let reconnect = false;
    sock.onopen = () => {
      lastMsg = Date.now();
      reconnect = opened++ > 0;
      keys.forEach((key, i) => {
        byReq.set(i + 1, key);
        sock.send(JSON.stringify({
          jsonrpc: "2.0", id: i + 1, method: "accountSubscribe",
          params: [opts.accounts[key], { encoding: "base64", commitment }],
        }));
      });
    };
    sock.onmessage = (ev: MessageEvent) => {
      lastMsg = Date.now();
      let m: any;
      try { m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)); } catch { return; }
      if (typeof m?.id === "number" && typeof m.result === "number") {
        const key = byReq.get(m.id);
        if (key) bySub.set(m.result, key);
        if (reconnect && bySub.size === keys.length) { reconnect = false; opts.onReconnect?.(); }
        return;
      }
      if (m?.method !== "accountNotification") return;
      const key = bySub.get(m.params?.subscription);
      const value = m.params?.result?.value;
      const b64 = value?.data?.[0];
      if (!key || typeof b64 !== "string") return;
      const slot = Number(m.params?.result?.context?.slot ?? 0);
      if (slot < (slotOf.get(key) ?? 0)) return; // an older state than one already delivered
      slotOf.set(key, slot);
      tries = 0; // a real update: the connection is good, reset the backoff
      opts.onData(key, fromBase64(b64), Number(value.lamports ?? 0), slot);
    };
    sock.onerror = () => { /* close fires next */ };
    sock.onclose = () => {
      if (ws === sock) ws = null;
      if (killed || retry) return;
      const wait = RECONNECT_MS[Math.min(tries++, RECONNECT_MS.length - 1)];
      retry = setTimeout(() => { retry = null; open(); }, wait);
    };
  }

  open();
  if (opts.stallMs) {
    const stallMs = opts.stallMs;
    stall = setInterval(() => {
      if (ws && ws.readyState === 1 && Date.now() - lastMsg > stallMs) ws.close();
    }, 1000);
  }

  return {
    stop: () => {
      killed = true;
      if (retry) { clearTimeout(retry); retry = null; }
      if (stall) { clearInterval(stall); stall = null; }
      if (ws) { const s = ws; ws = null; try { s.close(); } catch { /* already closed */ } }
    },
  };
}
