// The wallet: the phone wallet (connect), the game wallet on this phone (balance, top-up from
// the phone wallet, paid in USDC or swapped from SKR, cash-out back to it).
import { useEffect, useState } from "react";
import { StyleSheet, TextInput, View, Pressable } from "react-native";
import * as Clipboard from "expo-clipboard";
import { SKR_DECIMALS, SKR_MINT, STAKE } from "../config";
import { askGame, toGame } from "../game/channel";
import { haptic } from "../native/haptics";
import { set, useApp } from "../store";
import { C, R } from "../theme";
import { cashOut, skrQuote, topUp, topUpWithSkr } from "../wallet/flows";
import { ensureGameKey, conn, keys } from "../wallet/keys";
import { isCancel, usePhoneWallet } from "../wallet/phone";
import { fromBase, toBase } from "../wallet/transfers";
import { Button, Card, Row, Sheet, T, F } from "./kit";
import { short, solText, stakeText } from "./format";

const PRESETS = STAKE === "USDC" ? ["5", "10", "25"] : ["0.05", "0.1", "0.25"];
const DECIMALS = STAKE === "USDC" ? 6 : 9;
const unit = (v) => (STAKE === "USDC" ? `$${v}` : `${v} SOL`);
// SKR pays for USDC stakes on mainnet (SKR_MINT is null elsewhere)
const SKR_ON = STAKE === "USDC" && !!SKR_MINT;
const skrText = (v) => `${Number(fromBase(v, SKR_DECIMALS, 2)).toLocaleString("en-US")} SKR`;

export default function WalletSheet() {
  const open = useApp((s) => s.sheet === "wallet");
  const close = () => set({ sheet: null });
  return (
    <Sheet visible={open} title="Wallet" onClose={close}>
      {open ? <Body /> : null}
    </Sheet>
  );
}

