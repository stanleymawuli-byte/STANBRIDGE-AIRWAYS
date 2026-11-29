"use client";

import { useCallback, useEffect, useState } from "react";

type Metrics = {
  customers: number;
  allBookings: number;
  pendingBookings: number;
  confirmedBookings: number;
  cancelledBookings: number;
  successfulPayments: number;
  successfulPaymentTotal: Array<{ currency: string; amount: string }>;
};

type Booking = {
  id: string;
  reference: string;
  status: string;
  origin: string;
  destination: string;
  departureDate: string;
  cabin: string;
  fareAmount: string;
  fareCurrency: string;
  amadeusOrderStatus: string;
  amadeusOrderId: string | null;
  amadeusRecordLocator: string | null;
  amadeusOrderError: string | null;
  user: { name: string; email: string };
  passengers: Array<{ title: string; firstName: string; lastName: string; type: string }>;
  ticket: { ticketNumber: string; status: string } | null;
  payments: Array<{ reference: string; status: string; amount: string; currency: string }>;
};

type AdminUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: string;
  twoFactorEnabled: boolean;
  createdAt: string;
  _count: { bookings: number };
};

type ReportsPayload = {
  generatedAt: string;
  bookingsReport: {
    total: number;
    byStatus: Array<{ status: string; count: number }>;
    byRoute: Array<{ route: string; count: number; confirmed: number }>;
    rows: Array<{
      reference: string;
      customer: string;
      route: string;
      cabin: string;
      departureDate: string;
      fare: string;
      status: string;
      passengers: number;
    }>;
  };
  revenueReport: {
    totalTransactions: number;
    byStatus: Array<{ status: string; count: number }>;
    collectedByCurrency: Array<{ currency: string; total: string; count: number }>;
    rows: Array<{
      reference: string;
      bookingReference: string;
      customerEmail: string;
      route: string;
      amount: string;
      status: string;
      provider: string;
      verifiedAt: string | null;
    }>;
  };
  securityReport: {
    totalUsers: number;
    verifiedUsers: number;
    twoFactorUsers: number;
    activeSessions: number;
    byRole: Array<{ role: string; count: number }>;
    rows: Array<{
      name: string;
      email: string;
      role: string;
      emailVerified: boolean;
      twoFactorEnabled: boolean;
      bookings: number;
      createdAt: string;
    }>;
  };
};

type SystemConfigValues = {
  maintenanceMode: boolean;
  allowPublicRegistration: boolean;
  enforceDictionaryCheck: boolean;
  requireStaffTwoFactor: boolean;
  bookingExpiryMinutes: number;
  maxLoginAttemptsPerMin: number;
  supportEmail: string;
  announcementBanner: string;
  updatedAt?: string;
};

type RestorePoint = {
  id: string;
  label: string;
  notes: string | null;
  configSnapshot: SystemConfigValues;
  createdByEmail: string;
  createdAt: string;
};

type SystemStatePayload = {
  checkedAt: string;
  database: { connected: boolean; latencyMs: number };
  runtime: {
    nodeVersion: string;
    environment: string;
    uptimeSeconds: number;
    integrations: Record<string, boolean>;
  };
  counts: {
    users: number;
    activeSessions: number;
    bookings: number;
    passengers: number;
    tickets: number;
    payments: number;
    twoFactorAccounts: number;
  };
  config: SystemConfigValues;
  restorePoints: RestorePoint[];
};

const roles = ["CUSTOMER", "BOOKING_AGENT", "OPERATIONS_MANAGER", "FINANCE_OFFICER", "SUPER_ADMIN"];
const statuses = ["ALL", "PENDING_PAYMENT", "CONFIRMED", "CANCELLED", "EXPIRED"];

