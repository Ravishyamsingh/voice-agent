import { Hono } from "hono";
import { listQuerySchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { forbidden, notFound } from "../errors";
import { readQuery } from "../http";
import type { RouteDependencies } from "./context";

export function callRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("call:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const query = readQuery(c, listQuerySchema);
    const items = await deps.store.listCalls(tenant.id, { limit: query.limit });
    return c.json({ items });
  });

  app.get("/:id", deps.auth.requirePermission("call:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const call = await deps.store.getCall(c.req.param("id"));
    if (!call || call.tenantId !== tenant.id) throw notFound("Call not found");
    return c.json({ call });
  });

  return app;
}
