import { Hono } from "hono";
import { z } from "zod";
import type { Order, OrderItem } from "@rapida/shared";
import { ORDER_STATUSES, orderCreateSchema, orderUpdateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { badRequest, forbidden, notFound } from "../errors";
import { readJson, readQuery } from "../http";
import { newId } from "../ids";
import { StoreConflictError, StoreNotFoundError } from "../data/store";
import type { RouteDependencies } from "./context";

const orderQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function orderRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/", deps.auth.requirePermission("order:read"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("Orders are only available for food businesses");
    }
    const query = readQuery(c, orderQuerySchema);
    const items = await deps.store.listOrders(tenant.id, {
      ...(query.status ? { status: query.status } : {}),
      limit: query.limit,
    });
    return c.json({ items });
  });

  app.post("/", deps.auth.requirePermission("order:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("Orders are only available for food businesses");
    }
    const input = await readJson(c, orderCreateSchema);
    if (input.fulfillment === "delivery" && !input.address) {
      throw badRequest("A delivery address is required for delivery orders");
    }

    const menu = await deps.store.listMenuItems(tenant.id);
    const requestedQuantities = new Map<string, number>();
    for (const requested of input.items) {
      requestedQuantities.set(
        requested.menuItemId,
        (requestedQuantities.get(requested.menuItemId) ?? 0) + requested.quantity,
      );
    }

    const resolved: Array<{
      menuItemId: string;
      name: string;
      quantity: number;
      unitPriceCents: number | null;
    }> = [];
    for (const [menuItemId, quantity] of requestedQuantities) {
      const item = menu.find((entry) => entry.id === menuItemId);
      if (!item) throw badRequest("One of the selected dishes is no longer on the menu");
      if (item.availableQuantity < quantity) {
        throw badRequest(`Only ${item.availableQuantity} ${item.unit} of ${item.name} left`);
      }
      resolved.push({
        menuItemId: item.id,
        name: item.name,
        quantity,
        unitPriceCents: item.priceCents,
      });
    }

    const orderItems: OrderItem[] = resolved;
    const totalCents = orderItems.every((item) => item.unitPriceCents !== null)
      ? orderItems.reduce((sum, item) => sum + (item.unitPriceCents ?? 0) * item.quantity, 0)
      : null;

    const timestamp = deps.now().toISOString();
    const order: Order = {
      id: newId("ord"),
      tenantId: tenant.id,
      callId: null,
      orderNumber: `ORD-${Date.now().toString(36).toUpperCase()}-${newId("x").slice(-4).toUpperCase()}`,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      items: orderItems,
      totalCents,
      fulfillment: input.fulfillment,
      address: input.address ?? null,
      notes: input.notes,
      status: "confirmed",
      paymentStatus: input.paymentStatus,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    try {
      await deps.store.createOrderWithStock(
        order,
        resolved.map((entry) => ({
          menuItemId: entry.menuItemId,
          quantity: entry.quantity,
        })),
      );
    } catch (error) {
      if (error instanceof StoreConflictError || error instanceof StoreNotFoundError) {
        throw badRequest("Stock changed while placing this order. Refresh and try again.");
      }
      throw error;
    }

    await deps.store.addTenantUsage(tenant.id, { bookings: 1 });
    deps.logger.info("order.created", {
      tenantId: tenant.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
    });
    return c.json({ item: order }, 201);
  });

  app.patch("/:id", deps.auth.requirePermission("order:manage"), async (c) => {
    const tenant = c.get("auth").tenant;
    if (!tenant) throw forbidden("This account does not have a workspace");
    if (tenant.vertical !== "restaurant") {
      throw badRequest("Orders are only available for food businesses");
    }
    const existing = await deps.store.getOrder(tenant.id, c.req.param("id"));
    if (!existing) throw notFound("Order not found");
    const input = await readJson(c, orderUpdateSchema);
    if (input.status === "cancelled" && existing.status === "completed") {
      throw badRequest("A completed order cannot be cancelled");
    }
    if (
      existing.status === "cancelled" &&
      input.status !== undefined &&
      input.status !== "cancelled"
    ) {
      throw badRequest("A cancelled order cannot be reopened");
    }
    let order: Order;
    try {
      order =
        input.status === "cancelled"
          ? await deps.store.cancelOrder(tenant.id, existing.id, input)
          : await deps.store.updateOrder(tenant.id, existing.id, input, existing.status);
    } catch (error) {
      if (error instanceof StoreConflictError || error instanceof StoreNotFoundError) {
        throw badRequest(error.message);
      }
      throw error;
    }

    deps.logger.info("order.updated", {
      tenantId: tenant.id,
      orderId: order.id,
      status: order.status,
    });
    return c.json({ item: order });
  });

  return app;
}
