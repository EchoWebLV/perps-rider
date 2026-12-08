// crypto.subtle for Hermes, which has crypto.getRandomValues (react-native-get-random-values)
// and nothing else of WebCrypto. web3.js 3 and Kit need it: addresses (ATAs, PDAs) hash with
// crypto.subtle.digest("SHA-256"), and keypairs sign through crypto.subtle's Ed25519.
// SHA-256 and SHA-512 come from @noble/hashes; Ed25519 from Solana's own polyfill
// (@noble/ed25519 underneath, which hashes with crypto.subtle.digest("SHA-512")).
// Whatever the runtime already has natively is kept. No React Native imports, so Node tests
// can run it against a crypto without `subtle`.
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { install as installEd25519 } from "@solana/webcrypto-ed25519-polyfill";

const DIGESTS = { "SHA-256": sha256, "SHA-512": sha512 };

const bytesOf = (data) =>
  data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/** SubtleCrypto.digest for SHA-256 and SHA-512: an ArrayBuffer of exactly the digest. */
export async function digest(algorithm, data) {
  const name = String(typeof algorithm === "string" ? algorithm : algorithm?.name).toUpperCase();
  const hash = DIGESTS[name];
  if (!hash) throw new Error(`crypto.subtle.digest: ${name} is not available here`);
  return Uint8Array.from(hash(bytesOf(data))).buffer;
}

/** Puts digest (when missing) and Ed25519 on globalThis.crypto.subtle. Call once, first. */
export function installWebCrypto() {
  const g = /** @type {any} */ (globalThis);
  const c = (g.crypto ||= {});
  const subtle = (c.subtle ||= {});
  if (typeof subtle.digest !== "function") subtle.digest = digest;
  installEd25519();
}
