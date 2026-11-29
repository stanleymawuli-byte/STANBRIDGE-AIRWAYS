const COMMON_DICTIONARY_PASSWORDS = new Set([
  "password",
  "password1",
  "password12",
  "password123",
  "password1234",
  "passw0rd",
  "p@ssword",
  "p@ssw0rd",
  "qwerty",
  "qwerty123",
  "qwerty1234",
  "qwertyuiop",
  "123456",
  "12345678",
  "123456789",
  "1234567890",
  "123456789012",
  "admin",
  "admin123",
  "admin1234",
  "administrator",
  "welcome",
  "welcome123",
  "letmein",
  "letmein123",
  "iloveyou",
  "sunshine",
  "princess",
  "football",
  "baseball",
  "monkey",
  "dragon",
  "master",
  "shadow",
  "superman",
  "trustno1",
  "abc123",
  "abcdefg",
  "asdfghjkl",
  "zxcvbnm",
  "changeme",
  "stanbridge",
  "airways",
  "stanbridgeairways",
  "airline",
  "flight",
  "london",
  "accra",
  "dubai",
  "lagos",
  "ghana",
  "passenger",
  "customer",
  "superuser",
  "superadmin",
  "testuser",
  "demo1234",
  "secret",
  "security",
]);

const SEQUENTIAL_PATTERNS = [
  "0123456789",
  "9876543210",
  "abcdefghijklmnopqrstuvwxyz",
  "zyxwvutsrqponmlkjihgfedcba",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
];

function normalizeLeet(input: string): string {
  return input
    .toLowerCase()
    .replaceAll("@", "a")
    .replaceAll("4", "a")
    .replaceAll("3", "e")
    .replaceAll("1", "i")
    .replaceAll("!", "i")
    .replaceAll("0", "o")
    .replaceAll("5", "s")
    .replaceAll("$", "s")
    .replaceAll("7", "t");
}

function hasSequentialRun(value: string, minLength = 5): boolean {
  const lower = value.toLowerCase();
  for (const pattern of SEQUENTIAL_PATTERNS) {
    for (let i = 0; i <= pattern.length - minLength; i += 1) {
      if (lower.includes(pattern.slice(i, i + minLength))) {
        return true;
      }
    }
  }
  return false;
}

export type PasswordCheckResult =
  | { valid: true }
  | { valid: false; reason: string };

/**
 * Validates a password against length, character complexity, dictionary/leaked
 * wordlists (including leetspeak variants), keyboard walks, and user email reuse.
 */
export function validatePasswordAgainstDictionary(
  password: string,
  email?: string,
): PasswordCheckResult {
  if (typeof password !== "string" || password.length < 12) {
    return {
      valid: false,
      reason: "Password must be at least 12 characters long.",
    };
  }
  if (password.length > 128) {
    return {
      valid: false,
      reason: "Password must not exceed 128 characters.",
    };
  }

  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return {
      valid: false,
      reason: "Password must include uppercase, lowercase, a number, and a special character.",
    };
  }

  if (/(.)\1{3,}/.test(password)) {
    return {
      valid: false,
      reason: "Password cannot contain 4 or more identical characters in a row.",
    };
  }

  if (hasSequentialRun(password, 5)) {
    return {
      valid: false,
      reason: "Password cannot contain sequential characters or keyboard patterns (e.g. 12345, qwerty).",
    };
  }

  const lower = password.toLowerCase();
  const strippedAlpha = normalizeLeet(password).replace(/[^a-z]/g, "");
  const strippedAlnum = password.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (
    COMMON_DICTIONARY_PASSWORDS.has(lower) ||
    COMMON_DICTIONARY_PASSWORDS.has(strippedAlnum) ||
    COMMON_DICTIONARY_PASSWORDS.has(strippedAlpha)
  ) {
    return {
      valid: false,
      reason: "This password is too common and vulnerable to dictionary attacks. Choose a stronger passphrase.",
    };
  }

  for (const word of COMMON_DICTIONARY_PASSWORDS) {
    if (word.length >= 6 && (lower.includes(word) || strippedAlpha.includes(word))) {
      return {
        valid: false,
        reason: "Password contains a common dictionary word and may be vulnerable to dictionary attacks.",
      };
    }
  }

  if (email) {
    const localPart = email.split("@")[0]?.trim().toLowerCase() ?? "";
    if (localPart.length >= 3 && lower.includes(localPart)) {
      return {
        valid: false,
        reason: "Password cannot contain your email address or username.",
      };
    }
  }

  return { valid: true };
}
