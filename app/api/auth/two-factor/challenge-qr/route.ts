import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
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

  // 1. Prefer the active two-factor cookie from the current browser challenge
  for (const cookieName of TWO_FACTOR_COOKIE_NAMES) {
    const cookieVal = request.cookies.get(cookieName)?.value;
    if (!cookieVal) continue;
    const cleanVal = cookieVal.split(".")[0];
    if (!cleanVal) continue;

    const verification = await prisma.verification.findFirst({
      where: {
        identifier: { contains: cleanVal },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (verification) {
      userId = verification.value;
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

  // 3. Fallback: most recent unexpired 2FA challenge verification record
  if (!userId) {
    const latestVerification = await prisma.verification.findFirst({
      where: {
        identifier: { startsWith: "2fa-" },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (latestVerification) {
      userId = latestVerification.value;
    }
  }

  if (!userId) {
    return NextResponse.json({ error: "No active two-factor challenge found." }, { status: 404 });
  }

  const [user, twoFactor] = await Promise.all([
    userEmail
      ? Promise.resolve({ email: userEmail })
      : prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
    prisma.twoFactor.findUnique({ where: { userId } }),
  ]);

  if (!twoFactor?.secret) {
    return NextResponse.json(
      { error: "Two-factor secret not found for this account." },
      { status: 404 },
    );
  }

  try {
    const plainSecret = await decryptTotpSecret(twoFactor.secret);
    const finalEmail = user?.email ?? "passenger@stanbridge-airways.com";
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
