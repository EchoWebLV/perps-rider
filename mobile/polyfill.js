// crypto.getRandomValues (keys are made with it), then the DOM events and AbortSignal parts Kit's
// subscriptions need (src/wallet/events.js), then crypto.subtle's SHA-256/512 and Ed25519 for
// web3.js 3 and Kit (src/wallet/webcrypto.js), then one Buffer for everything. None of these
// modules loads Kit, which reads globalThis.EventTarget when it loads.
import "react-native-get-random-values";
import { Buffer } from "buffer";
import { installEvents } from "./src/wallet/events";
import { installWebCrypto } from "./src/wallet/webcrypto";

installEvents();
installWebCrypto();
global.Buffer = Buffer;
