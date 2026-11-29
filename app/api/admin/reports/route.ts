import { NextResponse } from "next/server";
import { getStaffSession } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await getStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Staff access required." }, { status: 403 });
  }

  const [bookings, payments, users, activeSessions] = await Promise.all([
    prisma.booking.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        reference: true,
        status: true,
        origin: true,
        destination: true,
        departureDate: true,
        cabin: true,
        fareCurrency: true,
        fareAmount: true,
        amadeusOrderStatus: true,
        createdAt: true,
        user: { select: { name: true, email: true } },
        _count: { select: { passengers: true } },
      },
    }),
    prisma.payment.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        reference: true,
        status: true,
        provider: true,
        currency: true,
        amount: true,
        verifiedAt: true,
        createdAt: true,
        booking: {
          select: {
            reference: true,
            origin: true,
            destination: true,
            user: { select: { email: true } },
          },
        },
      },
    }),
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        emailVerified: true,
        twoFactorEnabled: true,
        createdAt: true,
        _count: { select: { bookings: true } },
      },
    }),
    prisma.session.count({ where: { expiresAt: { gt: new Date() } } }),
  ]);

  const routeMap = new Map<string, { route: string; count: number; confirmed: number }>();
  const statusMap = new Map<string, number>();
  for (const booking of bookings) {
    statusMap.set(booking.status, (statusMap.get(booking.status) ?? 0) + 1);
    const key = `${booking.origin} -> ${booking.destination}`;
    const entry = routeMap.get(key) ?? { route: key, count: 0, confirmed: 0 };
    entry.count += 1;
    if (booking.status === "CONFIRMED") entry.confirmed += 1;
    routeMap.set(key, entry);
  }

  const currencyTotals = new Map<string, { currency: string; total: number; count: number }>();
  const paymentStatusMap = new Map<string, number>();
  for (const payment of payments) {
    paymentStatusMap.set(payment.status, (paymentStatusMap.get(payment.status) ?? 0) + 1);
    if (payment.status === "SUCCESS") {
      const entry = currencyTotals.get(payment.currency) ?? {
        currency: payment.currency,
        total: 0,
        count: 0,
      };
      entry.total += Number(payment.amount);
      entry.count += 1;
      currencyTotals.set(payment.currency, entry);
    }
  }

  const roleMap = new Map<string, number>();
  let verifiedUsers = 0;
  let twoFactorUsers = 0;
  for (const user of users) {
    roleMap.set(user.role, (roleMap.get(user.role) ?? 0) + 1);
    if (user.emailVerified) verifiedUsers += 1;
    if (user.twoFactorEnabled) twoFactorUsers += 1;
  }

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    bookingsReport: {
      total: bookings.length,
      byStatus: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
      byRoute: Array.from(routeMap.values()).sort((a, b) => b.count - a.count),
      rows: bookings.map((b) => ({
        reference: b.reference,
        customer: `${b.user.name} (${b.user.email})`,
        route: `${b.origin} -> ${b.destination}`,
        cabin: b.cabin,
        departureDate: b.departureDate.toISOString(),
        fare: `${b.fareCurrency} ${b.fareAmount.toString()}`,
        status: b.status,
        passengers: b._count.passengers,
      })),
    },
    revenueReport: {
      totalTransactions: payments.length,
      byStatus: Array.from(paymentStatusMap.entries()).map(([status, count]) => ({ status, count })),
      collectedByCurrency: Array.from(currencyTotals.values()).map((c) => ({
        currency: c.currency,
        total: c.total.toFixed(2),
        count: c.count,
      })),
      rows: payments.map((p) => ({
        reference: p.reference,
        bookingReference: p.booking.reference,
        customerEmail: p.booking.user.email,
        route: `${p.booking.origin} -> ${p.booking.destination}`,
        amount: `${p.currency} ${p.amount.toString()}`,
        status: p.status,
        provider: p.provider,
        verifiedAt: p.verifiedAt?.toISOString() ?? null,
      })),
    },
    securityReport: {
      totalUsers: users.length,
      verifiedUsers,
      twoFactorUsers,
      activeSessions,
      byRole: Array.from(roleMap.entries()).map(([role, count]) => ({ role, count })),
      rows: users.map((u) => ({
        name: u.name,
        email: u.email,
        role: u.role,
        emailVerified: u.emailVerified,
        twoFactorEnabled: u.twoFactorEnabled,
        bookings: u._count.bookings,
        createdAt: u.createdAt.toISOString(),
      })),
    },
  });
}
