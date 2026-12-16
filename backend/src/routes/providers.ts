import { Hono } from "hono";
import type { Provider } from "@rapida/shared";
import { DEFAULT_BUSINESS_HOURS, providerCreateSchema, providerUpdateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { badRequest, forbidden, notFound } from "../errors";
import { readJson } from "../http";
import { newId } from "../ids";
import type { RouteDependencies } from "./context";

export function providerRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("provider:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "clinic") {
      throw badRequest("Clinicians are only available for clinic workspaces");
    }
    const items = await deps.store.listProviders(tenant.id);
    return c.json({ items });
  });

  app.post("/", deps.auth.requirePermission("provider:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "clinic") {
      throw badRequest("Clinicians are only available for clinic workspaces");
    }
    const input = await readJson(c, providerCreateSchema);
    const timestamp = deps.now().toISOString();
    const provider: Provider = {
      id: newId("prv"),
      tenantId: tenant.id,
      name: input.name,
      specialty: input.specialty,
      slotMinutes: input.slotMinutes,
      workingHours: input.workingHours ?? structuredClone(DEFAULT_BUSINESS_HOURS),
      active: input.active,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await deps.store.createProvider(provider);
    deps.logger.info("provider.created", {
      tenantId: tenant.id,
      providerId: provider.id,
    });
    return c.json({ item: provider }, 201);
  });

  app.patch("/:id", deps.auth.requirePermission("provider:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "clinic") {
      throw badRequest("Clinicians are only available for clinic workspaces");
    }
    const existing = await deps.store.getProvider(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Clinician not found");
    const input = await readJson(c, providerUpdateSchema);
    const provider = await deps.store.updateProvider(tenant.id, existing.id, input);
    deps.logger.info("provider.updated", {
      tenantId: tenant.id,
      providerId: provider.id,
    });
    return c.json({ item: provider });
  });

  return app;
}
