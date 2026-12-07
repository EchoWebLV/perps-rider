// After a winning round: a small "Share +$4.20" pill for a few seconds.
import { useEffect, useState } from "react";
import { Pressable, Share, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { STAKE } from "../config";
import { money, shareText } from "../native/share";
import { useApp } from "../store";
import { C, shadow } from "../theme";
import { T } from "./kit";

const SHOW_MS = 8000;

export default function ResultPill() {
  const result = useApp((s) => s.result);
  const sheet = useApp((s) => s.sheet);
  const inset = useSafeAreaInsets();
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (result?.outcome !== "win") return setShown(null);
    setShown(result);
    const t = setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [result]);
  if (!shown || sheet) return null;
  return (
    <Pressable
      onPress={() => Share.share({ message: shareText(shown, STAKE) }).catch(() => {})}
      accessibilityRole="button"
      accessibilityLabel={`Share your win, ${money(shown.pnl, STAKE)}`}
      style={[st.pill, { top: inset.top + 64 }]}
    >
      <T kind="btnP">Share {money(shown.pnl, STAKE)}</T>
    </Pressable>
  );
}

const st = StyleSheet.create({
  pill: { position: "absolute", alignSelf: "center", backgroundColor: C.pos, borderRadius: 22, paddingHorizontal: 18, minHeight: 44, justifyContent: "center", ...shadow },
});
