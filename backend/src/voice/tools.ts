import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Agent,
  Appointment,
  Call,
  MenuItem,
  MessageRoute,
  OrderItem,
  Provider,
  Tenant,
  Weekday,
} from "@rapida/shared";
import { e164Schema, formatMoney } from "@rapida/shared";
import type { LlmToolDefinition } from "../services/llm";
import { StoreConflictError, StoreNotFoundError, type Store } from "../data/store";
import { newId } from "../ids";
import {
  checkAppointmentAvailability,
  checkReservationAvailability,
} from "../services/availability";
import { redactSensitiveText } from "./privacy";
import {
  addDaysToDateKey,
  addMinutes,
  endOfLocalDay,
  formatSlot,
  formatSpokenDateTime,
  intervalsOverlap,
  localDateKey,
  startOfLocalDay,
  zonedDateTime,
} from "../time";

const DAY_BY_INDEX = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

const startsAtField = {
  type: "string",
  description:
    "Requested start in ISO 8601 format with a timezone offset, such as 2026-05-14T10:00:00-04:00. Use the business timezone.",
};

function menuToolDefinitions(): LlmToolDefinition[] {
  return [
    {
      name: "check_menu",
      description:
        "Read the live menu with prices and remaining stock. Always call this before answering a menu, price, or availability question or placing an order.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Dish or category to look up, such as 'biryani' or 'desserts'. Omit to list everything available.",
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
    {
      name: "place_order",
      description:
        "Place a pickup or delivery order after reading the complete order and total back to the caller. Never call this before confirming every item and quantity.",
      parameters: {
        type: "object",
        properties: {
          customerName: { type: "string", description: "Customer's full name." },
          customerPhone: {
            type: "string",
            description: "Callback number in E.164 format. Omit to use the caller's number.",
          },
          items: {
            type: "array",
            description: "Items exactly as named on the live menu.",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "Menu item name." },
                quantity: { type: "integer", minimum: 1, maximum: 50 },
              },
              required: ["name", "quantity"],
            },
          },
          fulfillment: {
            type: "string",
            enum: ["pickup", "delivery"],
            description: "How the customer will receive the food.",
          },
          address: {
            type: "string",
            description: "Delivery address. Required when fulfillment is delivery.",
          },
          notes: {
            type: "string",
            description: "Preparation or handover notes from the caller.",
          },
        },
        required: ["customerName", "items", "fulfillment"],
        additionalProperties: false,
      },
    },
  ];
}

