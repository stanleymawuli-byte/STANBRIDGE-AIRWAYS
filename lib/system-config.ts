import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isEmailConfigured } from "@/lib/email";
import { isPaystackConfigured } from "@/lib/paystack";
import { hasAmadeusCredentials } from "@/lib/amadeus";
import { isSmsConfigured } from "@/lib/sms";

export type SystemConfigValues = {
  maintenanceMode: boolean;
  allowPublicRegistration: boolean;
  enforceDictionaryCheck: boolean;
  requireStaffTwoFactor: boolean;
  bookingExpiryMinutes: number;
  maxLoginAttemptsPerMin: number;
  supportEmail: string;
  announcementBanner: string;
};

export const DEFAULT_SYSTEM_CONFIG: SystemConfigValues = {
  maintenanceMode: false,
  allowPublicRegistration: true,
  enforceDictionaryCheck: true,
  requireStaffTwoFactor: false,
  bookingExpiryMinutes: 30,
  maxLoginAttemptsPerMin: 5,
  supportEmail: "concierge@stanbridge-airways.com",
  announcementBanner: "",
};

function pickConfigValues(row: {
  maintenanceMode: boolean;
  allowPublicRegistration: boolean;
  enforceDictionaryCheck: boolean;
  requireStaffTwoFactor: boolean;
  bookingExpiryMinutes: number;
  maxLoginAttemptsPerMin: number;
  supportEmail: string;
  announcementBanner: string;
}): SystemConfigValues {
  return {
    maintenanceMode: row.maintenanceMode,
    allowPublicRegistration: row.allowPublicRegistration,
    enforceDictionaryCheck: row.enforceDictionaryCheck,
    requireStaffTwoFactor: row.requireStaffTwoFactor,
    bookingExpiryMinutes: row.bookingExpiryMinutes,
    maxLoginAttemptsPerMin: row.maxLoginAttemptsPerMin,
    supportEmail: row.supportEmail,
    announcementBanner: row.announcementBanner,
  };
}

export async function getOrInitSystemConfig() {
  return prisma.systemConfig.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      ...DEFAULT_SYSTEM_CONFIG,
    },
  });
}

async function getDataRecordCounts() {
  const [
    users,
    sessions,
    bookings,
    passengers,
    tickets,
    payments,
    twoFactorAccounts,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.session.count({ where: { expiresAt: { gt: new Date() } } }),
    prisma.booking.count(),
    prisma.passenger.count(),
    prisma.ticket.count(),
    prisma.payment.count(),
    prisma.twoFactor.count(),
  ]);

  return {
    users,
    activeSessions: sessions,
    bookings,
    passengers,
    tickets,
    payments,
    twoFactorAccounts,
  };
}

export async function getSystemState() {
  const started = Date.now();
  const [config, restorePoints, counts] = await Promise.all([
    getOrInitSystemConfig(),
    prisma.configRestorePoint.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    getDataRecordCounts(),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    database: {
      connected: true,
      latencyMs: Date.now() - started,
    },
    runtime: {
      nodeVersion: process.version,
      environment: process.env.NODE_ENV ?? "development",
      uptimeSeconds: Math.floor(process.uptime()),
      integrations: {
        passwordPepper: Boolean(process.env.PASSWORD_PEPPER?.trim()),
        authSecret: Boolean(process.env.BETTER_AUTH_SECRET?.trim()),
        amadeus: hasAmadeusCredentials(),
        paystack: isPaystackConfigured(),
        email: isEmailConfigured(),
        sms: isSmsConfigured(),
      },
    },
    counts,
    config,
    restorePoints,
  };
}

export async function createConfigRestorePoint(input: {
  label: string;
  notes?: string;
  createdByEmail: string;
}) {
  const current = await getOrInitSystemConfig();
  const snapshot = pickConfigValues(current);
  return prisma.configRestorePoint.create({
    data: {
      label: input.label.trim(),
      notes: input.notes?.trim() || null,
      configSnapshot: snapshot as unknown as Prisma.InputJsonValue,
      createdByEmail: input.createdByEmail,
    },
  });
}

/**
 * Restores system configuration from a saved restore point without modifying
 * any transactional or user data tables.
 */
export async function restoreConfigOnly(restorePointId: string) {
  const point = await prisma.configRestorePoint.findUnique({
    where: { id: restorePointId },
  });
  if (!point) {
    throw new Error("Restore point not found.");
  }

  const raw = point.configSnapshot as Partial<SystemConfigValues>;
  const restoredValues: SystemConfigValues = {
    maintenanceMode:
      typeof raw.maintenanceMode === "boolean"
        ? raw.maintenanceMode
        : DEFAULT_SYSTEM_CONFIG.maintenanceMode,
    allowPublicRegistration:
      typeof raw.allowPublicRegistration === "boolean"
        ? raw.allowPublicRegistration
        : DEFAULT_SYSTEM_CONFIG.allowPublicRegistration,
    enforceDictionaryCheck:
      typeof raw.enforceDictionaryCheck === "boolean"
        ? raw.enforceDictionaryCheck
        : DEFAULT_SYSTEM_CONFIG.enforceDictionaryCheck,
    requireStaffTwoFactor:
      typeof raw.requireStaffTwoFactor === "boolean"
        ? raw.requireStaffTwoFactor
        : DEFAULT_SYSTEM_CONFIG.requireStaffTwoFactor,
    bookingExpiryMinutes:
      typeof raw.bookingExpiryMinutes === "number" &&
      Number.isInteger(raw.bookingExpiryMinutes) &&
      raw.bookingExpiryMinutes >= 5 &&
      raw.bookingExpiryMinutes <= 1440
        ? raw.bookingExpiryMinutes
        : DEFAULT_SYSTEM_CONFIG.bookingExpiryMinutes,
    maxLoginAttemptsPerMin:
      typeof raw.maxLoginAttemptsPerMin === "number" &&
      Number.isInteger(raw.maxLoginAttemptsPerMin) &&
      raw.maxLoginAttemptsPerMin >= 1 &&
      raw.maxLoginAttemptsPerMin <= 60
        ? raw.maxLoginAttemptsPerMin
        : DEFAULT_SYSTEM_CONFIG.maxLoginAttemptsPerMin,
    supportEmail:
      typeof raw.supportEmail === "string" && raw.supportEmail.trim()
        ? raw.supportEmail.trim()
        : DEFAULT_SYSTEM_CONFIG.supportEmail,
    announcementBanner:
      typeof raw.announcementBanner === "string"
        ? raw.announcementBanner
        : DEFAULT_SYSTEM_CONFIG.announcementBanner,
  };

  const countsBefore = await getDataRecordCounts();
  const updatedConfig = await prisma.systemConfig.upsert({
    where: { id: "default" },
    update: restoredValues,
    create: {
      id: "default",
      ...restoredValues,
    },
  });
  const countsAfter = await getDataRecordCounts();

  return {
    restoredFrom: {
      id: point.id,
      label: point.label,
      createdAt: point.createdAt,
    },
    config: updatedConfig,
    dataPreserved:
      countsBefore.users === countsAfter.users &&
      countsBefore.bookings === countsAfter.bookings &&
      countsBefore.payments === countsAfter.payments &&
      countsBefore.tickets === countsAfter.tickets,
    countsBefore,
    countsAfter,
  };
}
