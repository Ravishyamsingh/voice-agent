import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Agent, Call, CallStatus, Tenant, TranscriptMessage } from "@rapida/shared";
import type { Logger } from "../logger";
import { StoreConflictError, type CallPatch, type Store } from "../data/store";
import { redactSensitiveText } from "./privacy";
import { VoiceToolbox, type ToolOutcome } from "./tools";

export const SARVAM_WEBHOOK_TOLERANCE_SECONDS = 300;
export const SARVAM_TOOL_HEADER = "x-sarvam-tool-secret";

const TERMINAL_STATUSES = new Set<CallStatus>(["completed", "failed", "no_answer", "busy"]);

const NESTED_LAYER_KEYS = new Set([
  "arguments",
  "args",
  "parameters",
  "params",
  "input",
  "toolArgs",
  "toolInput",
  "toolArguments",
  "toolCall",
  "data",
  "payload",
  "body",
  "event",
  "request",
  "callContext",
  "context",
  "variables",
  "metadata",
  "finalAgentVariables",
  "outputAgentVariables",
  "finalVariables",
  "agentVariables",
]);

const KNOWN_TOOLS = new Set([
  "check_menu",
  "place_order",
  "check_availability",
  "book_appointment",
  "book_reservation",
  "take_message",
  "end_call",
  "transfer_to_human",
]);

const TOOL_ALIASES: Record<string, string> = {
  check_menu: "check_menu",
  get_menu: "check_menu",
  menu: "check_menu",
  checkmenu: "check_menu",
  place_order: "place_order",
  create_order: "place_order",
  order_food: "place_order",
  placeorder: "place_order",
  check_availability: "check_availability",
  get_availability: "check_availability",
  availability: "check_availability",
  checkavailability: "check_availability",
  book_appointment: "book_appointment",
  create_appointment: "book_appointment",
  schedule_appointment: "book_appointment",
  bookappointment: "book_appointment",
  book_reservation: "book_reservation",
  book_table: "book_reservation",
  reserve_table: "book_reservation",
  bookreservation: "book_reservation",
  take_message: "take_message",
  save_message: "take_message",
  callback_request: "take_message",
  takemessage: "take_message",
  end_call: "end_call",
  hang_up: "end_call",
  hangup: "end_call",
  endcall: "end_call",
  transfer_to_human: "transfer_to_human",
  transfer: "transfer_to_human",
};

export interface SarvamToolManifestEntry {
  name: string;
  title: string;
  description: string;
  requiredFields: string[];
  optionalFields: string[];
  exampleArguments: Record<string, unknown>;
}

export const SARVAM_TOOL_MANIFEST: SarvamToolManifestEntry[] = [
  {
    name: "check_availability",
    title: "Check availability",
    description:
      "Check whether an appointment (clinic) or table reservation (restaurant) is available for a requested start time.",
    requiredFields: ["startsAt"],
    optionalFields: ["durationMinutes", "partySize", "providerName"],
    exampleArguments: { startsAt: "2026-06-02T10:00:00+05:30", durationMinutes: 30 },
  },
  {
    name: "book_appointment",
    title: "Book appointment",
    description:
      "Book a clinic appointment after check_availability returns available. Call only after the caller agrees to a specific time.",
    requiredFields: ["patientName", "startsAt"],
    optionalFields: ["patientPhone", "durationMinutes", "reason", "providerName"],
    exampleArguments: {
      patientName: "Maya Patel",
      startsAt: "2026-06-02T10:00:00+05:30",
      durationMinutes: 30,
      reason: "General consultation",
    },
  },
  {
    name: "book_reservation",
    title: "Book table reservation",
    description:
      "Book a restaurant table after check_availability returns available. Call only after the guest agrees to a specific time.",
    requiredFields: ["guestName", "startsAt", "partySize"],
    optionalFields: ["guestPhone", "notes"],
    exampleArguments: {
      guestName: "Arjun Mehta",
      startsAt: "2026-06-02T20:00:00+05:30",
      partySize: 4,
      notes: "Window table if possible",
    },
  },
  {
    name: "check_menu",
    title: "Check menu",
    description:
      "Read the live menu with prices and remaining stock. Call before quoting any dish, price, or availability.",
    requiredFields: [],
    optionalFields: ["query"],
    exampleArguments: { query: "biryani" },
  },
  {
    name: "place_order",
    title: "Place order",
    description:
      "Place a pickup or delivery order after reading the complete order and total back to the caller.",
    requiredFields: ["customerName", "items", "fulfillment"],
    optionalFields: ["customerPhone", "address", "notes"],
    exampleArguments: {
      customerName: "Arjun Mehta",
      items: [{ name: "Paneer Tikka", quantity: 1 }],
      fulfillment: "pickup",
    },
  },
  {
    name: "take_message",
    title: "Take a message",
    description:
      "Save a callback request when an answer needs confirmation or a team must follow up. Do not promise a callback time.",
    requiredFields: ["name", "message"],
    optionalFields: ["phone", "department", "reference"],
    exampleArguments: {
      name: "Sara Khan",
      message: "Question about an invoice from last week.",
      department: "admin",
    },
  },
  {
    name: "end_call",
    title: "End call",
    description:
      "Signal that the caller is finished so the voice agent can thank them and end the call.",
    requiredFields: [],
    optionalFields: ["reason"],
    exampleArguments: { reason: "Caller finished their request" },
  },
  {
    name: "transfer_to_human",
    title: "Transfer to human",
    description:
      "Request a transfer to the business team when configured on the workspace agent.",
    requiredFields: [],
    optionalFields: [],
    exampleArguments: {},
  },
];