function definitionsFor(tenant: Tenant): LlmToolDefinition[] {
  const definitions: LlmToolDefinition[] = [];
  const isClinic = tenant.vertical === "clinic";
  const isFood = tenant.vertical === "restaurant";
  const offersOrders =
    isFood && (tenant.serviceMode === "orders" || tenant.serviceMode === "hybrid");
  const offersReservations =
    isClinic ||
    (isFood && (tenant.serviceMode === "reservations" || tenant.serviceMode === "hybrid"));

  if (isClinic || offersReservations) {
    definitions.push({
      name: "check_availability",
      description: isClinic
        ? "Check whether a requested appointment time is open for a clinician. Always call this before offering or confirming an appointment."
        : "Check whether a requested reservation time is available. Always call this before offering or confirming a table.",
      parameters: {
        type: "object",
        properties: {
          startsAt: startsAtField,
          ...(isClinic
            ? {
                durationMinutes: {
                  type: "integer",
                  minimum: 15,
                  maximum: 120,
                  description: "Appointment length in minutes. Default 30.",
                },
                providerName: {
                  type: "string",
                  description:
                    "Clinician the caller prefers. Omit if the caller has no preference.",
                },
              }
            : {
                partySize: {
                  type: "integer",
                  minimum: 1,
                  maximum: 30,
                  description: "Number of guests.",
                },
              }),
        },
        required: ["startsAt"],
        additionalProperties: false,
      },
    });
  }

  if (isClinic) {
    definitions.push({
      name: "book_appointment",
      description:
        "Book a clinic appointment after the patient agrees to a specific time. Only call this after check_availability returns available.",
      parameters: {
        type: "object",
        properties: {
          patientName: { type: "string", description: "Patient's full name." },
          patientPhone: {
            type: "string",
            description:
              "Patient callback number in E.164 format. Omit to use the caller's number.",
          },
          startsAt: startsAtField,
          durationMinutes: {
            type: "integer",
            minimum: 15,
            maximum: 120,
            description: "Appointment length in minutes. Default 30.",
          },
          reason: { type: "string", description: "Reason for the visit." },
          providerName: {
            type: "string",
            description: "Clinician the patient chose.",
          },
        },
        required: ["patientName", "startsAt", "reason"],
        additionalProperties: false,
      },
    });
  }

  if (offersOrders) definitions.push(...menuToolDefinitions());

  if (isFood && offersReservations) {
    definitions.push({
      name: "book_reservation",
      description:
        "Book a table after the guest agrees to a specific time. Call check_availability first.",
      parameters: {
        type: "object",
        properties: {
          guestName: { type: "string", description: "Guest's full name." },
          guestPhone: {
            type: "string",
            description: "Guest callback number in E.164 format. Omit to use the caller's number.",
          },
          startsAt: startsAtField,
          partySize: {
            type: "integer",
            minimum: 1,
            maximum: 30,
            description: "Number of guests.",
          },
          notes: {
            type: "string",
            description: "Occasion, seating, or allergy notes.",
          },
        },
        required: ["guestName", "startsAt", "partySize"],
        additionalProperties: false,
      },
    });
  }

  definitions.push(
    {
      name: "take_message",
      description:
        "Save a callback request when an answer needs confirmation or a team must follow up. Capture the caller, the request, and the right department. Never promise a callback time.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Caller's full name." },
          phone: {
            type: "string",
            description: "Callback number in E.164 format, such as +14155550123.",
          },
          message: {
            type: "string",
            description: "Concise request, including order or reference number when available.",
          },
          department: {
            type: "string",
            enum: ["admin", "handover", "supplier", "general"],
            description:
              "admin for payment, refund or billing; handover for pickup, delivery or order handover; supplier for ingredients, allergens or dietary questions; general for anything else.",
          },
          reference: {
            type: "string",
            description: "Order number or other reference, when the caller has one.",
          },
        },
        required: ["name", "message", "department"],
        additionalProperties: false,
      },
    },
    {
      name: "end_call",
      description:
        "End the call politely after the caller's request is complete or the caller says goodbye.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Short reason the call is ending.",
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  );

  return definitions;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export class VoiceToolbox {
  constructor(
    private readonly store: Store,
    private readonly now: () => Date,
  ) {}

  definitionsForTenant(tenant: Tenant, hasTransferNumber: boolean): LlmToolDefinition[] {
    const definitions = definitionsFor(tenant);
    if (hasTransferNumber) {
      definitions.push({
        name: "transfer_to_human",
        description:
          "Transfer the caller to the business team when a human is requested or the request is beyond your scope.",
        parameters: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
      });
    }
    return definitions;
  }

  async execute(
    name: string,
    rawArguments: string,
    context: {
      tenant: Tenant;
      agent: Agent;
      call: Call;
      callerPhone: string;
    },
  ): Promise<ToolOutcome> {
    let args: unknown;
    try {
      args = rawArguments.trim() ? JSON.parse(rawArguments) : {};
    } catch {
      return failure("Invalid tool arguments. Retry with valid JSON.");
    }

    if (name === "check_menu") return this.checkMenu(args, context);
    if (name === "place_order") return this.placeOrder(args, context);
    if (name === "check_availability") return this.checkAvailability(args, context);
    if (name === "book_appointment") return this.bookAppointment(args, context);
    if (name === "book_reservation") return this.bookReservation(args, context);
    if (name === "take_message") return this.takeMessage(args, context);
    if (name === "end_call") {
      const parsed = z.object({ reason: z.string().max(200).optional() }).safeParse(args);
      if (!parsed.success) return failure("Invalid end_call arguments.");
      return {
        success: true,
        content: "The caller is finished. Thank them and end the call.",
        outcome: parsed.data.reason ? `Call ended: ${parsed.data.reason}` : "Call completed",
        endCall: true,
      };
    }
    if (name === "transfer_to_human") {
      if (!context.agent.transferNumber) {
        return failure("No transfer number is configured. Take a message instead.");
      }
      return {
        success: true,
        content: "Transferring the caller to the team now.",
        outcome: "Transferred to the team",
        transfer: true,
      };
    }

    return failure(`Unknown tool ${name}.`);
  }

  private async checkMenu(args: unknown, context: { tenant: Tenant }): Promise<ToolOutcome> {
    if (
      context.tenant.vertical !== "restaurant" ||
      !["orders", "hybrid"].includes(context.tenant.serviceMode)
    ) {
      return failure("Menu ordering is not enabled for this workspace.");
    }
    const parsed = z.object({ query: z.string().trim().max(80).optional() }).safeParse(args);
    if (!parsed.success) return failure("Invalid menu lookup.");

    const items = await this.store.listMenuItems(context.tenant.id);
    if (items.length === 0) {
      return failure(
        "The live menu is empty right now. Take a message for the kitchen team instead of guessing.",
      );
    }

    const query = parsed.data.query ? normalize(parsed.data.query) : "";
    const matching = query
      ? items.filter(
          (item) =>
            normalize(item.name).includes(query) ||
            normalize(item.category).includes(query) ||
            query.includes(normalize(item.name)),
        )
      : items;

    const pool = matching.length > 0 ? matching : items;
    const lines = pool.slice(0, 24).map((item) => {
      const price = formatMoney(item.priceCents, context.tenant.currency);
      const stock =
        item.availableQuantity > 0 ? `${item.availableQuantity} ${item.unit} left` : "out of stock";
      return `${item.name}${price ? `, ${price}` : ", price on request"}, ${stock}${
        item.description ? `. ${item.description}` : ""
      }`;
    });

    const prefix =
      query && matching.length === 0
        ? `We do not list "${parsed.data.query}". Available items: `
        : "Live menu: ";
    return {
      success: true,
      content: `${prefix}${lines.join("; ")}. Only quote these items, prices, and quantities.`,
    };
  }

  private async placeOrder(
    args: unknown,
    context: { tenant: Tenant; call: Call; callerPhone: string },
  ): Promise<ToolOutcome> {
    if (
      context.tenant.vertical !== "restaurant" ||
      !["orders", "hybrid"].includes(context.tenant.serviceMode)
    ) {
      return failure("Orders are not available for this business.");
    }

    const parsed = z
      .object({
        customerName: z.string().trim().min(2).max(100),
        customerPhone: e164Schema.optional(),
        items: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(100),
              quantity: z.coerce.number().int().min(1).max(50),
            }),
          )
          .min(1)
          .max(30),
        fulfillment: z.enum(["pickup", "delivery"]),
        address: z.string().trim().max(300).nullable().optional(),
        notes: z.string().trim().max(400).default(""),
      })
      .safeParse(args);
    if (!parsed.success) {
      return failure(
        "Missing order details. Collect the customer's name, each item and quantity, and pickup or delivery.",
      );
    }
    if (parsed.data.fulfillment === "delivery" && !parsed.data.address) {
      return failure(
        "Delivery needs an address. Ask for the full delivery address before placing the order.",
      );
    }

    const menu = await this.store.listMenuItems(context.tenant.id);
    const requestedQuantities = new Map<string, number>();
    const requestedNames = new Map<string, string>();
    for (const requested of parsed.data.items) {
      const needle = normalize(requested.name);
      const exact = menu.find((item) => normalize(item.name) === needle);
      const partial = exact
        ? undefined
        : menu.find(
            (item) =>
              normalize(item.name).includes(needle) || needle.includes(normalize(item.name)),
          );
      const item = exact ?? partial;
      if (!item) {
        return failure(
          `"${requested.name}" is not on the live menu. Ask the caller to choose from: ${menu
            .slice(0, 12)
            .map((entry) => entry.name)
            .join(", ")}.`,
        );
      }
      requestedQuantities.set(
        item.id,
        (requestedQuantities.get(item.id) ?? 0) + requested.quantity,
      );
      requestedNames.set(item.id, item.name);
    }

    const resolved: Array<{ item: MenuItem; quantity: number }> = [];
    for (const [itemId, quantity] of requestedQuantities) {
      const item = menu.find((entry) => entry.id === itemId);
      if (!item) {
        return failure(
          `"${requestedNames.get(itemId) ?? "That item"}" is no longer on the live menu.`,
        );
      }
      if (item.availableQuantity < quantity) {
        const alternatives =
          item.availableQuantity > 0
            ? `Only ${item.availableQuantity} ${item.unit} left.`
            : "It is out of stock today.";
        return failure(`${item.name}: ${alternatives} Offer another item instead.`);
      }
      resolved.push({ item, quantity });
    }

    const orderItems: OrderItem[] = resolved.map(({ item, quantity }) => ({
      menuItemId: item.id,
      name: item.name,
      quantity,
      unitPriceCents: item.priceCents,
    }));
    const totalCents = orderItems.every((item) => item.unitPriceCents !== null)
      ? orderItems.reduce((sum, item) => sum + (item.unitPriceCents ?? 0) * item.quantity, 0)
      : null;

    const timestamp = this.now().toISOString();
    const order = {
      id: newId("ord"),
      tenantId: context.tenant.id,
      callId: context.call.id,
      orderNumber: `ORD-${Date.now().toString(36).toUpperCase()}-${randomUUID()
        .slice(0, 4)
        .toUpperCase()}`,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone ?? context.callerPhone,
      items: orderItems,
      totalCents,
      fulfillment: parsed.data.fulfillment,
      address: parsed.data.address ?? null,
      notes: redactSensitiveText(parsed.data.notes),
      status: "confirmed" as const,
      paymentStatus: "unpaid" as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    try {
      await this.store.createOrderWithStock(
        order,
        resolved.map((entry) => ({
          menuItemId: entry.item.id,
          quantity: entry.quantity,
        })),
      );
    } catch (error) {
      if (!(error instanceof StoreConflictError || error instanceof StoreNotFoundError)) {
        throw error;
      }
      return failure(
        "The kitchen stock changed while taking the order. Apologise and offer the available alternatives.",
      );
    }

    await this.store.addTenantUsage(context.tenant.id, { bookings: 1 });
    const total = formatMoney(totalCents, context.tenant.currency);
    const fulfillmentLabel = order.fulfillment === "delivery" ? "for delivery" : "for pickup";
    return {
      success: true,
      content: `Success: order ${order.orderNumber} confirmed ${fulfillmentLabel}${
        total ? `, total ${total}` : ", total to be confirmed by the kitchen"
      }. Read the order number and items back to the caller. Payment is unpaid and must not be collected on this call.`,
      outcome: `Order ${order.orderNumber} placed for ${order.customerName}`,
      orderId: order.id,
    };
  }

  private async checkAvailability(
    args: unknown,
    context: { tenant: Tenant; agent: Agent },
  ): Promise<ToolOutcome> {
    const schema = z.object({
      startsAt: z.string().datetime({ offset: true }),
      durationMinutes: z.coerce.number().int().min(15).max(120).optional(),
      partySize: z.coerce.number().int().min(1).max(30).optional(),
      providerName: z.string().trim().max(100).optional(),
    });
    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      return failure("Use an ISO 8601 start time with a timezone offset.");
    }

    const start = new Date(parsed.data.startsAt);
    if (Number.isNaN(start.getTime())) return failure("The date could not be read.");

    if (context.tenant.vertical === "clinic") {
      const provider = parsed.data.providerName
        ? await this.resolveProvider(context, parsed.data.providerName)
        : null;
      if (parsed.data.providerName && !provider) {
        return failure(
          "That clinician is not listed. Read the available clinicians and ask again.",
        );
      }
      const duration = parsed.data.durationMinutes ?? provider?.slotMinutes ?? 30;
      const availability = await this.clinicAvailability(context, start, duration, provider);
      return availability.available
        ? {
            success: true,
            content: `Available: ${formatSlot(
              start.toISOString(),
              context.tenant.timezone,
            )} is open for a ${duration} minute appointment${
              provider ? ` with ${provider.name}` : ""
            }.`,
          }
        : failure(availabilityMessage(context.tenant.timezone, availability));
    }

    if (!["reservations", "hybrid"].includes(context.tenant.serviceMode)) {
      return failure("Reservation availability is not enabled for this workspace.");
    }

    const partySize = parsed.data.partySize ?? 2;
    if (partySize > 12) {
      return failure(
        "Parties larger than 12 are not bookable on this line. Take a message for the events team.",
      );
    }
    const availability = checkReservationAvailability({
      tenant: context.tenant,
      agent: context.agent,
      startsAt: start,
      now: this.now(),
      maxDays: 90,
    });
    if (!availability.available) {
      const alternatives = await this.findAlternatives(context, 90, 3);
      return failure(
        `Not available: ${availability.reason}.${alternativeMessage(
          alternatives,
          context.tenant.timezone,
        )}`,
      );
    }
    return {
      success: true,
      content: `Available: ${formatSlot(
        start.toISOString(),
        context.tenant.timezone,
      )} is within business hours for ${partySize} guests.`,
    };
  }

  private async resolveProvider(
    context: { tenant: Tenant },
    name: string,
  ): Promise<Provider | null> {
    const providers = await this.store.listProviders(context.tenant.id);
    const needle = normalize(name);
    return (
      providers.find((provider) => normalize(provider.name) === needle) ??
      providers.find(
        (provider) =>
          provider.active &&
          (normalize(provider.name).includes(needle) || needle.includes(normalize(provider.name))),
      ) ??
      null
    );
  }

  private async bookAppointment(
    args: unknown,
    context: {
      tenant: Tenant;
      agent: Agent;
      call: Call;
      callerPhone: string;
    },
  ): Promise<ToolOutcome> {
    if (context.tenant.vertical !== "clinic") {
      return failure("This tool is not available.");
    }
    const parsed = z
      .object({
        patientName: z.string().trim().min(2).max(100),
        patientPhone: e164Schema.optional(),
        startsAt: z.string().datetime({ offset: true }),
        durationMinutes: z.coerce.number().int().min(15).max(120).optional(),
        reason: z.string().trim().max(300).default("General visit"),
        providerName: z.string().trim().max(100).optional(),
      })
      .safeParse(args);
    if (!parsed.success) {
      return failure(
        "Missing booking details. Collect the patient's full name, a valid time, and the reason for the visit.",
      );
    }

    const provider = parsed.data.providerName
      ? await this.resolveProvider(context, parsed.data.providerName)
      : null;
    if (parsed.data.providerName && !provider) {
      return failure("That clinician is not listed. Confirm the clinician with the caller.");
    }

    const duration = parsed.data.durationMinutes ?? provider?.slotMinutes ?? 30;
    const start = new Date(parsed.data.startsAt);
    const availability = await this.clinicAvailability(context, start, duration, provider);
    if (!availability.available) {
      return failure(availabilityMessage(context.tenant.timezone, availability));
    }

    const timestamp = this.now().toISOString();
    const appointment: Appointment = {
      id: newId("apt"),
      tenantId: context.tenant.id,
      callId: context.call.id,
      providerId: provider?.id ?? null,
      providerName: provider?.name ?? null,
      patientName: parsed.data.patientName,
      patientPhone: parsed.data.patientPhone ?? context.callerPhone,
      startsAt: start.toISOString(),
      durationMinutes: duration,
      reason: parsed.data.reason,
      status: "confirmed",
      source: "phone",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.store.createAppointment(appointment);
    await this.store.addTenantUsage(context.tenant.id, { bookings: 1 });

    const spoken = formatSpokenDateTime(appointment.startsAt, context.tenant.timezone);
    return {
      success: true,
      content: `Success: appointment confirmed for ${appointment.patientName}${
        provider ? ` with ${provider.name}` : ""
      } on ${spoken} for ${appointment.durationMinutes} minutes. Read the details back to the caller.`,
      outcome: `Appointment booked for ${appointment.patientName}`,
      bookingId: appointment.id,
    };
  }

  private async bookReservation(
    args: unknown,
    context: {
      tenant: Tenant;
      agent: Agent;
      call: Call;
      callerPhone: string;
    },
  ): Promise<ToolOutcome> {
    if (
      context.tenant.vertical !== "restaurant" ||
      !["reservations", "hybrid"].includes(context.tenant.serviceMode)
    ) {
      return failure("This tool is not available.");
    }
    const parsed = z
      .object({
        guestName: z.string().trim().min(2).max(100),
        guestPhone: e164Schema.optional(),
        startsAt: z.string().datetime({ offset: true }),
        partySize: z.coerce.number().int().min(1).max(30),
        notes: z.string().trim().max(300).default(""),
      })
      .safeParse(args);
    if (!parsed.success) {
      return failure(
        "Missing reservation details. Collect the guest's full name, party size, and a valid time.",
      );
    }
    if (parsed.data.partySize > 12) {
      return failure(
        "Parties larger than 12 require the events team. Use take_message with the requested date and party size.",
      );
    }

    const start = new Date(parsed.data.startsAt);
    const availability = checkReservationAvailability({
      tenant: context.tenant,
      agent: context.agent,
      startsAt: start,
      now: this.now(),
      maxDays: 90,
    });
    if (!availability.available) {
      const alternatives = await this.findAlternatives(context, 90, 3);
      return failure(
        `Not available: ${availability.reason}.${alternativeMessage(
          alternatives,
          context.tenant.timezone,
        )}`,
      );
    }

    const timestamp = this.now().toISOString();
    const reservation = {
      id: newId("res"),
      tenantId: context.tenant.id,
      callId: context.call.id,
      guestName: parsed.data.guestName,
      guestPhone: parsed.data.guestPhone ?? context.callerPhone,
      startsAt: start.toISOString(),
      partySize: parsed.data.partySize,
      notes: redactSensitiveText(parsed.data.notes),
      status: "confirmed" as const,
      source: "phone" as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.store.createReservation(reservation);
    await this.store.addTenantUsage(context.tenant.id, { bookings: 1 });

    const spoken = formatSpokenDateTime(reservation.startsAt, context.tenant.timezone);
    return {
      success: true,
      content: `Success: table confirmed for ${reservation.guestName}, party of ${reservation.partySize}, on ${spoken}. Read the details back to the caller.`,
      outcome: `Reservation booked for ${reservation.guestName}`,
      bookingId: reservation.id,
    };
  }

  private async takeMessage(
    args: unknown,
    context: { tenant: Tenant; call: Call; callerPhone: string },
  ): Promise<ToolOutcome> {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(100),
        phone: e164Schema.optional(),
        message: z.string().trim().min(3).max(500),
        department: z.enum(["admin", "handover", "supplier", "general"]).default("general"),
        reference: z.string().trim().max(120).nullable().optional(),
      })
      .safeParse(args);
    if (!parsed.success) {
      return failure(
        "Collect the caller's name, a concise request, and the right department before saving.",
      );
    }

    const timestamp = this.now().toISOString();
    const message = {
      id: newId("msg"),
      tenantId: context.tenant.id,
      callId: context.call.id,
      name: parsed.data.name,
      phone: parsed.data.phone ?? context.callerPhone,
      message: redactSensitiveText(parsed.data.message),
      department: parsed.data.department as MessageRoute,
      reference: parsed.data.reference ?? null,
      status: "new" as const,
      createdAt: timestamp,
    };
    await this.store.createMessage(message);
    return {
      success: true,
      content: `Success: callback request saved for ${message.name} and routed to ${
        message.department
      }. Tell the caller the team will follow up at the number on file. Do not promise a time.`,
      outcome: `Callback request taken for ${message.name} (${message.department})`,
      messageId: message.id,
    };
  }

  private async appointmentsForDay(context: { tenant: Tenant }, day: Date): Promise<Appointment[]> {
    return this.store.listAppointments(context.tenant.id, {
      from: startOfLocalDay(context.tenant.timezone, day).toISOString(),
      to: endOfLocalDay(context.tenant.timezone, day).toISOString(),
      limit: 250,
    });
  }

  private async clinicAvailability(
    context: { tenant: Tenant; agent: Agent },
    start: Date,
    durationMinutes: number,
    provider: Provider | null = null,
  ): Promise<{ available: boolean; reason: string; alternatives: string[] }> {
    if (provider && !provider.active) {
      const alternatives = await this.findAlternatives(context, durationMinutes, 3, provider);
      return {
        available: false,
        reason: `${provider.name} is not accepting appointments`,
        alternatives,
      };
    }

    const availability = await checkAppointmentAvailability({
      store: this.store,
      tenant: context.tenant,
      agent: context.agent,
      provider,
      startsAt: start,
      durationMinutes,
      now: this.now(),
      maxDays: 90,
    });
    if (!availability.available) {
      const alternatives = await this.findAlternatives(context, durationMinutes, 3, provider);
      return {
        available: false,
        reason: availability.reason,
        alternatives,
      };
    }
    return { available: true, reason: "", alternatives: [] };
  }

  private async findAlternatives(
    context: { tenant: Tenant; agent: Agent },
    durationMinutes: number,
    count: number,
    provider: Provider | null = null,
  ): Promise<string[]> {
    const now = this.now();
    const slots: string[] = [];
    const hours = provider?.workingHours ?? context.agent.businessHours;

    for (let dayOffset = 0; dayOffset <= 7 && slots.length < count; dayOffset += 1) {
      const dateKey = addDaysToDateKey(localDateKey(now, context.tenant.timezone), dayOffset);
      const weekday = DAY_BY_INDEX[new Date(`${dateKey}T00:00:00Z`).getUTCDay()] as Weekday;
      const schedule = hours[weekday];
      if (schedule.closed) continue;

      const [openHour, openMinute] = schedule.open.split(":").map(Number);
      const [closeHour, closeMinute] = schedule.close.split(":").map(Number);
      const openMinutes = openHour * 60 + openMinute;
      const closeMinutes = closeHour * 60 + closeMinute;

      let appointments: Appointment[] = [];
      if (context.tenant.vertical === "clinic") {
        appointments = await this.appointmentsForDay(
          context,
          zonedDateTime(dateKey, "12:00", context.tenant.timezone),
        );
      }

      for (
        let minute = openMinutes;
        minute + durationMinutes <= closeMinutes && slots.length < count;
        minute += 30
      ) {
        const hour = Math.floor(minute / 60);
        const mins = minute % 60;
        const time = `${String(hour).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
        const candidate = zonedDateTime(dateKey, time, context.tenant.timezone);
        if (candidate.getTime() < now.getTime() + 10 * 60000) continue;

        if (context.tenant.vertical === "clinic") {
          const candidateEnd = addMinutes(candidate, durationMinutes);
          const conflict = appointments.some((appointment) => {
            if (appointment.status === "cancelled" || appointment.status === "no_show") {
              return false;
            }
            if (
              provider &&
              appointment.providerId !== null &&
              appointment.providerId !== provider.id
            ) {
              return false;
            }
            const existingStart = new Date(appointment.startsAt);
            return intervalsOverlap(
              candidate,
              candidateEnd,
              existingStart,
              addMinutes(existingStart, appointment.durationMinutes),
            );
          });
          if (conflict) continue;
        }

        slots.push(formatSlot(candidate.toISOString(), context.tenant.timezone));
      }
    }

    return slots;
  }
}

export interface ToolOutcome {
  success: boolean;
  content: string;
  outcome?: string;
  bookingId?: string;
  messageId?: string;
  orderId?: string;
  endCall?: boolean;
  transfer?: boolean;
}

function failure(content: string): ToolOutcome {
  return { success: false, content };
}

function availabilityMessage(
  timezone: string,
  availability: { reason: string; alternatives: string[] },
): string {
  return `Not available: ${availability.reason}.${alternativeMessage(
    availability.alternatives,
    timezone,
  )}`;
}

function alternativeMessage(alternatives: string[], _timezone: string): string {
  if (alternatives.length === 0) return "";
  return ` Offer these alternatives: ${alternatives.join("; ")}.`;
}
