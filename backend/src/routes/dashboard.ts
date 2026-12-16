import { Hono } from "hono";
import type { AppEnv } from "../context";
import { forbidden } from "../errors";
import { buildDashboard } from "../services/dashboard";
import type { RouteDependencies } from "./context";

export function dashboardRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("call:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const summary = await buildDashboard(deps.store, tenant, deps.now());
    return c.json({ summary });
  });

  return app;
}