export interface SarvamServiceDependencies {
  store: Store;
  logger: Logger;
  now: () => Date;
}

export interface SarvamWebhookVerification {
  valid: boolean;
  reason?: "missing" | "stale" | "invalid";
}

export function verifySarvamSignature(input: {
  secret: string;
  signature: string | undefined | null;
  timestamp: string | undefined | null;
  rawBody: string;
  nowMs: number;
  toleranceSeconds?: number;
}): SarvamWebhookVerification {
  const signature = input.signature?.trim();
  const timestamp = input.timestamp?.trim();
  if (!signature || !timestamp) return { valid: false, reason: "missing" };

  const numeric = Number(timestamp);
  if (!Number.isFinite(numeric) || numeric <= 0) return { valid: false, reason: "invalid" };
  const timestampSeconds = numeric > 1e11 ? numeric / 1000 : numeric;
  const tolerance = input.toleranceSeconds ?? SARVAM_WEBHOOK_TOLERANCE_SECONDS;
  if (Math.abs(input.nowMs / 1000 - timestampSeconds) > tolerance) {
    return { valid: false, reason: "stale" };
  }

  const expected = createHmac("sha256", input.secret)
    .update(`${timestamp}.${input.rawBody}`, "utf8")
    .digest();

  const candidate = signature.replace(/^sha256=/i, "").replace(/^v1=/i, "").trim();
  let provided: Buffer | null = null;
  if (/^[0-9a-f]{64}$/i.test(candidate)) {
    provided = Buffer.from(candidate, "hex");
  } else if (/^[A-Za-z0-9+/]{43}=?$/.test(candidate)) {
    provided = Buffer.from(candidate, "base64");
  }
  if (!provided || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { valid: false, reason: "invalid" };
  }
  return { valid: true };
}

export function secretsMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tryParseJsonString(value: string): unknown {
  const trimmed = value.trim();
  if (
    !(trimmed.startsWith("{") && trimmed.endsWith("}")) &&
    !(trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return value;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function toCamelKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return trimmed;
  const base = /^[A-Z0-9_]+$/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
  return base.replace(/[-_\s]+([a-zA-Z0-9])/g, (_match, char: string) => char.toUpperCase());
}

export function normalizeSarvamKeys(value: unknown, depth = 0): unknown {
  if (depth > 8) return value;
  if (typeof value === "string") {
    const parsed = tryParseJsonString(value);
    if (parsed !== value) return normalizeSarvamKeys(parsed, depth + 1);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeSarvamKeys(entry, depth + 1));
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    const result: Record<string, unknown> = {};
    // Preserve exact camelCase keys first so they win over snake_case aliases.
    for (const [key, child] of entries) {
      const camel = toCamelKey(key);
      if (camel === key && result[camel] === undefined) {
        result[camel] = normalizeSarvamKeys(child, depth + 1);
      }
    }
    for (const [key, child] of entries) {
      const camel = toCamelKey(key);
      if (camel === key) continue;
      if (result[camel] === undefined) {
        result[camel] = normalizeSarvamKeys(child, depth + 1);
      }
    }
    return result;
  }
  return value;
}

export function collectSarvamLayers(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 5) return [];
  const parsed = typeof value === "string" ? tryParseJsonString(value) : value;
  if (!isRecord(parsed)) {
    if (Array.isArray(parsed)) {
      return parsed.flatMap((entry) => collectSarvamLayers(entry, depth + 1));
    }
    return [];
  }
  const normalized = normalizeSarvamKeys(parsed);
  if (!isRecord(normalized)) return [];
  const layers: Record<string, unknown>[] = [normalized];
  for (const [key, child] of Object.entries(normalized)) {
    if (!NESTED_LAYER_KEYS.has(key)) continue;
    const childParsed = typeof child === "string" ? tryParseJsonString(child) : child;
    if (isRecord(childParsed) || Array.isArray(childParsed)) {
      layers.push(...collectSarvamLayers(childParsed, depth + 1));
    }
  }
  return layers;
}

