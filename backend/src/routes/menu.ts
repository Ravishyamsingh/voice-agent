import { Hono } from "hono";
import type { MenuItem } from "@rapida/shared";
import {
  menuItemInputSchema,
  menuItemUpdateSchema,
  menuStockAdjustmentSchema,
} from "@rapida/shared";
import type { AppEnv } from "../context";
import { StoreConflictError } from "../data/store";
import { badRequest, forbidden, notFound } from "../errors";
import { readJson } from "../http";
import { newId } from "../ids";
import type { RouteDependencies } from "./context";

export function menuRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("menu:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("The menu is only available for food businesses");
    }
    const includeInactive = new URL(c.req.url).searchParams.get("includeInactive");
    const items = await deps.store.listMenuItems(tenant.id, {
      includeInactive: includeInactive === "true",
    });
    return c.json({ items });
  });

  app.post("/", deps.auth.requirePermission("menu:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("The menu is only available for food businesses");
    }
    const input = await readJson(c, menuItemInputSchema);
    const timestamp = deps.now().toISOString();
    const item: MenuItem = {
      id: newId("itm"),
      tenantId: tenant.id,
      name: input.name,
      description: input.description,
      priceCents: input.priceCents,
      availableQuantity: input.availableQuantity,
      unit: input.unit,
      category: input.category,
      pickupNote: input.pickupNote,
      deliveryNote: input.deliveryNote,
      active: input.active,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await deps.store.createMenuItem(item);
    deps.logger.info("menu.item_created", {
      tenantId: tenant.id,
      menuItemId: item.id,
    });
    return c.json({ item }, 201);
  });

  app.patch("/:id/stock", deps.auth.requirePermission("menu:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("The menu is only available for food businesses");
    }
    const existing = await deps.store.getMenuItem(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Menu item not found");
    const input = await readJson(c, menuStockAdjustmentSchema);
    try {
      const item = await deps.store.adjustMenuItemStock(tenant.id, existing.id, input.delta);
      deps.logger.info("menu.stock_adjusted", {
        tenantId: tenant.id,
        menuItemId: item.id,
        delta: input.delta,
      });
      return c.json({ item });
    } catch (error) {
      if (error instanceof StoreConflictError) {
        throw badRequest("Stock cannot go below zero");
      }
      throw error;
    }
  });

  app.patch("/:id", deps.auth.requirePermission("menu:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("The menu is only available for food businesses");
    }
    const existing = await deps.store.getMenuItem(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Menu item not found");
    const input = await readJson(c, menuItemUpdateSchema);
    const item = await deps.store.updateMenuItem(tenant.id, existing.id, input);
    deps.logger.info("menu.item_updated", {
      tenantId: tenant.id,
      menuItemId: item.id,
    });
    return c.json({ item });
  });

  return app;
}
