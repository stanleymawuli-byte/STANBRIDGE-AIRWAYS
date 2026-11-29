import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { generateRandomString, symmetricEncrypt } from "better-auth/crypto";
import { getAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { buildTotpUri, decryptTotpSecret } from "@/lib/totp-decrypt";

const TWO_FACTOR_COOKIE_NAMES = [
  "better-auth.two_factor",
  "__Secure-better-auth.two_factor",
  "two_factor",
  "__Secure-two_factor",
];

export async function GET(request: NextRequest) {
  const emailParam = request.nextUrl.searchParams.get("email")?.trim().toLowerCase();

  let userId: string | null = null;
  let userEmail: string | null = emailParam ?? null;
  let hasVerifiedChallengeCookie = false;

  // 1. Prefer the active two-factor cookie from the current browser challenge.
  // Match exact identifier (`cleanVal`) so we never match `2fa-attempts-...` rows whose value is an attempt count.
  for (const cookieName of TWO_FACTOR_COOKIE_NAMES) {
    const cookieVal = request.cookies.get(cookieName)?.value;
    if (!cookieVal) continue;
    const decoded = decodeURIComponent(cookieVal);
    const cleanVal = decoded.split(".")[0]?.trim();
    if (!cleanVal) continue;

    const verification = await prisma.verification.findFirst({
      where: {
        identifier: cleanVal,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (verification?.value) {
      userId = verification.value;
      hasVerifiedChallengeCookie = true;
      break;
    }
  }

  // 2. Fallback: explicit email passed from login redirect for an enabled 2FA account
  if (!userId && emailParam) {
    const user = await prisma.user.findUnique({
      where: { email: emailParam },
      select: { id: true, email: true, twoFactorEnabled: true },
    });
    if (user?.twoFactorEnabled) {
      userId = user.id;
      userEmail = user.email;
    }
  }

  // 3. Fallback: most recent unexpired 2FA challenge verification record (excluding attempt-counter rows)
  if (!userId) {
    const latestVerification = await prisma.verification.findFirst({
      where: {
        AND: [
          { identifier: { startsWith: "2fa-" } },
          { NOT: { identifier: { startsWith: "2fa-attempts-" } } },
          { expiresAt: { gt: new Date() } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (latestVerification?.value) {
      userId = latestVerification.value;
    }
  }

  if (!userId) {
    return NextResponse.json({ error: "No active two-factor challenge found." }, { status: 404 });
  }

  const [user, existingTwoFactor] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, twoFactorEnabled: true } }),
    prisma.twoFactor.findUnique({ where: { userId } }),
  ]);

  if (!user) {
    return NextResponse.json({ error: "Account not found for this two-factor challenge." }, { status: 404 });
  }

  let twoFactor = existingTwoFactor;

  // If the user passed password auth (valid 2FA challenge cookie) and has twoFactorEnabled=true
  // without a TwoFactor row in the database, provision a TOTP secret so they aren't locked out.
  if (!twoFactor?.secret && hasVerifiedChallengeCookie && user.twoFactorEnabled) {
    const context = await getAuth().$context;
    const rawSecret = generateRandomString(32);
    const encryptedSecret = await symmetricEncrypt({
      key: context.secretConfig ?? process.env.BETTER_AUTH_SECRET!.trim(),
      data: rawSecret,
    });
    const encryptedBackupCodes = await symmetricEncrypt({
      key: context.secretConfig ?? process.env.BETTER_AUTH_SECRET!.trim(),
      data: JSON.stringify([]),
    });

    twoFactor = await prisma.twoFactor.upsert({
      where: { userId: user.id },
      update: {
        secret: encryptedSecret,
        verified: true,
      },
      create: {
        userId: user.id,
        secret: encryptedSecret,
        backupCodes: encryptedBackupCodes,
        verified: true,
      },
    });
  }

  if (!twoFactor?.secret) {
    return NextResponse.json(
      { error: "Two-factor secret not found for this account." },
      { status: 404 },
    );
  }

  try {
    const plainSecret = await decryptTotpSecret(twoFactor.secret);
    const finalEmail = userEmail ?? user.email ?? "passenger@stanbridge-airways.com";
    const totpURI = buildTotpUri(finalEmail, plainSecret);

    const qrCodeDataUrl = await QRCode.toDataURL(totpURI, {
      width: 240,
      margin: 2,
      color: {
        dark: "#071d32",
        light: "#ffffff",
      },
    });

    return NextResponse.json({
      email: finalEmail,
      secret: plainSecret,
      totpURI,
      qrCodeDataUrl,
    });
  } catch (error) {
    console.error("Failed to generate challenge QR code", error);
    return NextResponse.json({ error: "Failed to decrypt or render QR code." }, { status: 500 });
  }
}