export function parseSarvamRequestBody(
  rawBody: string,
  contentType = "",
  extra?: Record<string, string>,
): Record<string, unknown>[] {
  const layers: Record<string, unknown>[] = [];
  const trimmed = rawBody.trim();
  if (trimmed) {
    let parsed: unknown;
    const lowerType = contentType.toLowerCase();
    if (lowerType.includes("application/x-www-form-urlencoded")) {
      const form = new URLSearchParams(trimmed);
      const obj: Record<string, unknown> = {};
      for (const [key, value] of form.entries()) obj[key] = value;
      parsed = obj;
    } else {
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        parsed = undefined;
      }
    }
    layers.push(...collectSarvamLayers(parsed));
  }
  if (extra && Object.keys(extra).length > 0) {
    const normalized = normalizeSarvamKeys(extra);
    if (isRecord(normalized)) layers.push(normalized);
  }
  return layers;
}

export function mergeSarvamLayers(layers: Record<string, unknown>[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      if (merged[key] === undefined) merged[key] = value;
    }
  }
  return merged;
}

function pickFrom(source: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    return value;
  }
  return undefined;
}

function pickRecord(source: Record<string, unknown>, ...keys: string[]): unknown {
  return pickFrom(source, ...keys);
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  const text = value.trim().toLowerCase();
  if (!text) return undefined;
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return undefined;
  let numeric = Number(match[0]);
  if (!Number.isFinite(numeric)) return undefined;
  if (text.includes("hour") && !text.includes("min")) numeric *= 60;
  return numeric;
}

function asInt(value: unknown): number | undefined {
  const numeric = asNumber(value);
  return numeric === undefined ? undefined : Math.trunc(numeric);
}

function normalizePhone(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  if (!raw) return "";
  let cleaned = raw.replace(/^tel:/i, "").replace(/[\s().-]/g, "");
  cleaned = cleaned.replace(/[^\d+]/g, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("00")) return `+${cleaned.slice(2).replace(/\D/g, "")}`;
  if (cleaned.startsWith("+")) return `+${cleaned.slice(1).replace(/\D/g, "")}`;
  const digits = cleaned.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return digits;
}

function phoneLike(value: unknown): string {
  const raw = asString(value);
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return "";
  return normalizePhone(raw);
}

function phoneArg(value: unknown): string | undefined {
  const normalized = normalizePhone(value);
  return normalized || asString(value);
}

