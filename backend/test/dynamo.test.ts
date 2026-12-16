import { describe, expect, it, vi } from "vitest";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { Order } from "@rapida/shared";
import { DynamoStore } from "../src/data/dynamo";
import { StoreNotFoundError } from "../src/data/store";
import { loadConfig } from "../src/config";

function testConfig() {
  return loadConfig({
    NODE_ENV: "test",
    AUTH_MODE: "dev",
    STORE_MODE: "dynamo",
    DEV_JWT_SECRET: "test-secret-that-is-long-enough-for-hs256",
    LOG_LEVEL: "error",
    PLATFORM_ADMIN_EMAILS: "",
    TWILIO_SKIP_SIGNATURE_VALIDATION: "true",
  });
}

function fakeClient() {
  const send = vi.fn();
  return {
    client: { send } as unknown as DynamoDBDocumentClient,
    send,
  };
}

describe("DynamoDB store command construction", () => {
  it("uses the deployed GSI name when listing tenants", async () => {
    const { client, send } = fakeClient();
    send.mockResolvedValue({ Items: [] });
    const store = new DynamoStore(testConfig(), client);

    await store.listTenants();

    expect(send.mock.calls[0]?.[0].input.IndexName).toBe("GSI1");
  });

  it("increments usage counters with SET document paths", async () => {
    const { client, send } = fakeClient();
    send.mockResolvedValue({});
    const store = new DynamoStore(testConfig(), client);

    await store.addTenantUsage("ten_demo", {
      calls: 1,
      minutes: 3,
      bookings: 2,
    });

    const input = send.mock.calls[0]?.[0].input as {
      UpdateExpression: string;
      ExpressionAttributeValues: Record<string, unknown>;
    };
    expect(input.UpdateExpression).toContain("SET #usage.#calls = #usage.#calls + :calls");
    expect(input.UpdateExpression).not.toContain("ADD #usage");
    expect(input.ExpressionAttributeValues).toMatchObject({
      ":calls": 1,
      ":minutes": 3,
      ":bookings": 2,
    });
  });

  it("keeps stock updates in DynamoDB's SET then ADD clause order", async () => {
    const { client, send } = fakeClient();
    send.mockResolvedValue({ Attributes: {} });
    const store = new DynamoStore(testConfig(), client);

    await store.adjustMenuItemStock("ten_demo", "itm_demo", -2);

    const input = send.mock.calls[0]?.[0].input as {
      UpdateExpression: string;
    };
    expect(input.UpdateExpression).toBe("SET updatedAt = :now ADD availableQuantity :delta");
  });

  it("uses a transaction when creating an order with stock", async () => {
    const { client, send } = fakeClient();
    send.mockResolvedValue({});
    const store = new DynamoStore(testConfig(), client);
    const order: Order = {
      id: "ord_demo",
      tenantId: "ten_demo",
      callId: null,
      orderNumber: "ORD-DEMO",
      customerName: "Demo Customer",
      customerPhone: "+14155550111",
      items: [{ menuItemId: "itm_demo", name: "Demo Dish", quantity: 2, unitPriceCents: 1000 }],
      totalCents: 2000,
      fulfillment: "pickup",
      address: null,
      notes: "",
      status: "confirmed",
      paymentStatus: "unpaid",
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-01T12:00:00.000Z",
    };

    await store.createOrderWithStock(order, [{ menuItemId: "itm_demo", quantity: 2 }]);

    const input = send.mock.calls[0]?.[0].input as {
      TransactItems: Array<{
        Put?: unknown;
        Update?: { ConditionExpression?: string };
      }>;
    };
    expect(input.TransactItems).toHaveLength(2);
    expect(input.TransactItems[0]?.Put).toBeDefined();
    expect(input.TransactItems[1]?.Update?.ConditionExpression).toContain(
      "availableQuantity >= :needed",
    );
  });

  it("maps a missing tenant condition to the store error used by memory storage", async () => {
    const { client, send } = fakeClient();
    send.mockRejectedValue({ name: "ConditionalCheckFailedException" });
    const store = new DynamoStore(testConfig(), client);

    await expect(store.addTenantUsage("missing", { calls: 1 })).rejects.toBeInstanceOf(
      StoreNotFoundError,
    );
  });
});