function Body() {
  const phone = usePhoneWallet();
  const { phone: phoneAddr, game, gameSol, gameUsdc, chip, phoneSkr } = useApp((s) => s);
  const [amount, setAmount] = useState(PRESETS[1]);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const [pay, setPay] = useState("USDC");
  const [quote, setQuote] = useState(null);
  const gameStake = STAKE === "USDC" ? gameUsdc : gameSol;
  const base = toBase(amount, DECIMALS);
  const hasSkr = SKR_ON && phoneSkr != null && phoneSkr > 0n;
  const withSkr = hasSkr && pay === "SKR";
  const shortSkr = withSkr && quote?.skrIn != null && quote.skrIn > phoneSkr;

  // the SKR price for this amount, asked once the amount stops changing
  useEffect(() => {
    setQuote(null);
    if (!withSkr || !base) return;
    let live = true;
    const t = setTimeout(() => {
      skrQuote(base).then(
        (q) => live && setQuote({ skrIn: q.skrIn }),
        (e) => live && setQuote({ bad: e?.message || "No SKR price right now." }),
      );
    }, 500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [withSkr, base]);

  async function run(what, fn) {
    setBusy(what);
    setNote(null);
    try {
      await fn();
      haptic("success");
      toGame({ t: "refresh" });
      return true;
    } catch (e) {
      if (!isCancel(e)) {
        haptic("error");
        setNote({ bad: true, text: e?.message || "That didn't go through." });
      }
      return false;
    } finally {
      setBusy(null);
    }
  }

  const connect = () =>
    run("connect", async () => {
      await phone.connect();
      const kp = await ensureGameKey();
      toGame({ t: "wallet", address: kp.publicKey.toBase58() });
    });

  const add = () =>
    run("add", async () => {
      const kp = await ensureGameKey();
      if (withSkr) {
        const order = await topUpWithSkr(phone, kp.publicKey.toBase58(), base);
        setNote({ text: `Added ${unit(amount)}, paid with ${skrText(order.skrIn)}. It's in your game wallet.` });
        return;
      }
      await topUp(phone, kp.publicKey.toBase58(), base);
      setNote({ text: `Added ${unit(amount)}. It's in your game wallet.` });
    });

  // the table's money first (the game's own cash-out, back to the game wallet), then all of it
  const out = () =>
    run("out", async () => {
      if (chip?.play > 0) await askGame({ t: "withdraw" }, "withdrawn");
      await cashOut(conn, keys.get(), phoneAddr);
      setNote({ text: "Sent to your wallet." });
    });

  return (
    <>
      <Card>
        <T kind="label">Game wallet · on this phone</T>
        <T kind="big" accessibilityLabel={`Game wallet ${stakeText(gameStake, STAKE)}`}>{stakeText(gameStake, STAKE)}</T>
        {STAKE === "USDC" ? <T kind="small">{solText(gameSol)} for network fees</T> : null}
        {chip?.play > 0 ? <T kind="small">At the table: {chip.currency === "USDC" ? `$${chip.play.toFixed(2)}` : `${chip.play} ${chip.currency}`}</T> : null}
        {game ? (
          <Pressable
            onPress={() => Clipboard.setStringAsync(game).then(() => setNote({ text: "Address copied." }))}
            accessibilityRole="button"
            accessibilityLabel="Copy the game wallet's address"
          >
            <T kind="mono">{short(game)}  ·  copy</T>
          </Pressable>
        ) : null}
      </Card>

      {!phoneAddr ? (
        <>
          <T>Connect your Solana wallet to add money. Races then sign on this phone, with no popups mid-race.</T>
          <Button title="Connect wallet" onPress={connect} busy={busy === "connect"} />
        </>
      ) : (
        <>
          <T kind="label">Add from your wallet</T>
          {hasSkr ? (
            <View style={st.chips} accessibilityRole="radiogroup" accessibilityLabel="Pay with">
              {["USDC", "SKR"].map((p) => (
                <Pressable
                  key={p}
                  onPress={() => setPay(p)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: pay === p }}
                  accessibilityLabel={`Pay with ${p}`}
                  style={[st.chip, st.payChip, pay === p && st.chipOn]}
                >
                  <T kind={pay === p ? "btnP" : "btnS"}>Pay with {p}</T>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={st.chips}>
            {PRESETS.map((p) => (
              <Pressable
                key={p}
                onPress={() => setAmount(p)}
                accessibilityRole="button"
                accessibilityState={{ selected: amount === p }}
                style={[st.chip, amount === p && st.chipOn]}
              >
                <T kind={amount === p ? "btnP" : "btnS"}>{unit(p)}</T>
              </Pressable>
            ))}
            <TextInput
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              style={st.input}
              accessibilityLabel={`Amount in ${STAKE}`}
              placeholder="Other"
              placeholderTextColor={C.faint}
            />
          </View>
          {withSkr ? (
            <T kind={quote?.bad || shortSkr ? "neg" : "small"} accessibilityLiveRegion="polite">
              {!base
                ? `You have ${skrText(phoneSkr)}.`
                : quote?.bad
                  ? quote.bad
                  : shortSkr
                    ? `That's ≈ ${skrText(quote.skrIn)}; you have ${skrText(phoneSkr)}.`
                    : quote
                      ? `≈ ${skrText(quote.skrIn)} of your ${skrText(phoneSkr)}, swapped on Jupiter.`
                      : "Getting the SKR price…"}
            </T>
          ) : null}
          <Button
            title={base ? `Add ${unit(amount)}${withSkr ? " with SKR" : ""}` : "Enter an amount"}
            onPress={add}
            busy={busy === "add"}
            disabled={!base || !!busy || shortSkr}
          />
          <Button
            kind="secondary"
            title="Cash out to my wallet"
            onPress={out}
            busy={busy === "out"}
            disabled={!!busy || !keys.get()}
          />
          <Row
            title="Phone wallet"
            sub={short(phoneAddr)}
            right={<Button kind="secondary" title="Disconnect" onPress={() => phone.disconnect()} style={{ minHeight: 40 }} />}
          />
        </>
      )}

      {note ? <T kind={note.bad ? "neg" : "pos"} accessibilityLiveRegion="polite">{note.text}</T> : null}
      <T kind="small">
        The game wallet is a key kept on this phone; it signs your races. Cash out sends everything, the table's money too,
        back to your wallet. Cash out before you delete the app.
      </T>
    </>
  );
}

const st = StyleSheet.create({
  chips: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: R, borderWidth: 1, borderColor: C.border2, backgroundColor: C.raised, justifyContent: "center" },
  chipOn: { backgroundColor: C.ink, borderColor: C.ink },
  payChip: { flex: 1, alignItems: "center" },
  input: {
    flex: 1,
    minWidth: 90,
    minHeight: 44,
    borderRadius: R,
    borderWidth: 1,
    borderColor: C.border2,
    backgroundColor: C.raised,
    paddingHorizontal: 12,
    fontFamily: F.mid,
    fontSize: 16,
    color: C.ink,
  },
});
