// Settings kept across launches, in expo-secure-store (the only key-value store the app has;
// none of it is secret). A failed read keeps the defaults; a failed write keeps this run's.
import * as SecureStore from "expo-secure-store";
import { store } from "./store";

const NAME = "paperwheels.prefs";

export async function loadPrefs() {
  try {
    const s = await SecureStore.getItemAsync(NAME);
    if (s) store.setState({ prefs: { ...store.getState().prefs, ...JSON.parse(s) } });
  } catch {}
  return store.getState().prefs;
}

export function setPref(patch) {
  const prefs = { ...store.getState().prefs, ...patch };
  store.setState({ prefs });
  SecureStore.setItemAsync(NAME, JSON.stringify(prefs)).catch(() => {});
  return prefs;
}
