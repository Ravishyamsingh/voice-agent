import type { DashboardBooking, DashboardSummary, Tenant } from "@rapida/shared";
import type { Store } from "../data/store";
import { addDaysToDateKey, localDateKey, startOfLocalWeek } from "../time";

export async function buildDashboard(
  store: Store,
  tenant: Tenant,
  now: Date,
): Promise<DashboardSummary> {
  const todayKey = localDateKey(now, tenant.timezone);
  const weekStart = startOfLocalWeek(tenant.timezone, now);
  const weekCalls = await store.listCalls(tenant.id, {
    from: weekStart.toISOString(),
    limit: 500,
  });

  const callsToday = weekCalls.filter(
    (call) => localDateKey(new Date(call.startedAt), tenant.timezone) === todayKey,
  ).length;
  const callsThisWeek = weekCalls.length;
  const answered = weekCalls.filter(
    (call) => call.status === "completed" || call.status === "in_progress",
  ).length;
  const answerRate = callsThisWeek === 0 ? 0 : Math.round((answered / callsThisWeek) * 100);

  const callsByDay = Array.from({ length: 7 }, (_, index) => {
    const date = addDaysToDateKey(todayKey, index - 6);
    const count = weekCalls.filter(
      (call) => localDateKey(new Date(call.startedAt), tenant.timezone) === date,
    ).length;
    return { date, count };
  });

  const rangeStart = now.toISOString();
  const rangeEnd = new Date(now.getTime() + 7 * 86400000).toISOString();
  const [appointments, reservations, messages, orders, menuItems] = await Promise.all([
    tenant.vertical === "clinic"
      ? store.listAppointments(tenant.id, {
          from: rangeStart,
          to: rangeEnd,
          limit: 100,
        })
      : Promise.resolve([]),
    tenant.vertical === "restaurant"
      ? store.listReservations(tenant.id, {
          from: rangeStart,
          to: rangeEnd,
          limit: 100,
        })
      : Promise.resolve([]),
    store.listMessages(tenant.id, { limit: 100 }),
    tenant.vertical === "restaurant"
      ? store.listOrders(tenant.id, { limit: 100 })
      : Promise.resolve([]),
    tenant.vertical === "restaurant"
      ? store.listMenuItems(tenant.id, { includeInactive: true })
      : Promise.resolve([]),
  ]);

  const upcomingBookings: DashboardBooking[] = [
    ...appointments
      .filter((appointment) => appointment.status === "confirmed")
      .map((appointment) => ({
        id: appointment.id,
        type: "appointment" as const,
        name: appointment.patientName,
        detail: `${appointment.durationMinutes} min visit`,
        startsAt: appointment.startsAt,
        status: appointment.status,
      })),
    ...reservations
      .filter((reservation) => reservation.status === "confirmed")
      .map((reservation) => ({
        id: reservation.id,
        type: "reservation" as const,
        name: reservation.guestName,
        detail: `Party of ${reservation.partySize}`,
        startsAt: reservation.startsAt,
        status: reservation.status,
      })),
  ].sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  return {
    callsToday,
    callsThisWeek,
    answerRate,
    minutesHandled: tenant.usage.minutes,
    bookingsUpcoming: upcomingBookings.length,
    newMessages: messages.filter((message) => message.status === "new").length,
    ordersToday: orders.filter(
      (order) => localDateKey(new Date(order.createdAt), tenant.timezone) === todayKey,
    ).length,
    lowStockItems: menuItems.filter((item) => item.active && item.availableQuantity <= 3).length,
    callsByDay,
    recentCalls: weekCalls.slice(0, 6),
    upcomingBookings: upcomingBookings.slice(0, 6),
  };
}
