import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { LlmCompletionRequest } from "../src/services/llm";
import {
  CLINIC_PHONE,
  RESTAURANT_PHONE,
  createFixture,
  fakeLlm,
  NOW,
  silentLogger,
} from "./helpers";

function formBody(values: Record<string, string>): URLSearchParams {
  return new URLSearchParams(values);
}

function webhookRequest(
  app: Awaited<ReturnType<typeof createFixture>>["app"],
  path: string,
  values: Record<string, string>,
  headers: Record<string, string> = {},
) {
  return app.request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: formBody(values),
  });
}

describe("Twilio voice webhook", () => {
  it("creates a call and returns TwiML for a configured number", async () => {
    const fixture = await createFixture();
    const response = await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA123",
      From: "+14155550111",
      To: CLINIC_PHONE,
      CallStatus: "ringing",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/xml");
    const xml = await response.text();
    expect(xml).toContain("<Gather");
    expect(xml).toContain("/webhooks/twilio/turn");

    const call = await fixture.store.getCall("CA123");
    expect(call).not.toBeNull();
    expect(call?.tenantId).toBe(fixture.clinic.id);
    expect(call?.transcript).toHaveLength(1);
  });

  it("books an appointment through an LLM tool call", async () => {
    let completion = 0;
    const llm = fakeLlm(async (_request: LlmCompletionRequest) => {
      completion += 1;
      if (completion === 1) {
        return {
          content: null,
          toolCalls: [
            {
              id: "tool_1",
              name: "book_appointment",
              arguments: JSON.stringify({
                patientName: "Maya Patel",
                patientPhone: "+14155550111",
                startsAt: "2026-06-02T14:00:00.000Z",
                durationMinutes: 30,
                reason: "Annual physical",
              }),
            },
          ],
        };
      }
      return {
        content: "You're confirmed for Tuesday at ten with Dr. Chen.",
        toolCalls: [],
      };
    });
    const fixture = await createFixture({ llm });

    await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_booking",
      From: "+14155550111",
      To: CLINIC_PHONE,
    });

    const response = await webhookRequest(fixture.app, "/webhooks/twilio/turn", {
      CallSid: "CA_booking",
      From: "+14155550111",
      To: CLINIC_PHONE,
      SpeechResult: "Tuesday at ten would be great.",
    });

    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml).toContain("You&apos;re confirmed for Tuesday at ten");
    expect(xml).toContain("<Gather");

    const appointments = await fixture.store.listAppointments(fixture.clinic.id, {
      from: "2026-06-01T00:00:00.000Z",
      to: "2026-06-30T23:59:59.000Z",
      limit: 10,
    });
    expect(appointments).toHaveLength(1);
    expect(appointments[0]?.patientName).toBe("Maya Patel");
    expect(appointments[0]?.source).toBe("phone");
    expect(appointments[0]?.callId).toBe("CA_booking");

    const call = await fixture.store.getCall("CA_booking");
    expect(call?.outcome).toBe("Appointment booked for Maya Patel");
    expect(call?.bookingId).toBe(appointments[0]?.id);
    expect(call?.transcript.some((entry) => entry.role === "tool")).toBe(true);

    const tenant = await fixture.store.getTenant(fixture.clinic.id);
    expect(tenant?.usage.bookings).toBe(1);
  });

  it("takes a message and ends the call when the model asks", async () => {
    let completion = 0;
    const llm = fakeLlm(async () => {
      completion += 1;
      if (completion === 1) {
        return {
          content: null,
          toolCalls: [
            {
              id: "tool_message",
              name: "take_message",
              arguments: JSON.stringify({
                name: "Elena Rossi",
                phone: "+12065550166",
                message: "Party of 14 for a retirement dinner next Friday.",
              }),
            },
          ],
        };
      }
      if (completion === 2) {
        return {
          content: null,
          toolCalls: [
            {
              id: "tool_end",
              name: "end_call",
              arguments: JSON.stringify({ reason: "Message saved" }),
            },
          ],
        };
      }
      return {
        content: "Thank you, Elena. The events team will call you back. Goodbye.",
        toolCalls: [],
      };
    });
    const fixture = await createFixture({ llm });

    await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_message",
      From: "+12065550166",
      To: RESTAURANT_PHONE,
    });
    const response = await webhookRequest(fixture.app, "/webhooks/twilio/turn", {
      CallSid: "CA_message",
      SpeechResult: "I need a table for fourteen people.",
    });

    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml).toContain("<Hangup");
    const messages = await fixture.store.listMessages(fixture.restaurant.id);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.name).toBe("Elena Rossi");
  });

  it("uses the inbound Twilio number as the transfer caller ID", async () => {
    let completion = 0;
    const llm = fakeLlm(async () => {
      completion += 1;
      if (completion === 1) {
        return {
          content: null,
          toolCalls: [
            {
              id: "tool_transfer",
              name: "transfer_to_human",
              arguments: "{}",
            },
          ],
        };
      }
      return {
        content: "One moment, I will connect you with the team.",
        toolCalls: [],
      };
    });
    const fixture = await createFixture({ llm });
    await fixture.store.updateTenant(fixture.clinic.id, {
      phone: "+15550107777",
    });

    await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_transfer",
      From: "+14155550111",
      To: CLINIC_PHONE,
    });
    const response = await webhookRequest(fixture.app, "/webhooks/twilio/turn", {
      CallSid: "CA_transfer",
      SpeechResult: "I need to speak to someone.",
    });

    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml).toContain(`<Dial timeout="25" callerId="${CLINIC_PHONE}">`);
  });

  it("counts usage once when status callbacks repeat", async () => {
    const fixture = await createFixture();
    await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_status",
      From: "+14155550111",
      To: CLINIC_PHONE,
    });

    for (let index = 0; index < 2; index += 1) {
      const response = await webhookRequest(fixture.app, "/webhooks/twilio/status", {
        CallSid: "CA_status",
        CallStatus: "completed",
        CallDuration: "125",
      });
      expect(response.status).toBe(204);
    }

    const tenant = await fixture.store.getTenant(fixture.clinic.id);
    expect(tenant?.usage.calls).toBe(1);
    expect(tenant?.usage.minutes).toBe(3);
    const call = await fixture.store.getCall("CA_status");
    expect(call?.status).toBe("completed");
    expect(call?.durationSeconds).toBe(125);
  });

  it("does not move a call backwards when Twilio retries old statuses", async () => {
    const fixture = await createFixture();
    await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_status_order",
      From: "+14155550111",
      To: CLINIC_PHONE,
    });

    const completed = await webhookRequest(fixture.app, "/webhooks/twilio/status", {
      CallSid: "CA_status_order",
      CallStatus: "completed",
      CallDuration: "125",
    });
    expect(completed.status).toBe(204);

    const delayed = await webhookRequest(fixture.app, "/webhooks/twilio/status", {
      CallSid: "CA_status_order",
      CallStatus: "in-progress",
      CallDuration: "200",
    });
    expect(delayed.status).toBe(204);

    const call = await fixture.store.getCall("CA_status_order");
    expect(call?.status).toBe("completed");
    expect(call?.durationSeconds).toBe(200);
    const tenant = await fixture.store.getTenant(fixture.clinic.id);
    expect(tenant?.usage.calls).toBe(1);
    expect(tenant?.usage.minutes).toBe(3);
  });

  it("rejects unsigned webhooks when signature validation is enabled", async () => {
    const fixture = await createFixture({
      config: {
        TWILIO_SKIP_SIGNATURE_VALIDATION: "false",
        TWILIO_AUTH_TOKEN: "test-twilio-token",
      },
    });

    const unsigned = await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_sig",
      From: "+14155550111",
      To: CLINIC_PHONE,
    });
    expect(unsigned.status).toBe(403);

    const params: Record<string, string> = {
      CallSid: "CA_sig",
      From: "+14155550111",
      To: CLINIC_PHONE,
      CallStatus: "ringing",
    };
    const url = "http://localhost/webhooks/twilio/voice";
    const payload =
      url +
      Object.keys(params)
        .sort()
        .map((key) => `${key}${params[key]}`)
        .join("");
    const signature = createHmac("sha1", "test-twilio-token").update(payload).digest("base64");

    const signed = await webhookRequest(fixture.app, "/webhooks/twilio/voice", params, {
      "x-twilio-signature": signature,
    });
    expect(signed.status).toBe(200);
  });

  it("handles calls to numbers that are not configured", async () => {
    const fixture = await createFixture();
    const response = await webhookRequest(fixture.app, "/webhooks/twilio/voice", {
      CallSid: "CA_unknown",
      From: "+14155550111",
      To: "+15550100000",
    });
    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml).toContain("not currently configured");
  });
});

void NOW;
void silentLogger;
