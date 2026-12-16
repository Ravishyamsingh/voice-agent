import { Hono } from "hono";
import type { PhoneNumber } from "@rapida/shared";
import { e164Schema, phoneNumberCreateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { StoreConflictError } from "../data/store";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { readJson } from "../http";
import type { RouteDependencies } from "./context";

export function phoneNumberRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("phone:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const items = await deps.store.listPhoneNumbers(tenant.id);
    return c.json({ items });
  });

  app.post("/", deps.auth.requirePermission("phone:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const input = await readJson(c, phoneNumberCreateSchema);

    const agent = await deps.store.getAgent(tenant.id, input.agentId);
    if (!agent) throw badRequest("Select an agent that belongs to this workspace");

    const existing = await deps.store.getPhoneNumber(input.e164);
    if (existing) throw conflict("This phone number is already assigned");

    const phone: PhoneNumber = {
      e164: input.e164,
      tenantId: tenant.id,
      agentId: input.agentId,
      label: input.label,
      provider: "twilio",
      createdAt: deps.now().toISOString(),
    };

    try {
      await deps.store.createPhoneNumber(phone);
    } catch (error) {
      if (error instanceof StoreConflictError) {
        throw conflict("This phone number is already assigned");
      }
      throw error;
    }
    if (!tenant.phone) {
      await deps.store.updateTenant(tenant.id, { phone: phone.e164 });
    }

    deps.logger.info("phone.assigned", {
      tenantId: tenant.id,
      e164: phone.e164,
      agentId: phone.agentId,
    });
    return c.json({ item: phone }, 201);
  });

  app.delete("/:e164", deps.auth.requirePermission("phone:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");

    const parsed = e164Schema.safeParse(c.req.param("e164"));
    if (!parsed.success) throw badRequest("Invalid phone number");
    const phone = await deps.store.getPhoneNumber(parsed.data);
    if (!phone || phone.tenantId !== tenant.id) throw notFound("Phone number not found");

    await deps.store.deletePhoneNumber(phone.e164);
    if (tenant.phone === phone.e164) {
      const remaining = await deps.store.listPhoneNumbers(tenant.id);
      await deps.store.updateTenant(tenant.id, {
        phone: remaining[0]?.e164 ?? null,
      });
    }
    deps.logger.info("phone.released", { tenantId: tenant.id, e164: phone.e164 });
    return c.body(null, 204);
  });

  return app;
}
