// Generates a VAPID key pair for Web Push.
// Usage: node scripts/generate-vapid.mjs
import { webcrypto as crypto } from "node:crypto";

const toB64url = (bytes) => Buffer.from(bytes).toString("base64url");

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));

console.log("Public key  (put in wrangler.toml as VAPID_PUBLIC_KEY):");
console.log(toB64url(publicRaw));
console.log("");
console.log("Private key (keep secret: `npx wrangler secret put VAPID_PRIVATE_KEY`, and in .dev.vars for local testing):");
console.log(jwk.d);
