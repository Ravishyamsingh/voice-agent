import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { MenuItem } from "@rapida/shared";
import { verifySarvamSignature } from "../src/voice/sarvam";
import { bearer, createFixture, NOW } from "./helpers";

const TOOL_SECRET = "sarvam-tool-secret-for-tests-123456";
const WEBHOOK_SECRET = "sarvam-webhook-secret-for-tests-654321";

function toolRequest(
  app: Awaited<ReturnType<typeof createFixture>>["app"],
  path: string,
  body: unknown,
  options: { secret?: string | null; rawBody?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...options.headers,
  };
  if (options.secret !== null) {
    headers["x-sarvam-tool-secret"] = options.secret ?? TOOL_SECRET;
  }
  return app.request(`http://localhost${path}`, {
    method: "POST",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

function signWebhook(rawBody: string, timestamp: string, secret = WEBHOOK_SECRET, prefix = true) {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return prefix ? `sha256=${digest}` : digest;
}

function webhookRequest(
  app: Awaited<ReturnType<typeof createFixture>>["app"],
  tenantId: string,
  rawBody: string,
  options: {
    timestamp?: string;
    signature?: string | null;
    secret?: string;
    prefix?: boolean;
  } = {},
) {
  const timestamp = options.timestamp ?? String(Math.floor(NOW.getTime() / 1000));
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "sarvam-timestamp": timestamp,
  };
  if (options.signature !== null) {
    headers["sarvam-signature"] =
      options.signature ??
      signWebhook(rawBody, timestamp, options.secret ?? WEBHOOK_SECRET, options.prefix ?? true);
  }
  return app.request(
    `http://localhost/webhooks/sarvam/${tenantId}/call-completed`,
    {
      method: "POST",
      headers,
      body: rawBody,
    },
  );
}

describe("verifySarvamSignature", () => {
  const rawBody = JSON.stringify({ interaction_id: "int_1" });
  const timestamp = String(Math.floor(NOW.getTime() / 1000));

  it("accepts sha256-prefixed and raw hex signatures", () => {
    const hex = signWebhook(rawBody, timestamp, WEBHOOK_SECRET, false);
    expect(
      verifySarvamSignature({
        secret: WEBHOOK_SECRET,
        signature: `sha256=${hex}`,
        timestamp,
        rawBody,
        nowMs: NOW.getTime(),
      }).valid,
    ).toBe(true);
    expect(
      verifySarvamSignature({
        secret: WEBHOOK_SECRET,
        signature: hex,
        timestamp,
        rawBody,
        nowMs: NOW.getTime(),
      }).valid,
    ).toBe(true);
  });

  it("rejects missing, stale, and tampered signatures", () => {
    expect(
      verifySarvamSignature({
        secret: WEBHOOK_SECRET,
        signature: undefined,
        timestamp,
        rawBody,
        nowMs: NOW.getTime(),
      }),
    ).toMatchObject({ valid: false, reason: "missing" });

    expect(
      verifySarvamSignature({
        secret: WEBHOOK_SECRET,
        signature: signWebhook(rawBody, timestamp),
        timestamp,
        rawBody,
        nowMs: NOW.getTime() + 301_000,
      }),
    ).toMatchObject({ valid: false, reason: "stale" });

    expect(
      verifySarvamSignature({
        secret: WEBHOOK_SECRET,
        signature: signWebhook(`${rawBody} `, timestamp),
        timestamp,
        rawBody,
        nowMs: NOW.getTime(),
      }),
    ).toMatchObject({ valid: false, reason: "invalid" });
  });
});

describe("Sarvam HTTPS tools", () => {
  it("requires the tool secret and keeps tenants isolated", async () => {
    const fixture = await createFixture({
      config: {
        SARVAM_TOOL_SECRET: TOOL_SECRET,
        SARVAM_TOOL_SECRETS: JSON.stringify({ ten_restaurant: "restaurant-only-secret" }),
      },
    });

    const noSecret = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_clinic/tools/check_availability",
      {
        interaction_id: "int_auth",
        arguments: { startsAt: "2026-06-02T14:00:00.000Z" },
      },
      { secret: null },
    );
    expect(noSecret.status).toBe(401);

    const wrongSecret = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_clinic/tools/check_availability",
      { interaction_id: "int_auth" },
      { secret: "wrong-secret" },
    );
    expect(wrongSecret.status).toBe(401);

    const crossTenantSecret = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_clinic/tools/check_availability",
      { interaction_id: "int_auth" },
      { secret: "restaurant-only-secret" },
    );
    expect(crossTenantSecret.status).toBe(401);

    const unknownTenant = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_missing/tools/check_availability",
      { interaction_id: "int_auth" },
    );
    expect(unknownTenant.status).toBe(404);

    const ok = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_clinic/tools/check_availability",
      {
        interaction_id: "int_auth",
        user_phone_number: "+14155550111",
        arguments: { startsAt: "2026-06-02T14:00:00.000Z", duration_minutes: "30" },
      },
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { success: boolean; content: string; call_id: string };
    expect(body.success).toBe(true);
    expect(body.content).toContain("Available");
    expect(body.call_id).toBe("int_auth");

    const call = await fixture.store.getCall("int_auth");
    expect(call?.tenantId).toBe("ten_clinic");
    expect(call?.from).toBe("+14155550111");
    expect(call?.transcript.some((entry) => entry.role === "tool")).toBe(true);

    // Generic path accepts ?tenantId=... and Bearer auth.
    const generic = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/tools/check_availability?tenantId=ten_clinic",
      { interactionId: "int_generic", startsAt: "2026-06-02T14:00:00.000Z" },
      { secret: null, headers: bearer(TOOL_SECRET) },
    );
    expect(generic.status).toBe(200);
    expect(((await generic.json()) as { success: boolean }).success).toBe(true);
    expect((await fixture.store.getCall("int_generic"))?.tenantId).toBe("ten_clinic");
  });

  it("books an appointment from a flexible Sarvam payload and prevents cross-tenant overwrite", async () => {
    const fixture = await createFixture({ config: { SARVAM_TOOL_SECRET: TOOL_SECRET } });

    const response = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_clinic/tools/book_appointment",
      {
        interaction_id: "sarvam_call_1",
        user_phone_number: "+91 98765 43210",
        arguments: JSON.stringify({
          patient_name: "Maya Patel",
          starts_at: "2026-06-02T14:00:00.000Z",
          duration_minutes: "30",
          reason: "Annual physical",
        }),
      },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      success: boolean;
      content: string;
      bookingId: string;
      booking_id: string;
    };
    expect(body.success).toBe(true);
    expect(body.content).toContain("Success: appointment confirmed");
    expect(body.bookingId).toMatch(/^apt_/);
    expect(body.booking_id).toBe(body.bookingId);

    const appointments = await fixture.store.listAppointments("ten_clinic", { limit: 10 });
    expect(appointments).toHaveLength(1);
    expect(appointments[0]).toMatchObject({
      patientName: "Maya Patel",
      patientPhone: "+919876543210",
      callId: "sarvam_call_1",
      source: "phone",
      durationMinutes: 30,
      reason: "Annual physical",
    });
    expect(appointments[0]?.id).toBe(body.bookingId);

    const call = await fixture.store.getCall("sarvam_call_1");
    expect(call).toMatchObject({
      tenantId: "ten_clinic",
      agentId: fixture.clinicAgent.id,
      from: "+919876543210",
      status: "in_progress",
      outcome: "Appointment booked for Maya Patel",
      bookingId: body.bookingId,
    });
    expect(call?.transcript[0]?.role).toBe("tool");
    expect((await fixture.store.getTenant("ten_clinic"))?.usage.bookings).toBe(1);

    const hijack = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_restaurant/tools/book_reservation",
      {
        interaction_id: "sarvam_call_1",
        guestName: "Intruder",
        startsAt: "2026-06-02T20:00:00.000Z",
        partySize: 2,
      },
    );
    expect(hijack.status).toBe(409);
    expect((await fixture.store.getCall("sarvam_call_1"))?.tenantId).toBe("ten_clinic");
    expect(await fixture.store.listReservations("ten_restaurant", { limit: 10 })).toHaveLength(0);
  });

  it("places a restaurant order and takes a form-encoded message", async () => {
    const fixture = await createFixture({ config: { SARVAM_TOOL_SECRET: TOOL_SECRET } });
    const menuItem: MenuItem = {
      id: "mit_paneer",
      tenantId: "ten_restaurant",
      name: "Paneer Tikka",
      description: "Char-grilled cottage cheese",
      priceCents: 25000,
      availableQuantity: 5,
      unit: "plate",
      category: "Starters",
      pickupNote: null,
      deliveryNote: null,
      active: true,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    };
    await fixture.store.createMenuItem(menuItem);

    const orderResponse = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_restaurant/tools/place_order",
      {
        interaction_id: "sarvam_call_2",
        user_phone_number: "+91 98765 43210",
        customer_name: "Arjun Mehta",
        items: [{ item: "Paneer Tikka", qty: "2" }],
        fulfillment: "takeaway",
      },
    );
    expect(orderResponse.status).toBe(200);
    const orderBody = (await orderResponse.json()) as {
      success: boolean;
      order_id: string;
      content: string;
    };
    expect(orderBody.success).toBe(true);
    expect(orderBody.order_id).toMatch(/^ord_/);
    expect(orderBody.content).toContain("Success: order");

    const orders = await fixture.store.listOrders("ten_restaurant", { limit: 10 });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      id: orderBody.order_id,
      callId: "sarvam_call_2",
      customerName: "Arjun Mehta",
      customerPhone: "+919876543210",
      fulfillment: "pickup",
      status: "confirmed",
    });
    expect(orders[0]?.items[0]).toMatchObject({
      name: "Paneer Tikka",
      quantity: 2,
      unitPriceCents: 25000,
    });
    expect((await fixture.store.getMenuItem("ten_restaurant", "mit_paneer"))?.availableQuantity).toBe(3);

    const formBody = new URLSearchParams({
      interaction_id: "sarvam_call_2",
      caller_name: "Sara Khan",
      message: "Please call about an invoice for last week.",
      department: "billing",
    });
    const messageResponse = await fixture.app.request(
      "http://localhost/webhooks/sarvam/ten_restaurant/tools/take_message",
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-sarvam-tool-secret": TOOL_SECRET,
        },
        body: formBody,
      },
    );
    expect(messageResponse.status).toBe(200);
    const messageBody = (await messageResponse.json()) as {
      success: boolean;
      message_id: string;
      content: string;
    };
    expect(messageBody.success).toBe(true);
    expect(messageBody.message_id).toMatch(/^msg_/);

    const messages = await fixture.store.listMessages("ten_restaurant", { limit: 10 });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: messageBody.message_id,
      callId: "sarvam_call_2",
      name: "Sara Khan",
      phone: "+919876543210",
      department: "admin",
      status: "new",
    });
  });
});

