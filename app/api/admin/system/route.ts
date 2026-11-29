import { NextRequest, NextResponse } from "next/server";
import { getStaffSession } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import {
  createConfigRestorePoint,
  getOrInitSystemConfig,
  getSystemState,
  restoreConfigOnly,
} from "@/lib/system-config";

export async function GET() {
  const session = await getStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Staff access required." }, { status: 403 });
  }

  try {
    const state = await getSystemState();
    return NextResponse.json(state);
  } catch (error) {
    console.error("Failed to inspect system state", error);
    return NextResponse.json(
      { error: "Could not inspect system state. Ensure database migrations are applied." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getStaffSession();
  if (!session || session.user.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "Super-admin access required." }, { status: 403 });
  }

  const body = (await request.json()) as {
    maintenanceMode?: boolean;
    allowPublicRegistration?: boolean;
    enforceDictionaryCheck?: boolean;
    requireStaffTwoFactor?: boolean;
    bookingExpiryMinutes?: number;
    maxLoginAttemptsPerMin?: number;
    supportEmail?: string;
    announcementBanner?: string;
  };

  if (
    body.bookingExpiryMinutes !== undefined &&
    (!Number.isInteger(body.bookingExpiryMinutes) ||
      body.bookingExpiryMinutes < 5 ||
      body.bookingExpiryMinutes > 1440)
  ) {
    return NextResponse.json(
      { error: "bookingExpiryMinutes must be an integer between 5 and 1440." },
      { status: 400 },
    );
  }

  if (
    body.maxLoginAttemptsPerMin !== undefined &&
    (!Number.isInteger(body.maxLoginAttemptsPerMin) ||
      body.maxLoginAttemptsPerMin < 1 ||
      body.maxLoginAttemptsPerMin > 60)
  ) {
    return NextResponse.json(
      { error: "maxLoginAttemptsPerMin must be an integer between 1 and 60." },
      { status: 400 },
    );
  }

  if (
    body.supportEmail !== undefined &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.supportEmail.trim())
  ) {
    return NextResponse.json({ error: "supportEmail must be a valid email address." }, { status: 400 });
  }

  await getOrInitSystemConfig();

  const updated = await prisma.systemConfig.update({
    where: { id: "default" },
    data: {
      ...(typeof body.maintenanceMode === "boolean" ? { maintenanceMode: body.maintenanceMode } : {}),
      ...(typeof body.allowPublicRegistration === "boolean"
        ? { allowPublicRegistration: body.allowPublicRegistration }
        : {}),
      ...(typeof body.enforceDictionaryCheck === "boolean"
        ? { enforceDictionaryCheck: body.enforceDictionaryCheck }
        : {}),
      ...(typeof body.requireStaffTwoFactor === "boolean"
        ? { requireStaffTwoFactor: body.requireStaffTwoFactor }
        : {}),
      ...(typeof body.bookingExpiryMinutes === "number"
        ? { bookingExpiryMinutes: body.bookingExpiryMinutes }
        : {}),
      ...(typeof body.maxLoginAttemptsPerMin === "number"
        ? { maxLoginAttemptsPerMin: body.maxLoginAttemptsPerMin }
        : {}),
      ...(typeof body.supportEmail === "string" ? { supportEmail: body.supportEmail.trim() } : {}),
      ...(typeof body.announcementBanner === "string"
        ? { announcementBanner: body.announcementBanner.trim().slice(0, 280) }
        : {}),
    },
  });

  return NextResponse.json({ config: updated });
}

export async function POST(request: NextRequest) {
  const session = await getStaffSession();
  if (!session || session.user.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "Super-admin access required." }, { status: 403 });
  }

  const body = (await request.json()) as {
    action?: "backup" | "restore";
    label?: string;
    notes?: string;
    restorePointId?: string;
  };

  if (body.action === "backup") {
    const label = body.label?.trim() || `Config Backup ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    const restorePoint = await createConfigRestorePoint({
      label: label.slice(0, 100),
      notes: body.notes?.slice(0, 300),
      createdByEmail: session.user.email,
    });
    return NextResponse.json({ restorePoint }, { status: 201 });
  }

  if (body.action === "restore") {
    if (!body.restorePointId?.trim()) {
      return NextResponse.json({ error: "restorePointId is required." }, { status: 400 });
    }
    try {
      const result = await restoreConfigOnly(body.restorePointId.trim());
      return NextResponse.json(result);
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Could not restore configuration." },
        { status: 404 },
      );
    }
  }

  return NextResponse.json({ error: "Invalid action. Use 'backup' or 'restore'." }, { status: 400 });
}
