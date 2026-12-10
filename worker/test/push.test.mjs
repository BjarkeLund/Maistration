// Checks the push encryption by decrypting it the way a phone would (RFC 8291),
// and checks the VAPID signature with the public key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { b64urlToBytes, bytesToB64url, concat, encryptPayload, hkdf, vapidAuthorization } from "../src/push.js";

const enc = new TextEncoder();

async function makeSubscription() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    privateKey: pair.privateKey,
    pub,
    auth,
    subscription: {
      endpoint: "https://web.push.apple.com/abc123",
      keys: { p256dh: bytesToB64url(pub), auth: bytesToB64url(auth) },
    },
  };
}

async function decrypt(body, { privateKey, pub, auth }) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idLen = body[20];
  const asPublic = body.slice(21, 21 + idLen);
  const ciphertext = body.slice(21 + idLen);
  assert.equal(rs, 4096);
  assert.equal(idLen, 65);

  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, privateKey, 256));
  const ikm = await hkdf(auth, ecdh, concat(enc.encode("WebPush: info\0"), pub, asPublic), 256);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 128);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 96);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ciphertext));
  assert.equal(plain.at(-1), 2, "last-record delimiter");
  return new TextDecoder().decode(plain.slice(0, -1));
}

test("payload decrypts to the original message", async () => {
  const sub = await makeSubscription();
  const message = JSON.stringify({ title: "Time for your pill 💊", body: "æøå" });
  const body = await encryptPayload(sub.subscription, message);
  assert.equal(await decrypt(body, sub), message);
});

test("VAPID header is a valid ES256 JWT for the push service", async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicKey = bytesToB64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const header = await vapidAuthorization("https://web.push.apple.com/abc123", {
    subject: "mailto:test@example.com",
    publicKey,
    privateKey: jwk.d,
  });

  const m = header.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m, header);
  assert.equal(m[4], publicKey);
  const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(m[2])));
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.equal(claims.sub, "mailto:test@example.com");
  assert.ok(claims.exp > Date.now() / 1000);

  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    pair.publicKey,
    b64urlToBytes(m[3]),
    enc.encode(`${m[1]}.${m[2]}`),
  );
  assert.ok(ok, "signature verifies");
});
