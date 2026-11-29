import "server-only";

import { createHmac } from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { prisma } from "@/lib/prisma";
import { isEmailConfigured, sendPasswordResetEmail, sendVerificationEmail } from "@/lib/email";
import { validatePasswordAgainstDictionary } from "@/lib/password-security";

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

function requiredEnvironmentValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new AuthConfigurationError(`Missing required environment variable: ${name}`);
  }
  return value;
}

function passwordPepper(): Buffer {
  const encoded = requiredEnvironmentValue("PASSWORD_PEPPER");
  const pepper = Buffer.from(encoded, "base64");
  if (pepper.length < 32) {
    throw new AuthConfigurationError(
      "PASSWORD_PEPPER must be base64-encoded random data of at least 32 bytes.",
    );
  }
  return pepper;
}

function pepperPassword(password: string): string {
  return createHmac("sha256", passwordPepper())
    .update(password, "utf8")
    .digest("base64url");
}

function createAuth() {
  let databaseUrl: URL;
  try {
    databaseUrl = new URL(requiredEnvironmentValue("DATABASE_URL"));
  } catch (error) {
    if (error instanceof AuthConfigurationError) throw error;
    throw new AuthConfigurationError("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }
  if (databaseUrl.protocol !== "postgresql:" && databaseUrl.protocol !== "postgres:") {
    throw new AuthConfigurationError("DATABASE_URL must use PostgreSQL.");
  }

  let appUrl: URL;
  try {
    appUrl = new URL(requiredEnvironmentValue("APP_URL"));
  } catch (error) {
    if (error instanceof AuthConfigurationError) throw error;
    throw new AuthConfigurationError("APP_URL must be a valid absolute URL.");
  }
  const secret = requiredEnvironmentValue("BETTER_AUTH_SECRET");
  if (appUrl.protocol !== "https:" && process.env.NODE_ENV === "production") {
    throw new AuthConfigurationError("APP_URL must use HTTPS in production.");
  }
  if (appUrl.protocol !== "https:" && appUrl.protocol !== "http:") {
    throw new AuthConfigurationError("APP_URL must use HTTP or HTTPS.");
  }
  if (Buffer.from(secret, "base64").length < 32) {
    throw new AuthConfigurationError(
      "BETTER_AUTH_SECRET must be base64-encoded random data of at least 32 bytes.",
    );
  }

  passwordPepper();
  if (secret === process.env.PASSWORD_PEPPER?.trim()) {
    throw new AuthConfigurationError(
      "BETTER_AUTH_SECRET and PASSWORD_PEPPER must be different values.",
    );
  }

  return betterAuth({
    appName: "StanBridge Airways",
    baseURL: appUrl.origin,
    secret,
    trustedOrigins: [appUrl.origin],
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: isEmailConfigured(),
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: async ({ user, url }) => {
        await sendPasswordResetEmail({ user, url });
      },
      password: {
        hash: (password) => {
          const check = validatePasswordAgainstDictionary(password);
          if (!check.valid) {
            throw APIError.from("BAD_REQUEST", {
              code: "WEAK_PASSWORD",
              message: check.reason,
            });
          }
          return hashPassword(pepperPassword(password));
        },
        verify: ({ password, hash }) =>
          verifyPassword({ password: pepperPassword(password), hash }),
      },
    },
    emailVerification: {
      sendOnSignUp: isEmailConfigured(),
      sendOnSignIn: isEmailConfigured(),
      autoSignInAfterVerification: true,
      expiresIn: 3600,
      sendVerificationEmail: async ({ user, url }) => {
        if (isEmailConfigured()) {
          await sendVerificationEmail({ user, url });
        } else {
          console.warn(`[StanBridge Auth] Verification link for ${user.email}: ${url}`);
        }
      },
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          input: false,
          defaultValue: "CUSTOMER",
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 20,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 3 },
      },
    },
    advanced: {
      useSecureCookies: appUrl.protocol === "https:",
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path !== "/sign-up/email" &&
          ctx.path !== "/reset-password" &&
          ctx.path !== "/change-password"
        ) {
          return;
        }

        let enforceDictionaryCheck = true;
        let allowPublicRegistration = true;
        try {
          const config = await prisma.systemConfig.findUnique({ where: { id: "default" } });
          if (config) {
            enforceDictionaryCheck = config.enforceDictionaryCheck;
            allowPublicRegistration = config.allowPublicRegistration;
          }
        } catch {
          // Safe fallback if SystemConfig migration has not been applied yet
        }

        if (ctx.path === "/sign-up/email" && !allowPublicRegistration) {
          throw APIError.from("FORBIDDEN", {
            code: "REGISTRATION_DISABLED",
            message: "Public registration is temporarily disabled by system configuration.",
          });
        }

        const body = (ctx.body ?? {}) as {
          password?: string;
          newPassword?: string;
          email?: string;
        };
        const candidate = ctx.path === "/sign-up/email" ? body.password : body.newPassword;
        if (enforceDictionaryCheck && typeof candidate === "string") {
          const check = validatePasswordAgainstDictionary(candidate, body.email);
          if (!check.valid) {
            throw APIError.from("BAD_REQUEST", {
              code: "WEAK_PASSWORD",
              message: check.reason,
            });
          }
        }
      }),
    },
    plugins: [
      twoFactor({
        issuer: "StanBridge Airways",
        twoFactorCookieMaxAge: 1800,
        accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 },
      }),
      nextCookies(),
    ],
  });

}

let authInstance: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  authInstance ??= createAuth();
  return authInstance;
}
