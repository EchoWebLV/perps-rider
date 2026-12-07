// The menu: how to play, the game's own screens, sound, haptics, the daily reminder, sharing, the wallet.
import { Share } from "react-native";
import Constants from "expo-constants";
import { CLUSTER } from "../config";
import { toGame } from "../game/channel";
import { setPref } from "../prefs";
import { remindDaily, stopReminder } from "../native/reminder";
import { set, useApp } from "../store";
import { Card, Row, Sheet, T, Toggle } from "./kit";

export default function MenuSheet() {
  const open = useApp((s) => s.sheet === "menu");
  const prefs = useApp((s) => s.prefs);
  const sgt = useApp((s) => s.sgt);
  const close = () => set({ sheet: null });

  const sound = (v) => {
    setPref({ sound: v });
    toGame({ t: "prefs", sound: v });
  };
  // the game's own screens: close this sheet, the game opens the screen over the race
  const show = (screen) => {
    close();
    toGame({ t: "show", screen });
  };
  const reminder = async (v) => {
    if (!v) {
      setPref({ reminder: false });
      return stopReminder();
    }
    setPref({ reminder: await remindDaily().catch(() => false) });
  };

  return (
    <Sheet visible={open} title="PaperWheels" onClose={close}>
      <Card>
        <T kind="label">How to play</T>
        <T>Pick a coin and go long or short. Your car drives the live price: up is the road, down is the ditch.</T>
        <T>Steer to change sides mid-race, pull the lever for more leverage, bail out any time. Too far the wrong way and you're liquidated.</T>
      </Card>
      {sgt ? (
        <Card>
          <T kind="label">Seeker Genesis{sgt.member != null ? ` #${sgt.member}` : ""}</T>
          <T>This wallet holds a Seeker Genesis Token.</T>
        </Card>
      ) : null}
      <Row title="World" sub="Level skin" onPress={() => show("worlds")} />
      <Row title="History" sub="Your past races" onPress={() => show("history")} />
      <Row title="Driver name" onPress={() => show("driver-name")} />
      <Row title="Redeem access code" onPress={() => show("access-code")} />
      <Toggle title="Sound" value={prefs.sound} onChange={sound} />
      <Toggle title="Haptics" sub="Feel the road" value={prefs.haptics} onChange={(v) => setPref({ haptics: v })} />
      <Toggle title="Daily reminder" sub="One nudge at 7 pm" value={prefs.reminder} onChange={reminder} />
      <Row title="Wallet" sub="Add money, cash out" onPress={() => set({ sheet: "wallet" })} />
      <Row
        title="Tell a friend"
        onPress={() => Share.share({ message: "PaperWheels: race paper cars on live crypto charts. Long, short, steer." }).catch(() => {})}
      />
      <T kind="small">
        v{Constants.expoConfig?.version ?? "?"} · Solana {CLUSTER}
      </T>
    </Sheet>
  );
}
