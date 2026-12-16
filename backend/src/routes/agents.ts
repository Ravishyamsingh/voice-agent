import { Hono } from "hono";
import { agentUpdateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { forbidden, notFound } from "../errors";
import { readJson } from "../http";
import type { RouteDependencies } from "./context";

export function agentRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("agent:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const items = await deps.store.listAgents(tenant.id);
    return c.json({ items });
  });

  app.get("/:id", deps.auth.requirePermission("agent:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const agent = await deps.store.getAgent(tenant.id, c.req.param("id"));
    if (!agent) throw notFound("Agent not found");
    return c.json({ agent });
  });

  app.patch("/:id", deps.auth.requirePermission("agent:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const agentId = c.req.param("id");
    const existing = await deps.store.getAgent(tenant.id, agentId);
    if (!existing) throw notFound("Agent not found");

    const input = await readJson(c, agentUpdateSchema);
    const agent = await deps.store.updateAgent(tenant.id, agentId, input);
    deps.logger.info("agent.updated", { tenantId: tenant.id, agentId });
    return c.json({ agent });
  });

  return app;
}
