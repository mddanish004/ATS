import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  decryptSecret,
  encryptSecret,
  hashToken,
  payloadHash,
  randomToken,
  signLocalStorage,
  signOAuthState,
  verifyLocalStorageSignature,
  verifyOAuthState,
} from "@/lib/crypto";

describe("crypto helpers", () => {
  it("hashes payloads deterministically independent of key order", () => {
    const a = payloadHash({ body: "hello", to: "candidate@example.test", nested: { b: 2, a: 1 } });
    const b = payloadHash({ nested: { a: 1, b: 2 }, to: "candidate@example.test", body: "hello" });
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
    expect(payloadHash({ to: "someone-else@example.test", body: "hello" })).not.toBe(a);
    expect(canonicalJson({ b: 1, a: undefined, c: [2, 1] })).toBe('{"b":1,"c":[2,1]}');
  });

  it("encrypts and decrypts secrets with AES-256-GCM", () => {
    const secret = "refresh-token-value-123";
    const first = encryptSecret(secret);
    const second = encryptSecret(secret);
    expect(first).not.toBe(second);
    expect(first).not.toContain(secret);
    expect(decryptSecret(first)).toBe(secret);
    expect(decryptSecret(second)).toBe(secret);
    expect(() => decryptSecret("v1.bad.bad.bad")).toThrow();
  });

  it("signs and verifies short-lived local storage URLs", () => {
    const exp = Date.now() + 60_000;
    const token = signLocalStorage("PUT", "incoming/doc.pdf", exp);
    expect(verifyLocalStorageSignature("PUT", "incoming/doc.pdf", token)).toBe(true);
    expect(verifyLocalStorageSignature("GET", "incoming/doc.pdf", token)).toBe(false);
    expect(verifyLocalStorageSignature("PUT", "incoming/other.pdf", token)).toBe(false);
    expect(verifyLocalStorageSignature("PUT", "incoming/doc.pdf", signLocalStorage("PUT", "incoming/doc.pdf", Date.now() - 1000))).toBe(false);
  });

  it("handles OAuth state signature, tamper detection and expiry", () => {
    const payload = { orgId: "org", userId: "user", provider: "gmail", nonce: "nonce-1", exp: Date.now() + 60_000 };
    const token = signOAuthState(payload);
    expect(verifyOAuthState(token)).toEqual(payload);
    expect(verifyOAuthState(`${token}x`)).toBeNull();
    expect(verifyOAuthState(signOAuthState({ ...payload, exp: Date.now() - 1 }))).toBeNull();
  });

  it("generates random tokens and hashes them one-way", () => {
    const token = randomToken(32);
    expect(token.length).toBeGreaterThan(20);
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).not.toBe(token);
    expect(hashToken(token)).toBe(hashToken(token));
  });
});
