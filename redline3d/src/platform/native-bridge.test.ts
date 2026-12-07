// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOL_CURRENCY, usdcCurrency } from "../core/stake-currency";

type Bridge = typeof import("./native-bridge");
type Msg = Record<string, unknown> & { t: string };

// The bridge keeps module state (pending requests, listeners, the game key), so every test gets a
// fresh copy of the module and a fresh fake `PaperWheelsNative` host.
let bridge: Bridge;
let sent: Msg[];
const g = globalThis as Record<string, unknown>;

function enterShell() {
  sent = [];
  g.PaperWheelsNative = { postMessage: vi.fn((json: string) => { sent.push(JSON.parse(json)); }) };
}
const fromApp = (msg: unknown) => (g.__pwNative as { receive(json: string): void }).receive(JSON.stringify(msg));
const lastReq = () => [...sent].reverse().find((m) => m.t === "req") as Msg & { id: number; op: string; data?: string };

beforeEach(async () => {
  vi.resetModules();
  bridge = await import("./native-bridge");
  sent = [];
});

afterEach(() => {
  delete g.PaperWheelsNative;
  delete g.__pwNative;
  vi.restoreAllMocks();
});

describe("shell detection + posting", () => {
  it("is in the shell only when the app injected PaperWheelsNative.postMessage", () => {
    expect(bridge.isNativeShell()).toBe(false);
    g.PaperWheelsNative = { post: () => {} }; // the old API is not the shell
    expect(bridge.isNativeShell()).toBe(false);
    enterShell();
    expect(bridge.isNativeShell()).toBe(true);
  });

  it("postNative is a no-op on the web and sends JSON in the shell", () => {
    bridge.postNative({ t: "ready" }); // no host: must not throw
    enterShell();
    bridge.postNative({ t: "open", screen: "menu" });
    expect(sent).toEqual([{ t: "open", screen: "menu" }]);
  });

  it("installNativeBridge sets __pwNative and posts ready once", () => {
    bridge.installNativeBridge(); // web: nothing
    expect(g.__pwNative).toBeUndefined();
    enterShell();
    bridge.installNativeBridge();
    bridge.installNativeBridge();
    expect(typeof (g.__pwNative as { receive?: unknown }).receive).toBe("function");
    expect(sent.filter((m) => m.t === "ready")).toHaveLength(1);
  });
});

describe("requests", () => {
  beforeEach(() => { enterShell(); bridge.installNativeBridge(); });

  it("numbers requests and settles each from its res", async () => {
    const a = bridge.nativeRequest("reconnect");
    const idA = lastReq().id;
    const b = bridge.nativeRequest("signTransaction", "dHg=");
    const reqB = lastReq();
    expect(reqB).toMatchObject({ t: "req", op: "signTransaction", data: "dHg=" });
    expect(reqB.id).toBe(idA + 1);
    fromApp({ t: "res", id: reqB.id, ok: false, error: "user_rejected" });
    fromApp({ t: "res", id: idA, ok: true, value: { address: "Key1" } });
    fromApp({ t: "res", id: 999, ok: true, value: 1 }); // unknown id: ignored
    await expect(a).resolves.toEqual({ address: "Key1" });
    await expect(b).rejects.toThrow("user_rejected");
  });

  it("rejects outside the shell", async () => {
    delete g.PaperWheelsNative;
    await expect(bridge.nativeRequest("connect")).rejects.toThrow("native_shell_missing");
  });

  it("a page teardown rejects everything still waiting", async () => {
    const p = bridge.nativeRequest("signMessage", "aGk=");
    dispatchEvent(new Event("pagehide"));
    await expect(p).rejects.toThrow("native_page_hidden");
  });

  it("ignores junk from the app", () => {
    expect(() => (g.__pwNative as { receive(json: string): void }).receive("{not json")).not.toThrow();
    expect(() => fromApp(null)).not.toThrow();
  });
});

