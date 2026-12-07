// The paper UI kit for the native sheets: text, buttons, rows, a switch, the bottom sheet.
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C, R } from "../theme";

export const F = { reg: "Inter_400Regular", mid: "Inter_500Medium", semi: "Inter_600SemiBold", bold: "Inter_800ExtraBold" };

export function T({ style, kind = "body", ...p }) {
  return <Text {...p} style={[s[kind], style]} maxFontSizeMultiplier={1.4} />;
}

export function Button({ title, onPress, busy, disabled, kind = "primary", style, label }) {
  const off = disabled || busy;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [s.btn, s[`btn_${kind}`], off && s.off, pressed && !off && s.pressed, style]}
    >
      {busy ? <ActivityIndicator color={kind === "primary" ? C.raised : C.ink} /> : <T kind={kind === "primary" ? "btnP" : "btnS"}>{title}</T>}
    </Pressable>
  );
}

export function Row({ title, sub, right, onPress }) {
  const body = (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <T kind="rowT">{title}</T>
        {sub ? <T kind="small">{sub}</T> : null}
      </View>
      {right}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => pressed && s.pressed}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

export function Toggle({ title, sub, value, onChange }) {
  return (
    <Row
      title={title}
      sub={sub}
      right={
        <Switch
          value={value}
          onValueChange={onChange}
          accessibilityLabel={title}
          trackColor={{ false: C.border2, true: C.kraft }}
          thumbColor={C.raised}
        />
      }
    />
  );
}

/** A bottom sheet over the game. Android back and a tap above it close it. */
export function Sheet({ visible, title, onClose, children }) {
  const inset = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={s.scrim} onPress={onClose} accessibilityLabel="Close" />
      <View style={[s.sheet, { paddingBottom: 16 + inset.bottom }]}>
        <View style={s.handle} />
        <View style={s.head}>
          <T kind="h1" accessibilityRole="header">{title}</T>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
            <T kind="close">×</T>
          </Pressable>
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

export function Card({ children, style }) {
  return <View style={[s.card, style]}>{children}</View>;
}

const s = StyleSheet.create({
  body: { fontFamily: F.reg, fontSize: 15, lineHeight: 21, color: C.ink2 },
  small: { fontFamily: F.reg, fontSize: 13, lineHeight: 18, color: C.mut },
  label: { fontFamily: F.semi, fontSize: 11, letterSpacing: 1.4, color: C.mut, textTransform: "uppercase" },
  h1: { fontFamily: F.bold, fontSize: 22, color: C.ink },
  big: { fontFamily: F.bold, fontSize: 34, color: C.ink, fontVariant: ["tabular-nums"] },
  mono: { fontFamily: F.mid, fontSize: 14, color: C.ink2, fontVariant: ["tabular-nums"] },
  rowT: { fontFamily: F.semi, fontSize: 15, color: C.ink },
  close: { fontFamily: F.reg, fontSize: 28, lineHeight: 28, color: C.mut },
  btnP: { fontFamily: F.semi, fontSize: 16, color: C.raised },
  btnS: { fontFamily: F.semi, fontSize: 16, color: C.ink },
  pos: { fontFamily: F.semi, fontSize: 14, color: C.pos },
  neg: { fontFamily: F.semi, fontSize: 14, color: C.neg },
  btn: { minHeight: 50, borderRadius: R, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  btn_primary: { backgroundColor: C.ink },
  btn_secondary: { backgroundColor: C.raised, borderWidth: 1, borderColor: C.border2 },
  off: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 6 },
  scrim: { flex: 1, backgroundColor: "rgba(42,37,32,0.32)" },
  sheet: {
    maxHeight: "88%",
    backgroundColor: C.page,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    borderTopWidth: 1,
    borderColor: C.border2,
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: C.border2, marginBottom: 8 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  card: { backgroundColor: C.raised, borderRadius: R, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
});
