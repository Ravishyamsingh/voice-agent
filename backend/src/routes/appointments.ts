import { Hono } from "hono";
import type { Appointment } from "@rapida/shared";
import { appointmentCreateSchema, bookingStatusSchema, bookingsQuerySchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { badRequest, forbidden, notFound } from "../errors";
import { readJson, readQuery } from "../http";
import { newId } from "../ids";
import { checkAppointmentAvailability } from "../services/availability";
import type { RouteDependencies } from "./context";

const DAY = 86400000;

export function appointmentRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("booking:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "clinic") {
      throw badRequest("Appointments are only available for clinic workspaces");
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

    const items = await deps.store.listAppointments(tenant.id, {
      from,
      to,
      limit: query.limit,
    });
    return c.json({ items });
  });

  app.post("/", deps.auth.requirePermission("booking:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "clinic") {
      throw badRequest("Appointments are only available for clinic workspaces");
    }

    const input = await readJson(c, appointmentCreateSchema);
    const now = deps.now();
    const startsAt = new Date(input.startsAt);
    if (startsAt.getTime() < now.getTime() - 5 * 60000) {
      throw badRequest("Choose a start time in the future");
    }
    if (startsAt.getTime() > now.getTime() + 365 * DAY) {
      throw badRequest("Appointments can be scheduled up to one year ahead");
    }

    const provider = input.providerId
      ? await deps.store.getProvider(tenant.id, input.providerId)
      : null;
    if (input.providerId && !provider) throw notFound("Clinician not found");
    const agent = (await deps.store.listAgents(tenant.id))[0];
    if (!agent) throw badRequest("This workspace has no receptionist configured");
    const availability = await checkAppointmentAvailability({
      store: deps.store,
      tenant,
      agent,
      provider,
      startsAt,
      durationMinutes: input.durationMinutes,
      now,
    });
    if (!availability.available) throw badRequest(availability.reason);

    const timestamp = now.toISOString();
    const appointment: Appointment = {
      id: newId("apt"),
      tenantId: tenant.id,
      callId: null,
      providerId: provider?.id ?? null,
      providerName: provider?.name ?? null,
      patientName: input.patientName,
      patientPhone: input.patientPhone,
      startsAt: startsAt.toISOString(),
      durationMinutes: input.durationMinutes,
      reason: input.reason ?? "",
      status: input.status ?? "confirmed",
      source: "dashboard",
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await deps.store.createAppointment(appointment);
    await deps.store.addTenantUsage(tenant.id, { bookings: 1 });
    deps.logger.info("appointment.created", {
      tenantId: tenant.id,
      appointmentId: appointment.id,
    });
    return c.json({ item: appointment }, 201);
  });

  app.patch("/:id", deps.auth.requirePermission("booking:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "clinic") {
      throw badRequest("Appointments are only available for clinic workspaces");
    }

    const existing = await deps.store.getAppointment(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Appointment not found");
    const input = await readJson(c, bookingStatusSchema);
    const appointment = await deps.store.updateAppointment(tenant.id, existing.id, {
      status: input.status,
    });

    deps.logger.info("appointment.status_changed", {
      tenantId: tenant.id,
      appointmentId: appointment.id,
      status: appointment.status,
    });
    return c.json({ item: appointment });
  });

  return app;
}