describe("app messages", () => {
  beforeEach(() => { enterShell(); bridge.installNativeBridge(); });

  it("delivers refresh and prefs to subscribers until they unsubscribe", () => {
    const refresh = vi.fn();
    const prefs = vi.fn();
    const off = bridge.onNative("refresh", refresh);
    bridge.onNative("prefs", prefs);
    fromApp({ t: "refresh" });
    fromApp({ t: "prefs", sound: false });
    off();
    fromApp({ t: "refresh" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(prefs).toHaveBeenCalledWith({ t: "prefs", sound: false });
  });

  it("delivers show with the screen the app's menu asked for", () => {
    const show = vi.fn();
    bridge.onNative("show", show);
    fromApp({ t: "show", screen: "worlds" });
    expect(show).toHaveBeenCalledWith({ t: "show", screen: "worlds" });
  });

  it("a wallet message updates the game key and fires only on a real change", () => {
    const port = bridge.createNativeWalletPort();
    const wallet = vi.fn();
    bridge.onNative("wallet", wallet);
    fromApp({ t: "wallet", address: null }); // nothing known yet: no change
    fromApp({ t: "wallet", address: "KeyA" });
    fromApp({ t: "wallet", address: "KeyA" }); // re-announced: no change
    expect(port.currentAddress()).toBe("KeyA");
    fromApp({ t: "wallet", address: null });
    expect(port.currentAddress()).toBeNull();
    expect(wallet.mock.calls.map(([m]) => m.address)).toEqual(["KeyA", null]);
  });

  it("back closes the top overlay through Escape and says whether it did", () => {
    const overlay = document.createElement("div");
    document.body.appendChild(overlay);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && overlay.style.display !== "none") overlay.style.display = "none"; };
    addEventListener("keydown", onKey);
    try {
      fromApp({ t: "back" });
      fromApp({ t: "back" }); // nothing left open
    } finally {
      removeEventListener("keydown", onKey);
      overlay.remove();
    }
    expect(overlay.style.display).toBe("none");
    expect(sent.filter((m) => m.t === "back")).toEqual([{ t: "back", handled: true }, { t: "back", handled: false }]);
  });

  it("back stops at the first listener that handles it: one press closes one thing", () => {
    const overlay = document.createElement("div");
    document.body.appendChild(overlay);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && overlay.style.display !== "none") overlay.style.display = "none"; };
    addEventListener("keydown", onKey);
    const gameBack = vi.fn(() => true); // e.g. the race screen going home
    bridge.onNative("back", gameBack);
    try {
      fromApp({ t: "back" }); // the overlay closes; the game's back waits
      expect(gameBack).not.toHaveBeenCalled();
      fromApp({ t: "back" }); // nothing open: the game's back takes it
    } finally {
      removeEventListener("keydown", onKey);
      overlay.remove();
    }
    expect(gameBack).toHaveBeenCalledTimes(1);
    expect(sent.filter((m) => m.t === "back")).toEqual([{ t: "back", handled: true }, { t: "back", handled: true }]);
  });

  it("back reaches a document-level Escape handler too (trade history listens there)", () => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") document.body.dataset.closed = "1"; };
    document.addEventListener("keydown", onKey);
    try { fromApp({ t: "back" }); } finally { document.removeEventListener("keydown", onKey); delete document.body.dataset.closed; }
    expect(sent.filter((m) => m.t === "back")).toEqual([{ t: "back", handled: true }]);
  });
});

describe("wallet port", () => {
  beforeEach(() => { enterShell(); bridge.installNativeBridge(); });

  it("connects, reconnects and disconnects over the bridge, caching the address", async () => {
    const port = bridge.createNativeWalletPort();
    expect(port.kind).toBe("web-standard");
    expect(port.currentAddress()).toBeNull();

    const c = port.connect();
    expect(lastReq().op).toBe("connect");
    fromApp({ t: "res", id: lastReq().id, ok: true, value: { address: "GameKey1" } });
    await expect(c).resolves.toMatchObject({ address: "GameKey1" });
    expect(port.currentAddress()).toBe("GameKey1");

    const r = port.reconnect!();
    fromApp({ t: "res", id: lastReq().id, ok: true, value: null });
    await expect(r).resolves.toBeNull();
    expect(port.currentAddress()).toBeNull();

    const r2 = port.reconnect!();
    fromApp({ t: "res", id: lastReq().id, ok: true, value: { address: "GameKey2" } });
    await expect(r2).resolves.toEqual({ address: "GameKey2" });

    const d = port.disconnect();
    expect(lastReq().op).toBe("disconnect");
    fromApp({ t: "res", id: lastReq().id, ok: true, value: null });
    await d;
    expect(port.currentAddress()).toBeNull();
  });

  it("a connect answered without an address fails", async () => {
    const port = bridge.createNativeWalletPort();
    const c = port.connect();
    fromApp({ t: "res", id: lastReq().id, ok: true, value: null });
    await expect(c).rejects.toThrow("native_connect_failed");
  });

  it("signs messages as base64 both ways and passes transactions through", async () => {
    const port = bridge.createNativeWalletPort();
    const sig = port.signMessage(new Uint8Array([104, 105])); // "hi"
    expect(lastReq()).toMatchObject({ op: "signMessage", data: "aGk=" });
    fromApp({ t: "res", id: lastReq().id, ok: true, value: "AQID" });
    expect(Array.from(await sig)).toEqual([1, 2, 3]);

    const tx = port.signTransaction("dW5zaWduZWQ=");
    expect(lastReq()).toMatchObject({ op: "signTransaction", data: "dW5zaWduZWQ=" });
    fromApp({ t: "res", id: lastReq().id, ok: true, value: "c2lnbmVk" });
    await expect(tx).resolves.toBe("c2lnbmVk");
  });
});

