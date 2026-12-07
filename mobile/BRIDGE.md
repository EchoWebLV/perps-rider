# Game ↔ app bridge (v1)

The 3D game (redline3d's web build) runs in `GameView` (modules/game-view), served from the
APK at `https://appassets.androidplatform.net/` (not `https://localhost`: Solana's public RPC
refuses that origin). Everything else (wallet, menus, settings, sharing, haptics) is native.
The two talk in JSON strings, one object per message, with a `t` (type) field.

- **Game → app:** `window.PaperWheelsNative.postMessage(JSON.stringify(msg))`. The app
  receives it as GameView's `onMessage`. Android (WebViewCompat.addWebMessageListener) puts
  `PaperWheelsNative` only into frames from `https://appassets.androidplatform.net`, and the
  app drops anything but the main frame's: the game key signs on the page's word, so nothing
  else may ask.
- **App → game:** `gameRef.post(JSON.stringify(msg))` calls the page's
  `window.__pwNative.receive(json)`. The game sets `window.__pwNative` at boot.
- `window.PaperWheelsNative` exists only inside the app. Links to other sites open in the
  phone's browser; the WebView never leaves the game. The game is "in the native shell"
  exactly when it is there (redline3d/src/platform/native-bridge.ts → `isNativeShell()`).

## Game → app

| msg | when |
|---|---|
| `{t:"ready"}` | the game booted and set `window.__pwNative` |
| `{t:"req", id, op, data?}` | a request; the app answers with `{t:"res", id, …}` (below) |
| `{t:"open", screen:"menu"\|"wallet"}` | the ☰ button / the balance chip was tapped |
| `{t:"haptic", kind}` | kind: `tap` `light` `medium` `heavy` `success` `warning` `error` |
| `{t:"race", state:"start", asset?, lev?, stake?}` | GO: a round opened |
| `{t:"race", state:"end", outcome, pnl, asset?}` | the round settled; outcome: `win` `loss` `liquidated` `bail`; pnl in stake units (USDC dollars or SOL), signed |
| `{t:"balance", amount, play, currency}` | the game balance shown on the chip changed; `play` is the part at the table (withdrawable with `withdraw`); both in stake units (USDC dollars or SOL); currency `USDC`\|`SOL` |
| `{t:"back", handled}` | answer to the app's `back`: whether the game used it (closed an overlay, went home from a screen, or kept a race going); `false` on home, and the app goes to the background |
| `{t:"withdrawn", id, ok:true}` / `{t:"withdrawn", id, ok:false, error}` | answer to the app's `withdraw`; `ok:true` with nothing sent when nothing was at the table; error `Finish the race first` while a round is live |

### Requests (`op`)

| op | data | value |
|---|---|---|
| `connect` | – | `{address}`: the game key's address (base58). The app shows its own connect sheet first if no phone wallet is connected. |
| `reconnect` | – | `{address}` or `null` (silent; never opens anything) |
| `disconnect` | – | `null` |
| `signMessage` | message, base64 | signature, base64 |
| `signTransaction` | serialized tx (legacy or v0), base64 | the signed tx, base64 |

The game key is a keypair the app keeps in expo-secure-store. It is the player on chain (the
raider program's `owner`), so race moves never open the phone wallet. The phone wallet (MWA,
Seed Vault on a Seeker) tops the game key up and gets the winnings back.

## App → game

| msg | meaning |
|---|---|
| `{t:"res", id, ok:true, value}` / `{t:"res", id, ok:false, error}` | answer to a `req` |
| `{t:"wallet", address}` | the game key changed (or `null`: signed out); the game re-reads its session |
| `{t:"refresh"}` | balances changed outside the game (top-up, cash-out): re-read them |
| `{t:"prefs", sound}` | sound turned on/off in the native menu |
| `{t:"show", screen}` | the native menu asks for one of the game's own screens: `worlds` \| `history` \| `driver-name` \| `access-code` (ignored mid-race) |
| `{t:"seeker", mint, member}` | the phone wallet holds a Seeker Genesis Token (`mint` base58, `member` its number), or `mint:null`. Checked on the phone, so looks only, never money |
| `{t:"back"}` | Android back was pressed with no native sheet open; the game answers `{t:"back", handled}` |
| `{t:"withdraw", id}` | cash out: the game ends its ER session if one is live and withdraws the play balance to the game key, then answers `{t:"withdrawn", id, …}` |
