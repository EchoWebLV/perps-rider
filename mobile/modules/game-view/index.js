// The 3D game (the web build of redline3d, copied into this module's Android assets by
// scripts/build-game.sh) in a native WebView, served from the APK at
// https://appassets.androidplatform.net.
// Messages: the page calls window.PaperWheelsNative.post(json) → onMessage({ nativeEvent:
// { data } }); ref.post(json) → the page's window.__pwNative.receive(json).
import { requireNativeView } from "expo";

export const NativeGameView = requireNativeView("GameView");
