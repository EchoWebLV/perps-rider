// The game's haptic kinds (BRIDGE.md) on the phone's motor, when Haptics is on.
import * as Haptics from "expo-haptics";
import { store } from "../store";

const RUN = {
  tap: () => Haptics.selectionAsync(),
  light: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  medium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  heavy: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
};

export function haptic(kind) {
  if (!store.getState().prefs.haptics) return;
  RUN[kind]?.().catch(() => {});
}
