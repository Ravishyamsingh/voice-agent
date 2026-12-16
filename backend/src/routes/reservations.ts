import { Hono } from "hono";
import type { Reservation } from "@rapida/shared";
import { bookingStatusSchema, bookingsQuerySchema, reservationCreateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { badRequest, forbidden, notFound } from "../errors";
import { readJson, readQuery } from "../http";
import { newId } from "../ids";
import { checkReservationAvailability } from "../services/availability";
import type { RouteDependencies } from "./context";

const DAY = 86400000;

export function reservationRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("booking:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("Reservations are only available for restaurant workspaces");
    }

    const query = readQuery(c, bookingsQuerySchema);
    const now = deps.now();
    const from = query.from
      ? new Date(query.from).toISOString()
      : new Date(now.getTime() - 30 * DAY).toISOString();
    const to = query.to
      ? new Date(query.to).toISOString()
      : new Date(now.getTime() + 90 * DAY).toISOString();
    if (from >= to) throw badRequest("The start of the range must be before the end");

    const items = await deps.store.listReservations(tenant.id, {
      from,
      to,
      limit: query.limit,
    });
    return c.json({ items });
  });

  app.post("/", deps.auth.requirePermission("booking:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("Reservations are only available for restaurant workspaces");
    }

    const input = await readJson(c, reservationCreateSchema);
    const now = deps.now();
    const startsAt = new Date(input.startsAt);
    if (startsAt.getTime() < now.getTime() - 5 * 60000) {
      throw badRequest("Choose a start time in the future");
    }
    if (startsAt.getTime() > now.getTime() + 365 * DAY) {
      throw badRequest("Reservations can be scheduled up to one year ahead");
    }
    const agent = (await deps.store.listAgents(tenant.id))[0];
    if (!agent) throw badRequest("This workspace has no receptionist configured");
    const availability = checkReservationAvailability({
      tenant,
      agent,
      startsAt,
      now,
      maxDays: 365,
    });
    if (!availability.available) throw badRequest(availability.reason);

    const timestamp = now.toISOString();
    const reservation: Reservation = {
      id: newId("res"),
      tenantId: tenant.id,
      callId: null,
      guestName: input.guestName,
      guestPhone: input.guestPhone,
      startsAt: startsAt.toISOString(),
      partySize: input.partySize,
      notes: input.notes ?? "",
      status: input.status ?? "confirmed",
      source: "dashboard",
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await deps.store.createReservation(reservation);
    await deps.store.addTenantUsage(tenant.id, { bookings: 1 });
    deps.logger.info("reservation.created", {
      tenantId: tenant.id,
      reservationId: reservation.id,
    });
    return c.json({ item: reservation }, 201);
  });

  app.patch("/:id", deps.auth.requirePermission("booking:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("Reservations are only available for restaurant workspaces");
    }

    const existing = await deps.store.getReservation(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Reservation not found");
    const input = await readJson(c, bookingStatusSchema);
    const reservation = await deps.store.updateReservation(tenant.id, existing.id, {
      status: input.status,
    });

    deps.logger.info("reservation.status_changed", {
      tenantId: tenant.id,
      reservationId: reservation.id,
      status: reservation.status,
    });
    return c.json({ item: reservation });
  });

  return app;
}
