import { Hono } from "hono";
import { z } from "zod";
import { MESSAGE_ROUTES, MESSAGE_STATUSES } from "@rapida/shared";
import type { AppEnv } from "../context";
import { forbidden, notFound } from "../errors";
import { readJson, readQuery } from "../http";
import type { RouteDependencies } from "./context";

const messageQuerySchema = z.object({
  status: z.enum(MESSAGE_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const messagePatchSchema = z
  .object({
    status: z.enum(MESSAGE_STATUSES).optional(),
    department: z.enum(MESSAGE_ROUTES).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

export function messageRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("message:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const query = readQuery(c, messageQuerySchema);
    const items = await deps.store.listMessages(tenant.id, {
      status: query.status,
      limit: query.limit,
    });
    return c.json({ items });
  });

  app.patch("/:id", deps.auth.requirePermission("message:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    const existing = await deps.store.getMessage(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Message not found");
    const input = await readJson(c, messagePatchSchema);
    const item = await deps.store.updateMessage(tenant.id, existing.id, input);
    return c.json({ item });
  });

  return app;
}
