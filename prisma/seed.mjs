import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";

function loadEnvFileIfPresent(filename) {
  const filePath = path.join(process.cwd(), filename);
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFileIfPresent(".env.local");
loadEnvFileIfPresent(".env");

const prisma = new PrismaClient();

function pepperPassword(password) {
  const encoded = process.env.PASSWORD_PEPPER?.trim();
  if (!encoded) {
    throw new Error("PASSWORD_PEPPER must be set in .env.local before seeding.");
  }
  const pepper = Buffer.from(encoded, "base64");
  return createHmac("sha256", pepper).update(password, "utf8").digest("base64url");
}

async function upsertSeedUser({ name, email, role, password }) {
  const user = await prisma.user.upsert({
    where: { email },
    update: { name, role, emailVerified: true },
    create: {
      name,
      email,
      role,
      emailVerified: true,
    },
  });

  const hashedPassword = await hashPassword(pepperPassword(password));
  await prisma.account.upsert({
    where: {
      providerId_accountId: {
        providerId: "credential",
        accountId: user.id,
      },
    },
    update: { password: hashedPassword },
    create: {
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: hashedPassword,
    },
  });

  return user;
}

async function main() {
  const seedUsers = [
    {
      name: "Stanley Ataglo",
      email: "superadmin@stanbridge-airways.com",
      role: "SUPER_ADMIN",
      password: "StanBridge#Admin94!2026",
    },
    {
      name: "Ama Mensah",
      email: "operations@stanbridge-airways.com",
      role: "OPERATIONS_MANAGER",
      password: "StanBridge#OpsMgr82!2026",
    },
    {
      name: "Kwame Boateng",
      email: "agent@stanbridge-airways.com",
      role: "BOOKING_AGENT",
      password: "StanBridge#Agent73!2026",
    },
    {
      name: "Efua Annan",
      email: "passenger@stanbridge-airways.com",
      role: "CUSTOMER",
      password: "StanBridge#Guest61!2026",
    },
  ];

  const users = {};
  for (const entry of seedUsers) {
    users[entry.role] = await upsertSeedUser(entry);
  }

  const customer = users.CUSTOMER;
  const sampleBookings = [
    {
      reference: "SBSEED01",
      status: "CONFIRMED",
      origin: "ACC",
      destination: "LHR",
      departureDate: new Date("2026-12-15T09:30:00.000Z"),
      returnDate: new Date("2026-12-28T18:00:00.000Z"),
      cabin: "Business",
      airline: "BA",
      fareCurrency: "GHS",
      fareAmount: "14500.00",
      amadeusOfferId: "SEED-OFFER-01",
      amadeusOrderStatus: "CREATED",
      amadeusOrderId: "SEED-ORDER-ACC-LHR-01",
      amadeusRecordLocator: "SB7X9Q",
      passenger: {
        title: "Ms",
        firstName: "Efua",
        lastName: "Annan",
        dateOfBirth: new Date("1996-04-12T00:00:00.000Z"),
        gender: "FEMALE",
        email: customer.email,
        phone: "+233552016265",
      },
      payment: {
        reference: "SBP-SEED-0001",
        status: "SUCCESS",
        amountMinor: 1450000,
      },
      ticketNumber: "176-2026000101",
    },
    {
      reference: "SBSEED02",
      status: "PENDING_PAYMENT",
      origin: "ACC",
      destination: "DXB",
      departureDate: new Date("2026-12-20T14:15:00.000Z"),
      returnDate: null,
      cabin: "Economy",
      airline: "EK",
      fareCurrency: "GHS",
      fareAmount: "7800.00",
      amadeusOfferId: "SEED-OFFER-02",
      amadeusOrderStatus: "NOT_CREATED",
      amadeusOrderId: null,
      amadeusRecordLocator: null,
      passenger: {
        title: "Mr",
        firstName: "Kwame",
        lastName: "Boateng",
        dateOfBirth: new Date("1992-08-21T00:00:00.000Z"),
        gender: "MALE",
        email: "agent@stanbridge-airways.com",
        phone: "+233244112233",
      },
      payment: {
        reference: "SBP-SEED-0002",
        status: "PENDING",
        amountMinor: 780000,
      },
      ticketNumber: null,
    },
    {
      reference: "SBSEED03",
      status: "CONFIRMED",
      origin: "LOS",
      destination: "LHR",
      departureDate: new Date("2026-12-22T22:00:00.000Z"),
      returnDate: new Date("2027-01-05T10:30:00.000Z"),
      cabin: "First Class",
      airline: "VS",
      fareCurrency: "GHS",
      fareAmount: "26400.00",
      amadeusOfferId: "SEED-OFFER-03",
      amadeusOrderStatus: "CREATED",
      amadeusOrderId: "SEED-ORDER-LOS-LHR-03",
      amadeusRecordLocator: "SB3M4K",
      passenger: {
        title: "Mrs",
        firstName: "Ama",
        lastName: "Mensah",
        dateOfBirth: new Date("1989-11-03T00:00:00.000Z"),
        gender: "FEMALE",
        email: "operations@stanbridge-airways.com",
        phone: "+233208998877",
      },
      payment: {
        reference: "SBP-SEED-0003",
        status: "SUCCESS",
        amountMinor: 2640000,
      },
      ticketNumber: "176-2026000102",
    },
  ];

  for (const item of sampleBookings) {
    const existing = await prisma.booking.findUnique({ where: { reference: item.reference } });
    if (!existing) {
      await prisma.booking.create({
        data: {
          reference: item.reference,
          status: item.status,
          userId: customer.id,
          origin: item.origin,
          destination: item.destination,
          departureDate: item.departureDate,
          returnDate: item.returnDate,
          cabin: item.cabin,
          airline: item.airline,
          fareCurrency: item.fareCurrency,
          fareAmount: item.fareAmount,
          amadeusOfferId: item.amadeusOfferId,
          amadeusOrderStatus: item.amadeusOrderStatus,
          amadeusOrderId: item.amadeusOrderId,
          amadeusRecordLocator: item.amadeusRecordLocator,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          passengers: {
            create: {
              type: "ADULT",
              ...item.passenger,
            },
          },
          payments: {
            create: {
              reference: item.payment.reference,
              status: item.payment.status,
              currency: item.fareCurrency,
              amount: item.fareAmount,
              amountMinor: item.payment.amountMinor,
              verifiedAt: item.payment.status === "SUCCESS" ? new Date() : null,
            },
          },
          ...(item.ticketNumber
            ? {
                ticket: {
                  create: {
                    ticketNumber: item.ticketNumber,
                    status: "ISSUED",
                  },
                },
              }
            : {}),
        },
      });
    }
  }

  const defaultConfig = await prisma.systemConfig.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      maintenanceMode: false,
      allowPublicRegistration: true,
      enforceDictionaryCheck: true,
      requireStaffTwoFactor: false,
      bookingExpiryMinutes: 30,
      maxLoginAttemptsPerMin: 5,
      supportEmail: "concierge@stanbridge-airways.com",
      announcementBanner: "",
    },
  });

  const existingRestoreCount = await prisma.configRestorePoint.count();
  if (existingRestoreCount === 0) {
    await prisma.configRestorePoint.create({
      data: {
        label: "Initial Baseline Configuration",
        notes: "Default production security and booking settings.",
        createdByEmail: "superadmin@stanbridge-airways.com",
        configSnapshot: {
          maintenanceMode: defaultConfig.maintenanceMode,
          allowPublicRegistration: defaultConfig.allowPublicRegistration,
          enforceDictionaryCheck: defaultConfig.enforceDictionaryCheck,
          requireStaffTwoFactor: defaultConfig.requireStaffTwoFactor,
          bookingExpiryMinutes: defaultConfig.bookingExpiryMinutes,
          maxLoginAttemptsPerMin: defaultConfig.maxLoginAttemptsPerMin,
          supportEmail: defaultConfig.supportEmail,
          announcementBanner: defaultConfig.announcementBanner,
        },
      },
    });
  }

  console.log("Seeded 4 users across 4 roles, 3 bookings, and baseline SystemConfig.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