describe("haptics", () => {
  it("buzz uses the app's haptic in the shell and never vibrates the page there", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, vibrate });
    try {
      enterShell();
      bridge.buzz("error", [30, 40]);
      expect(sent).toEqual([{ t: "haptic", kind: "error" }]);
      expect(vibrate).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("buzz keeps the exact vibrate pattern on the web", () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { ...navigator, vibrate });
    try {
      bridge.buzz("success", [35, 60, 35]);
      bridge.buzz("light", 25);
      expect(vibrate.mock.calls).toEqual([[[35, 60, 35]], [25]]);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("balance + race events", () => {
  beforeEach(() => { enterShell(); });

  it("posts the chip balance and its at-table part in whole stake units, only when either changes", () => {
    const usdc = usdcCurrency("mainnet");
    bridge.nativeBalance(1250, 400, usdc); // 1250 cents, 400 of them at the table
    bridge.nativeBalance(1250, 400, usdc);
    bridge.nativeBalance(1250, 0, usdc); // cashed out: same total, nothing at the table
    bridge.nativeBalance(91.7, 12.5, SOL_CURRENCY); // centi-SOL, fractional like the live chip
    expect(sent).toEqual([
      { t: "balance", amount: 12.5, play: 4, currency: "USDC" },
      { t: "balance", amount: 12.5, play: 0, currency: "USDC" },
      { t: "balance", amount: 0.917, play: 0.125, currency: "SOL" },
    ]);
  });

  it("start carries asset, leverage and stake; end carries outcome and signed pnl", () => {
    const usdc = usdcCurrency("mainnet");
    bridge.nativeRaceStart({ asset: "SOL", lev: 250, stakeBase: 2_000_000 }, usdc); // $2
    bridge.nativeRaceEnd({ outcome: 0, payout: 3_500_000n }, usdc);
    bridge.nativeRaceStart({ asset: "BTC", lev: 1000, stakeBase: 50_000_000 }, SOL_CURRENCY); // 0.05 SOL
    bridge.nativeRaceEnd({ outcome: 2, payout: 0n }, SOL_CURRENCY);
    expect(sent).toEqual([
      { t: "race", state: "start", asset: "SOL", lev: 250, stake: 2 },
      { t: "race", state: "end", outcome: "bail", pnl: 1.5, asset: "SOL" },
      { t: "race", state: "start", asset: "BTC", lev: 1000, stake: 0.05 },
      { t: "race", state: "end", outcome: "liquidated", pnl: -0.05, asset: "BTC" },
    ]);
  });

  it("an end with no start this page load posts nothing (its stake is unknown)", () => {
    bridge.nativeRaceEnd({ outcome: 3, payout: 1_000_000n });
    expect(sent).toEqual([]);
  });

  it("stays silent on the web", () => {
    delete g.PaperWheelsNative;
    bridge.nativeBalance(100, 50);
    bridge.nativeRaceStart({ asset: "SOL", lev: 10, stakeBase: 1 });
    bridge.nativeRaceEnd({ outcome: 1, payout: 2n });
    expect(sent).toEqual([]);
  });

  it("names outcomes: liq → liquidated, cash-out → bail, cap/time by the pnl's sign", () => {
    expect(bridge.raceOutcome(2, 0.4)).toBe("liquidated");
    expect(bridge.raceOutcome(0, -0.2)).toBe("bail");
    expect(bridge.raceOutcome(0, 0.2)).toBe("bail");
    expect(bridge.raceOutcome(1, 3)).toBe("win");
    expect(bridge.raceOutcome(3, 0.01)).toBe("win");
    expect(bridge.raceOutcome(3, -0.3)).toBe("loss");
    expect(bridge.raceOutcome(3, 0)).toBe("loss");
  });
});

describe("withdraw", () => {
  beforeEach(() => { enterShell(); bridge.installNativeBridge(); });
  const answers = () => sent.filter((m) => m.t === "withdrawn");
  const settle = () => new Promise((r) => setTimeout(r, 0));

  function game(over: { racing?: boolean; signedIn?: boolean; balance?: bigint; delegated?: boolean; fail?: string } = {}) {
    const calls: string[] = [];
    const cash = {
      racing: () => over.racing ?? false,
      signedIn: () => over.signedIn ?? true,
      session: {
        balance: () => over.balance ?? 5_000_000n,
        delegated: () => over.delegated ?? false,
        endSession: vi.fn(async () => { calls.push("endSession"); }),
        withdraw: vi.fn(async () => { calls.push("withdraw"); if (over.fail) throw new Error(over.fail); }),
      },
      synced: vi.fn(() => { calls.push("synced"); }),
    };
    return { g: cash, calls };
  }

  it("undelegates a live session first, then withdraws and re-reads the chip", async () => {
    const { g, calls } = game({ delegated: true });
    bridge.onNativeWithdraw(() => bridge.nativeCashOut(g));
    fromApp({ t: "withdraw", id: 7 });
    await settle();
    expect(calls).toEqual(["endSession", "withdraw", "synced"]);
    expect(answers()).toEqual([{ t: "withdrawn", id: 7, ok: true }]);
  });

  it("skips the undelegate when no ER session is live", async () => {
    const { g, calls } = game({ delegated: false });
    bridge.onNativeWithdraw(() => bridge.nativeCashOut(g));
    fromApp({ t: "withdraw", id: 1 });
    await settle();
    expect(calls).toEqual(["withdraw", "synced"]);
  });

  it("refuses mid-race without touching the session", async () => {
    const { g, calls } = game({ racing: true });
    bridge.onNativeWithdraw(() => bridge.nativeCashOut(g));
    fromApp({ t: "withdraw", id: 2 });
    await settle();
    expect(calls).toEqual([]);
    expect(answers()).toEqual([{ t: "withdrawn", id: 2, ok: false, error: "Finish the race first" }]);
  });

  it("answers ok without a tx when signed out or nothing is at the table", async () => {
    const out = game({ signedIn: false });
    const empty = game({ balance: 0n });
    bridge.onNativeWithdraw(() => bridge.nativeCashOut(out.g));
    fromApp({ t: "withdraw", id: 3 });
    await settle();
    bridge.onNativeWithdraw(() => bridge.nativeCashOut(empty.g));
    fromApp({ t: "withdraw", id: 4 });
    await settle();
    expect([...out.calls, ...empty.calls]).toEqual([]);
    expect(answers()).toEqual([{ t: "withdrawn", id: 3, ok: true }, { t: "withdrawn", id: 4, ok: true }]);
  });

  it("passes a failed withdraw's message back", async () => {
    const { g, calls } = game({ fail: "insufficient funds for rent" });
    bridge.onNativeWithdraw(() => bridge.nativeCashOut(g));
    fromApp({ t: "withdraw", id: 5 });
    await settle();
    expect(calls).toEqual(["withdraw"]); // no re-read of a chip that did not move
    expect(answers()).toEqual([{ t: "withdrawn", id: 5, ok: false, error: "insufficient funds for rent" }]);
  });

  it("runs one cash-out for two asks in flight, answering both", async () => {
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => { release = r; }));
    bridge.onNativeWithdraw(run);
    fromApp({ t: "withdraw", id: 8 });
    fromApp({ t: "withdraw", id: 9 });
    release();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(answers()).toEqual([{ t: "withdrawn", id: 8, ok: true }, { t: "withdrawn", id: 9, ok: true }]);
  });

  it("says so when the game never registered a cash-out", async () => {
    fromApp({ t: "withdraw", id: 6 });
    await settle();
    expect(answers()).toEqual([{ t: "withdrawn", id: 6, ok: false, error: "withdraw_unavailable" }]);
  });
});
