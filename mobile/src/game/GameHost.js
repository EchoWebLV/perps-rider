// The game, always mounted under the native sheets: GameView plus the app's side of the
// bridge (BRIDGE.md).
import { useCallback, useEffect, useMemo, useRef } from "react";
import { StyleSheet } from "react-native";
import { NativeGameView } from "../../modules/game-view";
import { GAME_URL } from "../config";
import { haptic } from "../native/haptics";
import { set, store } from "../store";
import { ensureGameKey, keys, loadGameKey } from "../wallet/keys";
import { keySigner } from "../wallet/gamekey";
import { HAPTICS, makeBridge, raceEnd } from "./bridge";
import { answered, plugGame } from "./channel";

const signer = () => {
  const kp = keys.get();
  if (!kp) throw new Error("No game wallet yet. Connect first.");
  return keySigner(kp);
};

export default function GameHost({ onLoad, onBack }) {
  const view = useRef(null);
  const send = useCallback((m) => {
    view.current?.post(JSON.stringify(m)).catch(() => {});
  }, []);
  useEffect(() => plugGame(send), [send]);

  const receive = useMemo(
    () =>
      makeBridge({
        send,
        ops: {
          connect: async () => ({ address: (await ensureGameKey()).publicKey.toBase58() }),
          reconnect: async () => {
            const kp = keys.get() ?? (await loadGameKey());
            return kp ? { address: kp.publicKey.toBase58() } : null;
          },
          // the key holds the player's money: signing out of the game never deletes it
          disconnect: async () => null,
          signMessage: async (b64) => signer().signMessage(b64),
          signTransaction: async (b64) => signer().signTransaction(b64),
        },
        on: {
          ready: () => {
            set({ ready: true });
            send({ t: "prefs", sound: store.getState().prefs.sound });
            // a key made before this page load (or before a crash): the game signs in with it
            Promise.resolve(keys.get() ?? loadGameKey())
              .then((kp) => kp && send({ t: "wallet", address: kp.publicKey.toBase58() }))
              .catch(() => {});
          },
          open: (m) => (m.screen === "wallet" || m.screen === "menu") && set({ sheet: m.screen }),
          haptic: (m) => HAPTICS.includes(m.kind) && haptic(m.kind),
          race: (m) => {
            if (m.state === "start") set({ racing: true, result: null });
            if (m.state === "end") {
              const r = raceEnd(m);
              set({ racing: false, result: r ? { ...r, at: Date.now() } : null });
            }
          },
          balance: (m) =>
            Number.isFinite(Number(m.amount)) &&
            set({ chip: { amount: Number(m.amount), play: Number(m.play) || 0, currency: String(m.currency ?? "") } }),
          withdrawn: answered,
          back: (m) => onBack?.(!!m.handled),
        },
      }),
    [send, onBack],
  );

  return (
    <NativeGameView
      ref={view}
      src={GAME_URL}
      style={StyleSheet.absoluteFill}
      onMessage={(e) => receive(e.nativeEvent.data)}
      onLoad={() => onLoad?.()}
      onCrash={() => set({ ready: false, racing: false })}
    />
  );
}
