// First launch: what this is, and the wallet. "Look around first" leaves it for later.
import { useState } from "react";
import { Image, StyleSheet } from "react-native";
import { setPref } from "../prefs";
import { set, useApp } from "../store";
import { toGame } from "../game/channel";
import { haptic } from "../native/haptics";
import { ensureGameKey } from "../wallet/keys";
import { isCancel, usePhoneWallet } from "../wallet/phone";
import { Button, Sheet, T } from "./kit";

export default function WelcomeSheet() {
  const open = useApp((s) => s.sheet === "welcome");
  const phone = usePhoneWallet();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const done = (next = null) => {
    setPref({ welcomed: true });
    set({ sheet: next });
  };
  const connect = async () => {
    setBusy(true);
    setErr(null);
    try {
      await phone.connect();
      const kp = await ensureGameKey();
      toGame({ t: "wallet", address: kp.publicKey.toBase58() });
      haptic("success");
      done("wallet");
    } catch (e) {
      if (!isCancel(e)) setErr(e?.message || "Couldn't connect.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={open} title="Race the chart" onClose={() => done()}>
      <Image source={require("../../assets/logo.png")} style={st.logo} resizeMode="contain" accessibilityIgnoresInvertColors />
      <T>Paper cars on live prices. Go long or short, steer through the swings, cash out when you're ahead.</T>
      <T>Connect your wallet once. The app keeps a game wallet on this phone, so races never stop for a signature.</T>
      <Button title="Connect wallet" onPress={connect} busy={busy} />
      <Button kind="secondary" title="Look around first" onPress={() => done()} />
      {err ? <T kind="neg">{err}</T> : null}
    </Sheet>
  );
}

const st = StyleSheet.create({ logo: { width: "100%", height: 120 } });