describe("Sarvam post-call webhook", () => {
  it("verifies signatures, finalizes the call, and records usage once", async () => {
    const fixture = await createFixture({ config: { SARVAM_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    const payload = {
      app_id: "app_1",
      app_version: 1,
      deployment_id: "dep_1",
      interaction_id: "sarvam_call_wh",
      user_phone_number: "+919876543210",
      agent_phone_number: "+911234567890",
      duration: 95,
      start_datetime: "2026-06-01T13:58:00.000Z",
      end_datetime: "2026-06-01T13:59:35.000Z",
      interaction_transcript: [
        { role: "agent", en_text: "Hello, how can I help?" },
        { role: "user", en_text: "I need an appointment tomorrow." },
        { role: "agent", en_text: "Sure, booked." },
      ],
      final_agent_variables: { outcome: "Appointment booked via Sarvam" },
      metadata: {},
    };
    const rawBody = JSON.stringify(payload);

    const unsigned = await webhookRequest(fixture.app, "ten_clinic", rawBody, {
      signature: null,
    });
    expect(unsigned.status).toBe(403);

    const wrongSecret = await webhookRequest(fixture.app, "ten_clinic", rawBody, {
      secret: "wrong-webhook-secret",
    });
    expect(wrongSecret.status).toBe(403);

    const stale = await webhookRequest(fixture.app, "ten_clinic", rawBody, {
      timestamp: String(Math.floor(NOW.getTime() / 1000) - 600),
    });
    expect(stale.status).toBe(403);
    expect(await fixture.store.getCall("sarvam_call_wh")).toBeNull();

    const ok = await webhookRequest(fixture.app, "ten_clinic", rawBody);
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { ok: boolean; duplicate: boolean; callId: string };
    expect(okBody).toMatchObject({
      ok: true,
      duplicate: false,
      callId: "sarvam_call_wh",
    });

    const call = await fixture.store.getCall("sarvam_call_wh");
    expect(call).toMatchObject({
      tenantId: "ten_clinic",
      agentId: fixture.clinicAgent.id,
      status: "completed",
      from: "+919876543210",
      to: "+911234567890",
      durationSeconds: 95,
      outcome: "Appointment booked via Sarvam",
    });
    expect(call?.startedAt).toBe("2026-06-01T13:58:00.000Z");
    expect(call?.endedAt).toBe("2026-06-01T13:59:35.000Z");
    expect(call?.transcript.map((entry) => entry.role)).toEqual([
      "assistant",
      "caller",
      "assistant",
    ]);
    expect(call?.transcript[0]?.text).toBe("Hello, how can I help?");

    let tenant = await fixture.store.getTenant("ten_clinic");
    expect(tenant?.usage).toMatchObject({ calls: 1, minutes: 2, bookings: 0 });

    // Replaying the same post-call webhook (raw hex signature) is idempotent.
    const replay = await webhookRequest(fixture.app, "ten_clinic", rawBody, { prefix: false });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { duplicate: boolean }).duplicate).toBe(true);
    tenant = await fixture.store.getTenant("ten_clinic");
    expect(tenant?.usage).toMatchObject({ calls: 1, minutes: 2 });

    // The same interaction cannot be finalized into another tenant.
    const crossTenant = await webhookRequest(fixture.app, "ten_restaurant", rawBody);
    expect(crossTenant.status).toBe(409);
    expect((await fixture.store.getCall("sarvam_call_wh"))?.tenantId).toBe("ten_clinic");
  });

  it("finalizes a tool-created call while keeping its booking and avoiding double usage", async () => {
    const fixture = await createFixture({
      config: { SARVAM_TOOL_SECRET: TOOL_SECRET, SARVAM_WEBHOOK_SECRET: WEBHOOK_SECRET },
    });

    const toolResponse = await toolRequest(
      fixture.app,
      "/webhooks/sarvam/ten_clinic/tools/book_appointment",
      {
        interaction_id: "sarvam_call_e2e",
        user_phone_number: "+919876543210",
        arguments: {
          patientName: "Maya Patel",
          startsAt: "2026-06-02T14:00:00.000Z",
          durationMinutes: 30,
          reason: "Annual physical",
        },
      },
    );
    expect(toolResponse.status).toBe(200);
    const toolBody = (await toolResponse.json()) as { success: boolean; bookingId: string };
    expect(toolBody.success).toBe(true);

    const rawBody = JSON.stringify({
      interaction_id: "sarvam_call_e2e",
      user_phone_number: "+919876543210",
      agent_phone_number: "+911234567890",
      duration: 61,
      start_datetime: "2026-06-01T13:59:00.000Z",
      end_datetime: "2026-06-01T14:00:01.000Z",
      interaction_transcript: [
        { role: "agent", en_text: "Hello, how can I help?" },
        { role: "user", en_text: "Book me for tomorrow at ten." },
      ],
      final_agent_variables: { bookingId: toolBody.bookingId },
      metadata: { tenant: "ten_clinic" },
    });
    const response = await webhookRequest(fixture.app, "ten_clinic", rawBody);
    expect(response.status).toBe(200);

    const call = await fixture.store.getCall("sarvam_call_e2e");
    expect(call).toMatchObject({
      tenantId: "ten_clinic",
      status: "completed",
      durationSeconds: 61,
      outcome: "Appointment booked for Maya Patel",
      bookingId: toolBody.bookingId,
    });
    expect(call?.transcript).toHaveLength(2);
    expect((await fixture.store.getTenant("ten_clinic"))?.usage).toMatchObject({
      calls: 1,
      minutes: 2,
      bookings: 1,
    });
  });
});

describe("Sarvam manifest API", () => {
  it("requires authentication and returns tenant-specific endpoints", async () => {
    const fixture = await createFixture({ config: { SARVAM_TOOL_SECRET: TOOL_SECRET } });

    const unauthorized = await fixture.app.request("/api/sarvam/manifest");
    expect(unauthorized.status).toBe(401);

    const response = await fixture.app.request("/api/sarvam/manifest", {
      headers: bearer(fixture.tokens.clinicOwner),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      tenantId: string;
      configured: { toolSecret: boolean; webhookSigningSecret: boolean };
      endpoints: { toolUrlTemplate: string; postCallWebhookUrl: string };
      tools: Array<{ name: string }>;
    };
    expect(body.tenantId).toBe("ten_clinic");
    expect(body.configured.toolSecret).toBe(true);
    expect(body.configured.webhookSigningSecret).toBe(false);
    expect(body.endpoints.toolUrlTemplate).toBe(
      "http://localhost:3001/webhooks/sarvam/ten_clinic/tools/{toolName}",
    );
    expect(body.endpoints.postCallWebhookUrl).toBe(
      "http://localhost:3001/webhooks/sarvam/ten_clinic/call-completed",
    );
    expect(body.tools.map((tool) => tool.name)).toContain("book_appointment");
  });
});
