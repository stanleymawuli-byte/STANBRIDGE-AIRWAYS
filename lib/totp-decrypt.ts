import "server-only";

import { symmetricDecrypt } from "better-auth/crypto";
import { getAuth } from "@/lib/auth";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_PATTERN = /^[A-Z2-7]+$/;

/**
 * Encodes UTF-8 bytes as unpadded RFC 4648 Base32, matching Better Auth's
 * `createOTP` QR code secret encoding.
 */
export function encodeBase32(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  let result = "";
  let buffer = 0;
  let bits = 0;

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32_ALPHABET[(buffer >> bits) & 31];
    }
  }

  if (bits > 0) {
    result += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  }

  return result;
}

/**
 * Decrypts Better Auth's stored `TwoFactor.secret` and returns the unpadded
 * Base32 secret expected by Google/Microsoft Authenticator and `otpauth://` URIs.
 */
export async function decryptTotpSecret(encryptedData: string): Promise<string> {
  if (!encryptedData) {
    throw new Error("Two-factor secret is empty.");
  }

  const context = await getAuth().$context;
  const secretKey = context.secretConfig ?? process.env.BETTER_AUTH_SECRET?.trim();
  if (!secretKey) {
    throw new Error("BETTER_AUTH_SECRET is not configured.");
  }

  const decrypted = await symmetricDecrypt({
    key: secretKey,
    data: encryptedData,
  });

  if (decrypted.startsWith("base32:")) {
    const normalized = decrypted.slice(7).trim().replace(/=+$/, "").toUpperCase();
    if (!BASE32_PATTERN.test(normalized)) {
      throw new Error("Stored Base32 two-factor secret is malformed.");
    }
    return normalized;
  }

  return encodeBase32(decrypted);
}

/**
 * Builds an RFC-compliant `otpauth://totp/` URI matching Better Auth's 6-digit / 30s defaults.
 */
export function buildTotpUri(email: string, base32Secret: string, issuer = "StanBridge Airways"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
  const params = new URLSearchParams({
    secret: base32Secret,
    issuer,
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