async function responseJson<T>(response: Response) {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "The request could not be completed.");
  return data;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | boolean | null>>) {
  const escapeCell = (value: string | number | boolean | null) => {
    const str = value === null ? "" : String(value);
    return `"${str.replaceAll('"', '""')}"`;
  };
  const csv = [headers.map(escapeCell).join(","), ...rows.map((row) => row.map(escapeCell).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function AdminDashboard({ role }: { role: string }) {
  const [activeTab, setActiveTab] = useState<"operations" | "reports" | "users" | "system">("operations");
  const [reportTab, setReportTab] = useState<"bookings" | "revenue" | "security">("bookings");

  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [reports, setReports] = useState<ReportsPayload | null>(null);
  const [systemState, setSystemState] = useState<SystemStatePayload | null>(null);
  const [configForm, setConfigForm] = useState<SystemConfigValues | null>(null);

  const [backupLabel, setBackupLabel] = useState("");
  const [backupNotes, setBackupNotes] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState("");
  const [orderDetails, setOrderDetails] = useState<Record<string, unknown> | null>(null);
  const canManageUsers = role === "SUPER_ADMIN";

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const bookingQuery = filter === "ALL" ? "" : `?status=${encodeURIComponent(filter)}`;
      const [overviewResponse, bookingResponse, reportsResponse, systemResponse] = await Promise.all([
        fetch("/api/admin/overview", { cache: "no-store" }),
        fetch(`/api/admin/bookings${bookingQuery}`, { cache: "no-store" }),
        fetch("/api/admin/reports", { cache: "no-store" }),
        fetch("/api/admin/system", { cache: "no-store" }),
      ]);
      const [overview, bookingData, reportsData] = await Promise.all([
        responseJson<{ metrics: Metrics }>(overviewResponse),
        responseJson<{ bookings: Booking[] }>(bookingResponse),
        responseJson<ReportsPayload>(reportsResponse),
      ]);
      setMetrics(overview.metrics);
      setBookings(bookingData.bookings);
      setReports(reportsData);

      if (systemResponse.ok) {
        const sysData = (await systemResponse.json()) as SystemStatePayload;
        setSystemState(sysData);
        setConfigForm(sysData.config);
      } else {
        setSystemState(null);
      }

      if (canManageUsers) {
        const usersData = await responseJson<{ users: AdminUser[] }>(
          await fetch("/api/admin/users", { cache: "no-store" }),
        );
        setUsers(usersData.users);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load operations data.");
    } finally {
      setLoading(false);
    }
  }, [canManageUsers, filter]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  async function cancelBooking(bookingId: string) {
    if (!window.confirm("Cancel this booking? This action cannot be undone here.")) return;
    setUpdating(bookingId);
    setError("");
    setStatusMessage("");
    try {
      await responseJson(
        await fetch("/api/admin/bookings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookingId, status: "CANCELLED" }),
        }),
      );
      await loadDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel booking.");
    } finally {
      setUpdating("");
    }
  }

  async function changeRole(userId: string, newRole: string) {
    setUpdating(userId);
    setError("");
    setStatusMessage("");
    try {
      await responseJson(
        await fetch("/api/admin/users", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, role: newRole }),
        }),
      );
      setUsers((current) => current.map((user) => (user.id === userId ? { ...user, role: newRole } : user)));
      setStatusMessage("User role updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update user role.");
    } finally {
      setUpdating("");
    }
  }

  async function deleteUser(user: AdminUser) {
    if (
      !window.confirm(
        `Permanently remove ${user.email} from the system? This deletes their account, sessions, 2FA, and associated records.`,
      )
    ) {
      return;
    }
    setUpdating(user.id);
    setError("");
    setStatusMessage("");
    try {
      await responseJson(
        await fetch("/api/admin/users", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.id }),
        }),
      );
      setUsers((current) => current.filter((u) => u.id !== user.id));
      setStatusMessage(`User ${user.email} was permanently deleted from the system.`);
      await loadDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete user.");
    } finally {
      setUpdating("");
    }
  }

  async function retrieveOrder(bookingId: string) {
    setUpdating(bookingId);
    setError("");
    try {
      const data = await responseJson<{ order: Record<string, unknown> }>(
        await fetch(`/api/admin/orders/${encodeURIComponent(bookingId)}`, { cache: "no-store" }),
      );
      setOrderDetails(data.order);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not retrieve the Amadeus order.");
    } finally {
      setUpdating("");
    }
  }

  async function saveConfig(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configForm) return;
    setUpdating("save-config");
    setError("");
    setStatusMessage("");
    try {
      const data = await responseJson<{ config: SystemConfigValues }>(
        await fetch("/api/admin/system", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(configForm),
        }),
      );
      setConfigForm(data.config);
      setStatusMessage("System configuration saved.");
      await loadDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save configuration.");
    } finally {
      setUpdating("");
    }
  }

  async function createBackup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUpdating("backup");
    setError("");
    setStatusMessage("");
    try {
      await responseJson(
        await fetch("/api/admin/system", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "backup",
            label: backupLabel,
            notes: backupNotes,
          }),
        }),
      );
      setBackupLabel("");
      setBackupNotes("");
      setStatusMessage("Configuration backup / restore point created.");
      await loadDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create backup.");
    } finally {
      setUpdating("");
    }
  }

  async function restoreConfig(point: RestorePoint) {
    if (
      !window.confirm(
        `Restore system configuration from "${point.label}"? User, booking, and payment data will NOT be changed.`,
      )
    ) {
      return;
    }
    setUpdating(point.id);
    setError("");
    setStatusMessage("");
    try {
      const result = await responseJson<{
        restoredFrom: { label: string };
        dataPreserved: boolean;
        countsAfter: { users: number; bookings: number; payments: number };
      }>(
        await fetch("/api/admin/system", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "restore", restorePointId: point.id }),
        }),
      );
      setStatusMessage(
        `Restored configuration from "${result.restoredFrom.label}". Data unchanged (${result.countsAfter.users} users, ${result.countsAfter.bookings} bookings, ${result.countsAfter.payments} payments preserved: ${result.dataPreserved ? "verified" : "checked"}).`,
      );
      await loadDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restore configuration.");
    } finally {
      setUpdating("");
    }
  }

  function downloadConfigJson() {
    if (!systemState) return;
    const blob = new Blob([JSON.stringify(systemState, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `stanbridge-system-backup-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="admin-content">
      <div className="admin-title-row">
        <div>
          <div className="eyebrow dark"><span /> AIRLINE OPERATIONS</div>
          <h1>Operations dashboard</h1>
          <p>Bookings, reports, user roles, and configuration restore points.</p>
        </div>
        <button className="admin-refresh" onClick={() => void loadDashboard()} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      <nav className="admin-tabs" aria-label="Admin sections">
        <button
          type="button"
          className={activeTab === "operations" ? "admin-tab active" : "admin-tab"}
          onClick={() => setActiveTab("operations")}
        >
          Operations
        </button>
        <button
          type="button"
          className={activeTab === "reports" ? "admin-tab active" : "admin-tab"}
          onClick={() => setActiveTab("reports")}
        >
          Reports
        </button>
        {canManageUsers && (
          <button
            type="button"
            className={activeTab === "users" ? "admin-tab active" : "admin-tab"}
            onClick={() => setActiveTab("users")}
          >
            Users &amp; Roles
          </button>
        )}
        <button
          type="button"
          className={activeTab === "system" ? "admin-tab active" : "admin-tab"}
          onClick={() => setActiveTab("system")}
        >
          System State &amp; Backups
        </button>
      </nav>

      {error && <p className="admin-error" role="alert">{error}</p>}
      {statusMessage && <p className="admin-success" role="status">{statusMessage}</p>}

      {activeTab === "operations" && (
        <>
          <div className="admin-metrics">
            <Metric label="Total bookings" value={metrics?.allBookings} />
            <Metric label="Awaiting payment" value={metrics?.pendingBookings} />
            <Metric label="Confirmed" value={metrics?.confirmedBookings} />
            <Metric label="Customers" value={metrics?.customers} />
            <Metric label="Successful payments" value={metrics?.successfulPayments} />
            <Metric
              label="Collected by currency"
              value={
                metrics?.successfulPaymentTotal.length
                  ? metrics.successfulPaymentTotal.map(({ currency, amount }) => `${currency} ${amount}`).join(" · ")
                  : "—"
              }
            />
          </div>

          <section className="admin-panel">
            <div className="admin-panel-heading">
              <div>
                <h2>Bookings</h2>
                <p>Latest booking records and their current status.</p>
              </div>
              <label className="admin-filter">
                <span>STATUS</span>
                <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                  {statuses.map((status) => (
                    <option key={status} value={status}>
                      {status.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {loading ? (
              <p className="admin-empty">Loading bookings...</p>
            ) : bookings.length === 0 ? (
              <p className="admin-empty">No bookings found for this filter.</p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Reference / customer</th>
                      <th>Journey</th>
                      <th>Travel date</th>
                      <th>Fare</th>
                      <th>Payment</th>
                      <th>Booking</th>
                      <th>Amadeus order</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bookings.map((booking) => (
                      <tr key={booking.id}>
                        <td>
                          <strong>{booking.reference}</strong>
                          <small>
                            {booking.user.name} · {booking.user.email}
                          </small>
                        </td>
                        <td>
                          {booking.origin} → {booking.destination}
                          <small>{booking.cabin}</small>
                        </td>
                        <td>{new Date(booking.departureDate).toLocaleDateString()}</td>
                        <td>
                          {booking.fareCurrency} {booking.fareAmount}
                        </td>
                        <td>
                          {booking.payments[0]
                            ? `${booking.payments[0].status} · ${booking.payments[0].currency} ${booking.payments[0].amount}`
                            : "No payment"}
                        </td>
                        <td>
                          <span className={`admin-status ${booking.status.toLowerCase()}`}>
                            {booking.status.replaceAll("_", " ")}
                          </span>
                        </td>
                        <td>
                          <span className={`admin-status ${booking.amadeusOrderStatus.toLowerCase()}`}>
                            {booking.amadeusOrderStatus.replaceAll("_", " ")}
                          </span>
                          <small>{booking.amadeusRecordLocator ?? booking.amadeusOrderError ?? ""}</small>
                        </td>
                        <td>
                          {booking.amadeusOrderStatus === "CREATED" && (
                            <button
                              className="admin-action"
                              disabled={updating === booking.id}
                              onClick={() => void retrieveOrder(booking.id)}
                            >
                              {updating === booking.id ? "Loading..." : "Retrieve"}
                            </button>
                          )}
                          {booking.status === "PENDING_PAYMENT" && (
                            <button
                              className="admin-action"
                              disabled={updating === booking.id}
                              onClick={() => void cancelBooking(booking.id)}
                            >
                              {updating === booking.id ? "Updating..." : "Cancel booking"}
                            </button>
                          )}
                          {booking.status === "CONFIRMED" && !booking.amadeusOrderId && <small>Order needs review</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {orderDetails && <pre className="admin-order-details">{JSON.stringify(orderDetails, null, 2)}</pre>}
          </section>
        </>
      )}

      {activeTab === "reports" && (
        <section className="admin-panel">
          <div className="admin-panel-heading">
            <div>
              <h2>Operational &amp; Security Reports</h2>
              <p>Generated {reports ? new Date(reports.generatedAt).toLocaleString() : "—"}</p>
            </div>
            <div className="admin-subtabs" role="tablist" aria-label="Report categories">
              <button
                type="button"
                role="tab"
                aria-selected={reportTab === "bookings"}
                className={reportTab === "bookings" ? "admin-subtab active" : "admin-subtab"}
                onClick={() => setReportTab("bookings")}
              >
                Bookings &amp; Routes
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={reportTab === "revenue"}
                className={reportTab === "revenue" ? "admin-subtab active" : "admin-subtab"}
                onClick={() => setReportTab("revenue")}
              >
                Revenue &amp; Payments
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={reportTab === "security"}
                className={reportTab === "security" ? "admin-subtab active" : "admin-subtab"}
                onClick={() => setReportTab("security")}
              >
                Users, Roles &amp; Security
              </button>
            </div>
          </div>

          {!reports ? (
            <p className="admin-empty">Loading reports...</p>
          ) : reportTab === "bookings" ? (
            <div className="admin-report-body">
              <div className="admin-report-toolbar">
                <div className="admin-pill-row">
                  {reports.bookingsReport.byStatus.map((s) => (
                    <span key={s.status} className="admin-pill">
                      {s.status.replaceAll("_", " ")}: <strong>{s.count}</strong>
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="admin-action"
                  onClick={() =>
                    downloadCsv(
                      "stanbridge-bookings-report.csv",
                      ["Reference", "Customer", "Route", "Cabin", "Departure", "Fare", "Status", "Passengers"],
                      reports.bookingsReport.rows.map((r) => [
                        r.reference,
                        r.customer,
                        r.route,
                        r.cabin,
                        r.departureDate.slice(0, 10),
                        r.fare,
                        r.status,
                        r.passengers,
                      ]),
                    )
                  }
                >
                  Export CSV
                </button>
              </div>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Route</th>
                      <th>Total Bookings</th>
                      <th>Confirmed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.bookingsReport.byRoute.map((r) => (
                      <tr key={r.route}>
                        <td><strong>{r.route}</strong></td>
                        <td>{r.count}</td>
                        <td>{r.confirmed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : reportTab === "revenue" ? (
            <div className="admin-report-body">
              <div className="admin-report-toolbar">
                <div className="admin-pill-row">
                  {reports.revenueReport.collectedByCurrency.map((c) => (
                    <span key={c.currency} className="admin-pill">
                      {c.currency} Collected: <strong>{c.total}</strong> ({c.count} txns)
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="admin-action"
                  onClick={() =>
                    downloadCsv(
                      "stanbridge-revenue-report.csv",
                      ["Payment Ref", "Booking Ref", "Customer", "Route", "Amount", "Status", "Provider", "Verified At"],
                      reports.revenueReport.rows.map((r) => [
                        r.reference,
                        r.bookingReference,
                        r.customerEmail,
                        r.route,
                        r.amount,
                        r.status,
                        r.provider,
                        r.verifiedAt,
                      ]),
                    )
                  }
                >
                  Export CSV
                </button>
              </div>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Payment Ref</th>
                      <th>Booking</th>
                      <th>Customer</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Verified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.revenueReport.rows.map((p) => (
                      <tr key={p.reference}>
                        <td><strong>{p.reference}</strong></td>
                        <td>{p.bookingReference} ({p.route})</td>
                        <td>{p.customerEmail}</td>
                        <td>{p.amount}</td>
                        <td>{p.status}</td>
                        <td>{p.verifiedAt ? new Date(p.verifiedAt).toLocaleString() : "Pending"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="admin-report-body">
              <div className="admin-report-toolbar">
                <div className="admin-pill-row">
                  <span className="admin-pill">Users: <strong>{reports.securityReport.totalUsers}</strong></span>
                  <span className="admin-pill">Verified Emails: <strong>{reports.securityReport.verifiedUsers}</strong></span>
                  <span className="admin-pill">2FA Enabled: <strong>{reports.securityReport.twoFactorUsers}</strong></span>
                  <span className="admin-pill">Active Sessions: <strong>{reports.securityReport.activeSessions}</strong></span>
                </div>
                <button
                  type="button"
                  className="admin-action"
                  onClick={() =>
                    downloadCsv(
                      "stanbridge-security-report.csv",
                      ["Name", "Email", "Role", "Email Verified", "2FA Enabled", "Bookings", "Created At"],
                      reports.securityReport.rows.map((u) => [
                        u.name,
                        u.email,
                        u.role,
                        u.emailVerified,
                        u.twoFactorEnabled,
                        u.bookings,
                        u.createdAt,
                      ]),
                    )
                  }
                >
                  Export CSV
                </button>
              </div>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Email Verified</th>
                      <th>2FA Status</th>
                      <th>Bookings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.securityReport.rows.map((u) => (
                      <tr key={u.email}>
                        <td><strong>{u.name}</strong><small>{u.email}</small></td>
                        <td>{u.role.replaceAll("_", " ")}</td>
                        <td>{u.emailVerified ? "Verified" : "Unverified"}</td>
                        <td>{u.twoFactorEnabled ? "Enabled" : "Off"}</td>
                        <td>{u.bookings}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === "users" && canManageUsers && (
        <section className="admin-panel">
          <div className="admin-panel-heading">
            <div>
              <h2>User and staff roles</h2>
              <p>Assign permissions or permanently delete an account from the system.</p>
            </div>
          </div>
          {loading ? (
            <p className="admin-empty">Loading users...</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Verification</th>
                    <th>2FA</th>
                    <th>Bookings</th>
                    <th>Role</th>
                    <th>Delete</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.name}</strong>
                        <small>{user.email}</small>
                      </td>
                      <td>{user.emailVerified ? "Verified" : "Unverified"}</td>
                      <td>{user.twoFactorEnabled ? "Enabled" : "Off"}</td>
                      <td>{user._count.bookings}</td>
                      <td>
                        <select
                          className="admin-role-select"
                          value={user.role}
                          disabled={updating === user.id}
                          onChange={(event) => void changeRole(user.id, event.target.value)}
                        >
                          {roles.map((userRole) => (
                            <option key={userRole} value={userRole}>
                              {userRole.replaceAll("_", " ")}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="admin-action admin-danger"
                          disabled={updating === user.id}
                          onClick={() => void deleteUser(user)}
                        >
                          {updating === user.id ? "Working..." : "Delete user"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === "system" && (
        <div className="admin-system-stack">
          <section className="admin-panel">
            <div className="admin-panel-heading">
              <div>
                <h2>Current System State</h2>
                <p>Live database health, record counts, and security integration status.</p>
              </div>
              {systemState && (
                <button type="button" className="admin-action" onClick={downloadConfigJson}>
                  Download State JSON
                </button>
              )}
            </div>

            {!systemState ? (
              <p className="admin-empty">
                System state tables are not initialized yet. Run Prisma migrations to enable backups &amp; restore points.
              </p>
            ) : (
              <>
                <div className="admin-metrics">
                  <Metric label="Database" value={systemState.database.connected ? `Connected (${systemState.database.latencyMs}ms)` : "Disconnected"} />
                  <Metric label="Users / Bookings" value={`${systemState.counts.users} / ${systemState.counts.bookings}`} />
                  <Metric label="Payments / Tickets" value={`${systemState.counts.payments} / ${systemState.counts.tickets}`} />
                  <Metric label="Active Sessions" value={systemState.counts.activeSessions} />
                  <Metric label="2FA Enrolled" value={systemState.counts.twoFactorAccounts} />
                  <Metric label="Node / Uptime" value={`${systemState.runtime.nodeVersion} · ${systemState.runtime.uptimeSeconds}s`} />
                </div>

                <div className="admin-pill-row">
                  {Object.entries(systemState.runtime.integrations).map(([key, enabled]) => (
                    <span key={key} className="admin-pill">
                      {key}: <strong>{enabled ? "Active" : "Not set"}</strong>
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>

          {canManageUsers && configForm && (
            <section className="admin-panel">
              <div className="admin-panel-heading">
                <div>
                  <h2>Active System Configuration</h2>
                  <p>Changes here affect configuration only — user, booking, and payment records remain untouched.</p>
                </div>
              </div>
              <form className="admin-config-form" onSubmit={saveConfig}>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={configForm.allowPublicRegistration}
                    onChange={(e) => setConfigForm({ ...configForm, allowPublicRegistration: e.target.checked })}
                  />
                  <span>Allow public passenger registration</span>
                </label>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={configForm.enforceDictionaryCheck}
                    onChange={(e) => setConfigForm({ ...configForm, enforceDictionaryCheck: e.target.checked })}
                  />
                  <span>Enforce dictionary-attack password check</span>
                </label>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={configForm.requireStaffTwoFactor}
                    onChange={(e) => setConfigForm({ ...configForm, requireStaffTwoFactor: e.target.checked })}
                  />
                  <span>Require staff 2FA policy flag</span>
                </label>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={configForm.maintenanceMode}
                    onChange={(e) => setConfigForm({ ...configForm, maintenanceMode: e.target.checked })}
                  />
                  <span>Maintenance mode</span>
                </label>

                <div className="admin-config-grid">
                  <label className="admin-filter">
                    <span>BOOKING EXPIRY (MINUTES)</span>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={configForm.bookingExpiryMinutes}
                      onChange={(e) =>
                        setConfigForm({ ...configForm, bookingExpiryMinutes: Number(e.target.value) || 30 })
                      }
                    />
                  </label>
                  <label className="admin-filter">
                    <span>MAX LOGIN ATTEMPTS / MIN</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={configForm.maxLoginAttemptsPerMin}
                      onChange={(e) =>
                        setConfigForm({ ...configForm, maxLoginAttemptsPerMin: Number(e.target.value) || 5 })
                      }
                    />
                  </label>
                  <label className="admin-filter">
                    <span>SUPPORT EMAIL</span>
                    <input
                      type="email"
                      value={configForm.supportEmail}
                      onChange={(e) => setConfigForm({ ...configForm, supportEmail: e.target.value })}
                    />
                  </label>
                  <label className="admin-filter">
                    <span>ANNOUNCEMENT BANNER</span>
                    <input
                      type="text"
                      maxLength={280}
                      value={configForm.announcementBanner}
                      onChange={(e) => setConfigForm({ ...configForm, announcementBanner: e.target.value })}
                    />
                  </label>
                </div>

                <button type="submit" className="admin-action" disabled={updating === "save-config"}>
                  {updating === "save-config" ? "Saving..." : "Save Configuration"}
                </button>
              </form>
            </section>
          )}

          {canManageUsers && systemState && (
            <section className="admin-panel">
              <div className="admin-panel-heading">
                <div>
                  <h2>Configuration Backups &amp; Restore Points</h2>
                  <p>Restoring a point updates configuration only and leaves all customer/booking data unchanged.</p>
                </div>
              </div>

              <form className="admin-backup-form" onSubmit={createBackup}>
                <input
                  type="text"
                  placeholder="Restore point label (e.g. Pre-release baseline)"
                  value={backupLabel}
                  onChange={(e) => setBackupLabel(e.target.value)}
                  maxLength={100}
                />
                <input
                  type="text"
                  placeholder="Optional notes"
                  value={backupNotes}
                  onChange={(e) => setBackupNotes(e.target.value)}
                  maxLength={300}
                />
                <button type="submit" className="admin-action" disabled={updating === "backup"}>
                  {updating === "backup" ? "Saving backup..." : "Create Restore Point"}
                </button>
              </form>

              {systemState.restorePoints.length === 0 ? (
                <p className="admin-empty">No configuration restore points saved yet.</p>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Label</th>
                        <th>Created By</th>
                        <th>Created At</th>
                        <th>Snapshot Summary</th>
                        <th>Restore</th>
                      </tr>
                    </thead>
                    <tbody>
                      {systemState.restorePoints.map((point) => (
                        <tr key={point.id}>
                          <td>
                            <strong>{point.label}</strong>
                            {point.notes && <small>{point.notes}</small>}
                          </td>
                          <td>{point.createdByEmail}</td>
                          <td>{new Date(point.createdAt).toLocaleString()}</td>
                          <td>
                            <small>
                              Reg: {point.configSnapshot.allowPublicRegistration ? "On" : "Off"} · DictCheck:{" "}
                              {point.configSnapshot.enforceDictionaryCheck ? "On" : "Off"} · Expiry:{" "}
                              {point.configSnapshot.bookingExpiryMinutes}m
                            </small>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="admin-action"
                              disabled={updating === point.id}
                              onClick={() => void restoreConfig(point)}
                            >
                              {updating === point.id ? "Restoring..." : "Restore Config Only"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value?: number | string }) {
  return (
    <article className="admin-metric">
      <span>{label}</span>
      <strong>{value ?? "—"}</strong>
    </article>
  );
}
