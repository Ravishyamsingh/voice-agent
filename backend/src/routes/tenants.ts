import { Hono } from "hono";
import { tenantUpdateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { forbidden } from "../errors";
import { readJson } from "../http";
import type { RouteDependencies } from "./context";

export function tenantRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("tenant:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    return c.json({ tenant });
  });

  app.patch("/", deps.auth.requirePermission("tenant:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const { routing, ...input } = await readJson(c, tenantUpdateSchema);

    const updated = await deps.store.updateTenant(tenant.id, {
      ...input,
      ...(routing
        ? {
            routing: {
              admin: routing.admin === undefined ? tenant.routing.admin : routing.admin,
              handover: routing.handover === undefined ? tenant.routing.handover : routing.handover,
              supplier: routing.supplier === undefined ? tenant.routing.supplier : routing.supplier,
            },
          }
        : {}),
      ...(input.website === "" ? { website: null } : {}),
      ...(input.address === "" ? { address: null } : {}),
    });

    deps.logger.info("tenant.updated", { tenantId: tenant.id });
    return c.json({ tenant: updated });
  });

  app.get("/team", deps.auth.requirePermission("tenant:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const items = await deps.store.listUsers(tenant.id, 100);
    return c.json({ items });
  });

  return app;
}
