// The app: the game always underneath, the native sheets over it, and the phone-side
// services (balances, back button, screen awake during races, the reminder).
import { useCallback, useEffect, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { PublicKey } from "@solana/web3.js";
import { useFonts } from "expo-font";
// one weight per import: the package index pulls all 18 font files into the APK
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_800ExtraBold } from "@expo-google-fonts/inter/800ExtraBold";
import { SKR_MINT, USDC_MINT } from "./config";
import GameHost from "./game/GameHost";
import { toGame } from "./game/channel";
import { loadPrefs } from "./prefs";
import { set, store, useApp } from "./store";
import { C } from "./theme";
import MenuSheet from "./ui/MenuSheet";
import ResultPill from "./ui/ResultPill";
import WalletSheet from "./ui/WalletSheet";
import WelcomeSheet from "./ui/WelcomeSheet";
import { followBalances, followToken } from "./wallet/balances";
import { conn, loadGameKey, mainnetConn } from "./wallet/keys";
import { findSgt } from "./wallet/sgt";
import { PhoneWalletProvider } from "./wallet/phone";

SplashScreen.preventAutoHideAsync().catch(() => {});
const MINT = new PublicKey(USDC_MINT);
const KEEP_AWAKE = "race";

export default function App() {
  const [fonts] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_800ExtraBold });
  const [booted, setBooted] = useState(false);
  const [pageUp, setPageUp] = useState(false);

  // saved settings and the game key, before the first sheet decides anything
  useEffect(() => {
    Promise.all([loadPrefs(), loadGameKey()]).finally(() => setBooted(true));
  }, []);

  // the game's own splash is paper too, so ours goes as soon as the page is up (or after 4 s)
  useEffect(() => {
    if (!fonts || !booted) return;
    if (!store.getState().prefs.welcomed) set({ sheet: "welcome" });
    const t = setTimeout(() => setPageUp(true), 4000);
    return () => clearTimeout(t);
  }, [fonts, booted]);
  useEffect(() => {
    if (pageUp && fonts) SplashScreen.hideAsync().catch(() => {});
  }, [pageUp, fonts]);

  useBalances();
  useSeeker();
  useRaceAwake();
  const onBack = useBackButton();

  return (
    <SafeAreaProvider>
      <PhoneWalletProvider>
        <View style={st.root}>
          <GameHost onLoad={() => setPageUp(true)} onBack={onBack} />
          {fonts && booted ? (
            <>
              <ResultPill />
              <WelcomeSheet />
              <WalletSheet />
              <MenuSheet />
            </>
          ) : null}
        </View>
        <Bar />
      </PhoneWalletProvider>
    </SafeAreaProvider>
  );
}

/** The status bar hides during a race. */
function Bar() {
  const racing = useApp((s) => s.racing);
  return <StatusBar style="dark" hidden={racing} />;
}

/** The game key's and the phone wallet's balances, pushed by the RPC while each exists. */
function useBalances() {
  const game = useApp((s) => s.game);
  const phone = useApp((s) => s.phone);
  useEffect(() => {
    if (!game) return;
    return followBalances(conn, new PublicKey(game), MINT, ({ sol, usdc }) =>
      set({ ...(sol !== undefined && { gameSol: sol }), ...(usdc !== undefined && { gameUsdc: usdc }) }),
    );
  }, [game]);
  useEffect(() => {
    if (!phone) return set({ phoneSol: null, phoneUsdc: null });
    return followBalances(conn, new PublicKey(phone), MINT, ({ sol, usdc }) =>
      set({ ...(sol !== undefined && { phoneSol: sol }), ...(usdc !== undefined && { phoneUsdc: usdc }) }),
    );
  }, [phone]);
  // the phone wallet's SKR, for "pay with SKR" (mainnet only)
  useEffect(() => {
    set({ phoneSkr: null });
    if (!phone || !SKR_MINT) return;
    return followToken(conn, new PublicKey(phone), new PublicKey(SKR_MINT), (phoneSkr) => set({ phoneSkr }));
  }, [phone]);
}

/** The phone wallet's Seeker Genesis Token, looked up when it connects and told to the game
 *  (again whenever the game boots). Read on the phone, so it only unlocks looks (sgt.js). */
function useSeeker() {
  const phone = useApp((s) => s.phone);
  const ready = useApp((s) => s.ready);
  const sgt = useApp((s) => s.sgt);
  useEffect(() => {
    set({ sgt: null });
    if (!phone) return;
    let live = true;
    findSgt(mainnetConn, phone).then(
      (hit) => live && set({ sgt: hit }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [phone]);
  useEffect(() => {
    if (ready) toGame({ t: "seeker", mint: sgt?.mint ?? null, member: sgt?.member ?? null });
  }, [ready, sgt]);
}

/** The screen stays on while a round runs. */
function useRaceAwake() {
  const racing = useApp((s) => s.racing);
  useEffect(() => {
    if (!racing) return;
    activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE).catch(() => {});
    };
  }, [racing]);
}

/** Android back: a sheet closes itself (Modal's onRequestClose); otherwise the game gets it
 *  first, and when it had nothing to close the app goes to the background. */
function useBackButton() {
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!store.getState().ready) return false;
      toGame({ t: "back" });
      return true;
    });
    return () => sub.remove();
  }, []);
  return useCallback((handled) => {
    if (!handled) BackHandler.exitApp();
  }, []);
}

const st = StyleSheet.create({ root: { flex: 1, backgroundColor: C.page } });