function parseDateValue(value: unknown): Date | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value > 1e11 ? value : value * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return null;
    if (/^\d+(?:\.\d+)?$/.test(text)) return parseDateValue(Number(text));
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function compact(record: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function parseItemString(entry: string): { name: string; quantity: number } | null {
  const text = entry.trim();
  if (!text) return null;
  const leading = text.match(/^(\d+)\s*(?:x|×|\*)\s*(.+)$/i);
  if (leading) {
    return { name: leading[2]!.trim(), quantity: Math.max(1, Math.trunc(Number(leading[1]))) };
  }
  const trailing = text.match(/^(.+?)\s*(?:x|×|\*)\s*(\d+)$/i);
  if (trailing) {
    return { name: trailing[1]!.trim(), quantity: Math.max(1, Math.trunc(Number(trailing[2]))) };
  }
  return { name: text, quantity: 1 };
}

function orderItemsFrom(value: unknown): Array<{ name: string; quantity: number }> | undefined {
  const raw = typeof value === "string" ? tryParseJsonString(value) : value;
  if (raw === undefined || raw === null) return undefined;
  if (isRecord(raw)) {
    const name = asString(pickRecord(raw, "name", "item", "itemName", "dish", "title"));
    if (name) {
      return [
        {
          name,
          quantity: asInt(pickRecord(raw, "quantity", "qty", "count", "amount")) ?? 1,
        },
      ];
    }
    const mapped: Array<{ name: string; quantity: number }> = [];
    for (const [itemName, quantityRaw] of Object.entries(raw)) {
      const quantity = asInt(quantityRaw);
      if (itemName.trim() && quantity !== undefined) {
        mapped.push({ name: itemName.trim(), quantity });
      }
    }
    return mapped.length > 0 ? mapped : undefined;
  }
  if (Array.isArray(raw)) {
    const items: Array<{ name: string; quantity: number }> = [];
    for (const entry of raw) {
      if (typeof entry === "string") {
        const parsed = parseItemString(entry);
        if (parsed) items.push(parsed);
      } else if (isRecord(entry)) {
        const name = asString(pickRecord(entry, "name", "item", "itemName", "dish", "title"));
        if (!name) continue;
        const quantity = asInt(pickRecord(entry, "quantity", "qty", "count", "amount")) ?? 1;
        items.push({ name, quantity });
      }
    }
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

const START_AT_FIELDS = [
  "startsAt",
  "startAt",
  "startTime",
  "start",
  "dateTime",
  "scheduledAt",
  "appointmentTime",
  "reservationTime",
  "slot",
  "time",
] as const;

const DURATION_FIELDS = [
  "durationMinutes",
  "durationMin",
  "duration",
  "lengthMinutes",
  "minutes",
] as const;

const PARTY_SIZE_FIELDS = [
  "partySize",
  "party",
  "guests",
  "guestCount",
  "numberOfGuests",
  "people",
  "size",
] as const;

const PROVIDER_FIELDS = [
  "providerName",
  "provider",
  "clinician",
  "doctorName",
  "doctor",
  "practitioner",
] as const;

const PHONE_FIELDS = [
  "patientPhone",
  "guestPhone",
  "customerPhone",
  "callerPhone",
  "callbackNumber",
  "mobile",
  "phoneNumber",
  "phone",
] as const;

function buildToolArguments(tool: string, merged: Record<string, unknown>): Record<string, unknown> {
  const pick = (...keys: string[]): unknown => pickFrom(merged, ...keys);
  const startsAt = asString(pick(...START_AT_FIELDS));

  switch (tool) {
    case "check_menu": {
      return compact({
        query: asString(pick("query", "search", "searchQuery", "item", "dish", "category")),
      });
    }
    case "check_availability": {
      return compact({
        startsAt,
        durationMinutes: asInt(pick(...DURATION_FIELDS)),
        partySize: asInt(pick(...PARTY_SIZE_FIELDS)),
        providerName: asString(pick(...PROVIDER_FIELDS)),
      });
    }
    case "book_appointment": {
      return compact({
        patientName: asString(
          pick("patientName", "name", "fullName", "callerName", "customerName", "guestName"),
        ),
        patientPhone: phoneArg(pick(...PHONE_FIELDS)),
        startsAt,
        durationMinutes: asInt(pick(...DURATION_FIELDS)),
        reason: asString(pick("reason", "visitReason", "purpose", "symptoms", "notes", "description")),
        providerName: asString(pick(...PROVIDER_FIELDS)),
      });
    }
    case "book_reservation": {
      return compact({
        guestName: asString(
          pick("guestName", "name", "fullName", "callerName", "customerName", "patientName"),
        ),
        guestPhone: phoneArg(pick(...PHONE_FIELDS)),
        startsAt,
        partySize: asInt(pick(...PARTY_SIZE_FIELDS)),
        notes: asString(pick("notes", "note", "specialRequests", "occasion", "requests")),
      });
    }
    case "place_order": {
      const fulfillmentRaw = asString(
        pick("fulfillment", "fulfillmentType", "deliveryMethod", "orderType", "serviceType"),
      );
      let fulfillment: string | undefined;
      if (fulfillmentRaw) {
        const normalized = fulfillmentRaw.toLowerCase().replace(/[\s-]+/g, "_");
        if (["pickup", "takeaway", "take_away", "takeout", "take_out", "collect", "pick_up"].includes(normalized)) {
          fulfillment = "pickup";
        } else if (["delivery", "deliver", "home_delivery", "door_delivery"].includes(normalized)) {
          fulfillment = "delivery";
        } else {
          fulfillment = normalized;
        }
      }
      return compact({
        customerName: asString(
          pick("customerName", "name", "fullName", "callerName", "guestName"),
        ),
        customerPhone: phoneArg(pick(...PHONE_FIELDS)),
        items: orderItemsFrom(pick("items", "orderItems", "cart", "foodItems", "orderedItems")),
        fulfillment,
        address: asString(pick("address", "deliveryAddress", "location")),
        notes: asString(pick("notes", "note", "specialInstructions", "instructions")),
      });
    }
    case "take_message": {
      const departmentRaw = asString(pick("department", "route", "team", "category"));
      let department: string | undefined;
      if (departmentRaw) {
        const normalized = departmentRaw.toLowerCase().replace(/[\s-]+/g, "_");
        if (["admin", "handover", "supplier", "general"].includes(normalized)) {
          department = normalized;
        } else if (/billing|payment|refund|account|finance/.test(normalized)) {
          department = "admin";
        } else if (/handover|pickup|delivery|order/.test(normalized)) {
          department = "handover";
        } else if (/supplier|ingredient|allergen|dietary|kitchen/.test(normalized)) {
          department = "supplier";
        } else {
          department = "general";
        }
      }
      return compact({
        name: asString(pick("name", "callerName", "customerName", "fullName", "guestName")),
        phone: phoneArg(pick(...PHONE_FIELDS)),
        message: asString(pick("message", "request", "details", "detail", "summary", "reason")),
        department,
        reference: asString(pick("reference", "ref", "orderNumber", "orderId", "bookingReference")),
      });
    }
    case "end_call": {
      return compact({ reason: asString(pick("reason", "note", "message")) });
    }
    case "transfer_to_human": {
      return {};
    }
    default:
      return compact({
        ...merged,
        startsAt,
      });
  }
}

export function canonicalToolName(raw: string): string {
  const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return TOOL_ALIASES[normalized] ?? normalized;
}

interface SarvamCallContext {
  interactionId?: string;
  callerPhone?: string;
  agentPhone?: string;
  agentId?: string;
  startedAt?: string;
}

function extractCallContext(layers: Record<string, unknown>[]): SarvamCallContext {
  const merged = mergeSarvamLayers(layers);
  const interactionId = asString(
    pickFrom(merged, "interactionId", "callId", "conversationId", "sessionId", "sarvamInteractionId"),
  );
  const explicitCaller = phoneLike(
    pickFrom(merged, "userPhoneNumber", "callerPhoneNumber", "callerPhone", "userPhone", "fromNumber"),
  );
  const customerCaller = phoneLike(pickFrom(merged, "customerPhone", "phoneNumber"));
  const identifierCaller = phoneLike(pickFrom(merged, "userIdentifier"));
  const fallbackCaller = phoneLike(pickFrom(merged, "from", "phone", "mobile"));
  const callerPhone = explicitCaller || customerCaller || identifierCaller || fallbackCaller || undefined;
  const agentPhone =
    phoneLike(
      pickFrom(merged, "agentPhoneNumber", "agentPhone", "toNumber", "agentNumber", "to"),
    ) || undefined;
  const agentId = asString(pickFrom(merged, "agentId", "localAgentId", "voiceAgentId"));
  const started = parseDateValue(
    pickFrom(merged, "startDatetime", "startedAt", "startTime", "callStartTime", "callStartedAt"),
  );
  return {
    ...(interactionId ? { interactionId } : {}),
    ...(callerPhone ? { callerPhone } : {}),
    ...(agentPhone ? { agentPhone } : {}),
    ...(agentId ? { agentId } : {}),
    ...(started ? { startedAt: started.toISOString() } : {}),
  };
}

export function buildSarvamToolResponse(
  tool: string,
  outcome: ToolOutcome,
  callId?: string | null,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    success: outcome.success,
    ok: outcome.success,
    status: outcome.success ? "success" : "failed",
    tool,
    content: outcome.content,
    message: outcome.content,
    reply: outcome.content,
    result: outcome.content,
    end_call: Boolean(outcome.endCall),
    endCall: Boolean(outcome.endCall),
    transfer_to_human: Boolean(outcome.transfer),
    transfer: Boolean(outcome.transfer),
  };
  if (callId) {
    body.call_id = callId;
    body.callId = callId;
  }
  if (outcome.outcome) body.outcome = outcome.outcome;
  if (outcome.bookingId) {
    body.booking_id = outcome.bookingId;
    body.bookingId = outcome.bookingId;
  }
  if (outcome.messageId) {
    body.message_id = outcome.messageId;
    body.messageId = outcome.messageId;
  }
  if (outcome.orderId) {
    body.order_id = outcome.orderId;
    body.orderId = outcome.orderId;
  }
  return body;
}

function toolFailure(tool: string, content: string, callId?: string | null) {
  return buildSarvamToolResponse(tool, { success: false, content }, callId);
}

function clampDuration(value: number | undefined, fallbackSeconds: number): number {
  const raw = value !== undefined && Number.isFinite(value) ? Math.round(value) : fallbackSeconds;
  return Math.min(Math.max(raw, 0), 86400);
}

function mapSarvamStatus(raw: string): CallStatus {
  const status = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!status) return "completed";
  if (["failed", "failure", "error"].includes(status)) return "failed";
  if (["no_answer", "noanswer", "unanswered", "missed"].includes(status)) return "no_answer";
  if (status === "busy") return "busy";
  return "completed";
}

function mapWebhookTranscript(value: unknown, start: Date, end: Date): TranscriptMessage[] {
  const raw = typeof value === "string" ? tryParseJsonString(value) : value;
  if (!Array.isArray(raw)) return [];
  const total = raw.length;
  const span = Math.max(0, end.getTime() - start.getTime());
  const result: TranscriptMessage[] = [];

  raw.forEach((entry, index) => {
    let role: TranscriptMessage["role"] = "caller";
    let text = "";
    let atDate: Date | null = null;

    if (typeof entry === "string") {
      text = entry;
    } else if (isRecord(entry)) {
      const roleRaw = (
        asString(pickRecord(entry, "role", "speaker", "type", "author", "sender")) ?? ""
      ).toLowerCase();
      if (/agent|assistant|bot|system|^ai$/.test(roleRaw)) role = "assistant";
      else if (/tool|function/.test(roleRaw)) role = "tool";
      else role = "caller";
      text =
        asString(
          pickRecord(
            entry,
            "enText",
            "text",
            "content",
            "message",
            "transcript",
            "indicText",
            "originalText",
            "translation",
          ),
        ) ?? "";
      atDate = parseDateValue(pickRecord(entry, "timestamp", "at", "createdAt", "time", "startedAt"));
    }

    const cleaned = redactSensitiveText(text.trim()).slice(0, 4000);
    if (!cleaned) return;
    const atMs = atDate
      ? atDate.getTime()
      : total > 1
        ? start.getTime() + Math.round((span * index) / (total - 1))
        : start.getTime();
    const clamped = Math.min(Math.max(atMs, start.getTime()), Math.max(start.getTime(), end.getTime()));
    result.push({ role, text: cleaned, at: new Date(clamped).toISOString() });
  });

  return result;
}

export class SarvamService {
  private readonly toolbox: VoiceToolbox;

  constructor(private readonly deps: SarvamServiceDependencies) {
    this.toolbox = new VoiceToolbox(deps.store, deps.now);
  }

  async executeTool(input: {
    tenantId: string;
    toolName: string;
    layers: Record<string, unknown>[];
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const { store, logger } = this.deps;
    const tool = canonicalToolName(input.toolName);
    const layers = input.layers;
    const merged = mergeSarvamLayers(layers);

    const tenant = await store.getTenant(input.tenantId);
    if (!tenant) {
      return { status: 404, body: toolFailure(tool, "Unknown workspace.") };
    }
    if (tenant.status !== "active") {
      return {
        status: 200,
        body: toolFailure(tool, "This business is not accepting calls right now."),
      };
    }
    if (!KNOWN_TOOLS.has(tool)) {
      return { status: 404, body: toolFailure(tool, `Unknown tool "${input.toolName}".`) };
    }

    const context = extractCallContext(layers);
    const rawInteractionId = context.interactionId?.slice(0, 200).trim();
    const callId =
      rawInteractionId && rawInteractionId.length > 0
        ? rawInteractionId
        : `sarvam_${randomUUID().replaceAll("-", "").slice(0, 20)}`;

    let call = await store.getCall(callId);
    if (call && call.tenantId !== tenant.id) {
      return { status: 409, body: toolFailure(tool, "This call belongs to another workspace.") };
    }

    const agent = await this.resolveAgent(tenant, call, context.agentId);
    if (!agent) {
      return {
        status: 200,
        body: toolFailure(
          tool,
          "No voice agent is configured for this workspace. Apologize and ask the caller to try again later.",
          callId,
        ),
      };
    }

    const fallbackCaller = call && call.from !== "unknown" ? call.from : "";
    const callerPhone = context.callerPhone || fallbackCaller || "";

    if (!call) {
      const newCall: Call = {
        id: callId,
        tenantId: tenant.id,
        agentId: agent.id,
        direction: "inbound",
        from: callerPhone || "unknown",
        to: context.agentPhone || tenant.phone || "",
        status: "in_progress",
        startedAt: context.startedAt ?? this.deps.now().toISOString(),
        endedAt: null,
        durationSeconds: 0,
        transcript: [],
        outcome: null,
        bookingId: null,
        messageId: null,
      };
      try {
        call = await store.createCall(newCall);
      } catch (error) {
        if (!(error instanceof StoreConflictError)) throw error;
        const raced = await store.getCall(callId);
        if (!raced || raced.tenantId !== tenant.id) {
          return {
            status: 409,
            body: toolFailure(tool, "This call belongs to another workspace."),
          };
        }
        call = raced;
      }
    }

    const args = buildToolArguments(tool, merged);
    let outcome: ToolOutcome;
    try {
      outcome = await this.toolbox.execute(tool, JSON.stringify(args), {
        tenant,
        agent,
        call,
        callerPhone,
      });
    } catch (error) {
      logger.error("sarvam.tool.failed", {
        tenantId: tenant.id,
        tool,
        callId: call.id,
        error,
      });
      return {
        status: 200,
        body: toolFailure(
          tool,
          "Something went wrong while handling that request. Apologize to the caller and try again or take a message.",
          call.id,
        ),
      };
    }

    const timestamp = this.deps.now().toISOString();
    const patch: CallPatch = {
      transcript: [
        ...call.transcript,
        { role: "tool", text: `${tool}: ${outcome.content}`, at: timestamp },
      ],
    };
    if (outcome.success) {
      if (outcome.outcome) patch.outcome = outcome.outcome;
      if (outcome.bookingId) patch.bookingId = outcome.bookingId;
      if (outcome.messageId) patch.messageId = outcome.messageId;
    }
    try {
      await store.updateCall(call.id, patch);
    } catch (error) {
      logger.error("sarvam.call.update_failed", {
        tenantId: tenant.id,
        tool,
        callId: call.id,
        error,
      });
    }

    logger.info("sarvam.tool.executed", {
      tenantId: tenant.id,
      tool,
      callId: call.id,
      success: outcome.success,
    });

    return { status: 200, body: buildSarvamToolResponse(tool, outcome, call.id) };
  }

  async finalizeCall(
    tenantId: string,
    payload: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const { store, logger } = this.deps;
    const tenant = await store.getTenant(tenantId);
    if (!tenant) {
      return { status: 404, body: { ok: false, error: "Unknown workspace" } };
    }

    const layers = collectSarvamLayers(payload);
    const merged = mergeSarvamLayers(layers);
    const interactionId = asString(
      pickFrom(merged, "interactionId", "callId", "conversationId"),
    );
    if (!interactionId) {
      return { status: 400, body: { ok: false, error: "Missing interaction_id" } };
    }
    const callId = interactionId.slice(0, 200).trim();

    let existing = await store.getCall(callId);
    if (existing && existing.tenantId !== tenant.id) {
      return { status: 409, body: { ok: false, error: "Call belongs to another workspace" } };
    }
    let wasTerminal = existing ? TERMINAL_STATUSES.has(existing.status) : false;

    const nowDate = this.deps.now();
    const startDate = parseDateValue(
      pickFrom(merged, "startDatetime", "startedAt", "startTime", "callStartTime", "createdAt", "start"),
    );
    const endDate = parseDateValue(
      pickFrom(merged, "endDatetime", "endedAt", "endTime", "callEndTime", "completedAt", "end"),
    );
    const durationRaw = asNumber(
      pickFrom(merged, "duration", "callDuration", "durationSeconds", "durationSec", "callLength"),
    );

    let startedAtDate = startDate ?? (existing ? new Date(existing.startedAt) : null);
    if (startDate && existing) {
      // Prefer the actual call start reported by Sarvam once it arrives.
      startedAtDate = startDate;
    }
    if (!startedAtDate) {
      if (endDate && durationRaw && durationRaw > 0) {
        startedAtDate = new Date(endDate.getTime() - Math.round(durationRaw) * 1000);
      } else {
        startedAtDate = nowDate;
      }
    }
    let endedAtDate = endDate;
    if (!endedAtDate) {
      if (durationRaw !== undefined && durationRaw > 0) {
        endedAtDate = new Date(startedAtDate.getTime() + Math.round(durationRaw) * 1000);
      } else {
        endedAtDate = existing?.endedAt ? new Date(existing.endedAt) : nowDate;
      }
    }
    if (endedAtDate.getTime() < startedAtDate.getTime()) {
      endedAtDate = startedAtDate;
    }
    const computedSeconds = Math.max(
      0,
      Math.round((endedAtDate.getTime() - startedAtDate.getTime()) / 1000),
    );
    const finalDuration = clampDuration(
      durationRaw !== undefined && durationRaw > 0 ? durationRaw : undefined,
      computedSeconds,
    );

    const finalVarsRaw = pickFrom(
      merged,
      "finalAgentVariables",
      "outputAgentVariables",
      "finalVariables",
      "agentVariables",
    );
    const finalVars = isRecord(finalVarsRaw) ? finalVarsRaw : {};

    const providedOutcome =
      asString(pickFrom(merged, "outcome", "callOutcome", "disposition")) ??
      asString(pickFrom(finalVars, "outcome", "callOutcome", "disposition"));
    const outcome = providedOutcome ?? existing?.outcome ?? "Call completed";

    const status = mapSarvamStatus(
      asString(pickFrom(merged, "callStatus", "status", "terminationReason")) ?? "",
    );

    const agent = await this.resolveAgent(
      tenant,
      existing ?? null,
      asString(pickFrom(merged, "localAgentId", "agentId")),
    );

    const userPhone =
      normalizePhone(
        pickFrom(
          merged,
          "userPhoneNumber",
          "callerPhoneNumber",
          "callerPhone",
          "userPhone",
          "fromNumber",
          "customerPhone",
          "from",
        ),
      ) ||
      existing?.from ||
      "unknown";
    const agentPhone =
      normalizePhone(
        pickFrom(merged, "agentPhoneNumber", "agentPhone", "toNumber", "agentNumber", "to"),
      ) ||
      existing?.to ||
      tenant.phone ||
      "";

    let bookingId = existing?.bookingId ?? null;
    if (!bookingId) {
      const candidate = asString(pickFrom(finalVars, "bookingId", "appointmentId", "reservationId"));
      if (candidate) {
        const appointment = await store.getAppointment(tenant.id, candidate);
        const reservation = appointment ? null : await store.getReservation(tenant.id, candidate);
        if (appointment || reservation) bookingId = candidate;
      }
    }
    let messageId = existing?.messageId ?? null;
    if (!messageId) {
      const candidate = asString(pickFrom(finalVars, "messageId"));
      if (candidate) {
        const message = await store.getMessage(tenant.id, candidate);
        if (message) messageId = candidate;
      }
    }

    const mappedTranscript = mapWebhookTranscript(
      pickFrom(merged, "interactionTranscript", "transcript", "messages", "conversationTranscript", "callTranscript"),
      startedAtDate,
      endedAtDate,
    );
    const transcript = mappedTranscript.length > 0 ? mappedTranscript : existing?.transcript ?? [];

    const basePatch: CallPatch = {
      status,
      endedAt: endedAtDate.toISOString(),
      durationSeconds: Math.max(existing?.durationSeconds ?? 0, finalDuration),
      transcript,
      outcome,
      ...(agent ? { agentId: agent.id } : {}),
      ...(userPhone !== "unknown" ? { from: userPhone } : {}),
      ...(agentPhone ? { to: agentPhone } : {}),
      ...(bookingId ? { bookingId } : {}),
      ...(messageId ? { messageId } : {}),
    };

    let created = false;
    if (!existing) {
      const newCall: Call = {
        id: callId,
        tenantId: tenant.id,
        agentId: agent?.id ?? null,
        direction: "inbound",
        from: userPhone,
        to: agentPhone,
        status,
        startedAt: startedAtDate.toISOString(),
        endedAt: endedAtDate.toISOString(),
        durationSeconds: finalDuration,
        transcript,
        outcome,
        bookingId,
        messageId,
      };
      try {
        await store.createCall(newCall);
        created = true;
      } catch (error) {
        if (!(error instanceof StoreConflictError)) throw error;
        const raced = await store.getCall(callId);
        if (!raced) throw error;
        if (raced.tenantId !== tenant.id) {
          return { status: 409, body: { ok: false, error: "Call belongs to another workspace" } };
        }
        existing = raced;
        wasTerminal = TERMINAL_STATUSES.has(raced.status);
      }
    }

    if (!created) {
      const current = existing!;
      await store.updateCall(callId, {
        ...basePatch,
        durationSeconds: Math.max(current.durationSeconds, finalDuration),
        transcript: mappedTranscript.length > 0 ? mappedTranscript : current.transcript,
      });
      if (!wasTerminal) {
        await store.addTenantUsage(tenant.id, {
          calls: 1,
          minutes: status === "completed" ? Math.ceil(finalDuration / 60) : 0,
        });
      }
    } else {
      await store.addTenantUsage(tenant.id, {
        calls: 1,
        minutes: status === "completed" ? Math.ceil(finalDuration / 60) : 0,
      });
    }

    logger.info("sarvam.webhook.finalized", {
      tenantId: tenant.id,
      callId,
      status,
      durationSeconds: finalDuration,
      duplicate: created ? false : wasTerminal,
      transcriptEntries: transcript.length,
    });

    return {
      status: 200,
      body: {
        ok: true,
        callId,
        status,
        durationSeconds: finalDuration,
        duplicate: !created && wasTerminal,
      },
    };
  }

  private async resolveAgent(
    tenant: Tenant,
    call: Call | null,
    contextAgentId?: string,
  ): Promise<Agent | null> {
    const { store } = this.deps;
    if (call?.agentId) {
      const existingAgent = await store.getAgent(tenant.id, call.agentId);
      if (existingAgent) return existingAgent;
    }
    if (contextAgentId) {
      const candidate = await store.getAgent(tenant.id, contextAgentId);
      if (candidate) return candidate;
    }
    const agents = await store.listAgents(tenant.id);
    return agents.find((agent) => agent.enabled) ?? agents[0] ?? null;
  }
}
