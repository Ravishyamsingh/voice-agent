import { z } from "zod";
import {
  BOOKING_STATUSES,
  FULFILLMENT_MODES,
  MESSAGE_ROUTES,
  MESSAGE_STATUSES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  ROLES,
  SERVICE_MODES,
  TENANT_STATUSES,
  VERTICALS,
  WEEKDAYS,
} from "./types";

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time such as 09:30");

export const KNOWLEDGE_MAX_CHARACTERS = 12000;
export const KNOWLEDGE_MAX_CHARACTERS_MESSAGE =
  "Please upload a document with 12,000 characters or less.";

const ownerPasswordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .max(128, "Password must be 128 characters or fewer")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[0-9]/, "Password must include a number")
  .regex(/[^A-Za-z0-9]/, "Password must include a symbol");

const dayScheduleSchema = z
  .object({
    closed: z.boolean(),
    open: timeOfDay,
    close: timeOfDay,
  })
  .refine((day) => day.closed || day.open < day.close, {
    message: "Closing time must be after opening time",
    path: ["close"],
  });

export const businessHoursSchema = z.object({
  monday: dayScheduleSchema,
  tuesday: dayScheduleSchema,
  wednesday: dayScheduleSchema,
  thursday: dayScheduleSchema,
  friday: dayScheduleSchema,
  saturday: dayScheduleSchema,
  sunday: dayScheduleSchema,
});

export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code such as USD");

export const timezoneSchema = z
  .string()
  .trim()
  .min(1, "Timezone is required")
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  }, "Select a valid timezone");

export const e164Schema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Use an E.164 number such as +15551234567");

const displayName = z.string().trim().min(2, "Enter at least 2 characters").max(80);

const optionalContact = e164Schema.nullable().optional();

export const routingContactsSchema = z.object({
  admin: optionalContact,
  handover: optionalContact,
  supplier: optionalContact,
});

export const menuItemInputSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(400).default(""),
  priceCents: z.number().int().min(0).max(10000000).nullable().default(null),
  availableQuantity: z.number().int().min(0).max(100000).default(0),
  unit: z.string().trim().min(1).max(20).default("piece"),
  category: z.string().trim().min(1).max(60).default("Menu"),
  pickupNote: z.string().trim().max(200).nullable().default(null),
  deliveryNote: z.string().trim().max(200).nullable().default(null),
  active: z.boolean().default(true),
});

export const menuItemUpdateSchema = menuItemInputSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

export const menuStockAdjustmentSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-100000)
    .max(100000)
    .refine((value) => value !== 0, {
      message: "Stock change cannot be zero",
    }),
});

export const onboardingSchema = z.object({
  businessName: displayName,
  vertical: z.enum(VERTICALS),
  timezone: timezoneSchema,
  currency: currencySchema.optional(),
  serviceMode: z.enum(SERVICE_MODES).optional(),
  phone: e164Schema.nullable().optional(),
  website: z.string().trim().max(200).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  description: z.string().trim().max(1000).optional(),
  greeting: z.string().trim().min(10).max(400).optional(),
  afterHoursMessage: z.string().trim().min(10).max(400).optional(),
  persona: z.string().trim().min(10).max(1600).optional(),
  businessHours: businessHoursSchema.optional(),
  menuItems: z.array(menuItemInputSchema).max(100).default([]),
  knowledgeBase: z
    .string()
    .max(KNOWLEDGE_MAX_CHARACTERS, KNOWLEDGE_MAX_CHARACTERS_MESSAGE)
    .optional(),
  knowledgeDocumentName: z.string().trim().max(200).optional(),
  routing: routingContactsSchema.optional(),
});

export const tenantUpdateSchema = z
  .object({
    name: displayName.optional(),
    timezone: timezoneSchema.optional(),
    currency: currencySchema.optional(),
    phone: e164Schema.nullable().optional(),
    website: z.string().trim().max(200).nullable().optional(),
    address: z.string().trim().max(240).nullable().optional(),
    description: z.string().trim().max(1000).optional(),
    serviceMode: z.enum(SERVICE_MODES).optional(),
    routing: routingContactsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

export const agentUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(60).optional(),
    greeting: z.string().trim().min(10, "Greeting is too short").max(400).optional(),
    persona: z.string().trim().min(10, "Persona is too short").max(1600).optional(),
    voice: z.string().trim().min(2).max(60).optional(),
    language: z.string().trim().min(2).max(12).optional(),
    transferNumber: e164Schema.nullable().optional(),
    businessHours: businessHoursSchema.optional(),
    afterHoursMessage: z.string().trim().min(10).max(400).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

export const phoneNumberCreateSchema = z.object({
  e164: e164Schema,
  label: z.string().trim().min(2).max(60),
  agentId: z.string().trim().min(1),
});

export const appointmentCreateSchema = z.object({
  patientName: z.string().trim().min(2).max(100),
  patientPhone: e164Schema,
  providerId: z.string().trim().min(1).nullable().optional(),
  startsAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(180),
  reason: z.string().trim().max(300).default(""),
  status: z.enum(BOOKING_STATUSES).default("confirmed"),
});

export const providerCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  specialty: z.string().trim().max(100).default(""),
  slotMinutes: z.number().int().min(10).max(120).default(30),
  workingHours: businessHoursSchema.optional(),
  active: z.boolean().default(true),
});

export const providerUpdateSchema = providerCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

export const orderCreateSchema = z.object({
  customerName: z.string().trim().min(2).max(100),
  customerPhone: e164Schema,
  items: z
    .array(
      z.object({
        menuItemId: z.string().trim().min(1),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .max(30),
  fulfillment: z.enum(FULFILLMENT_MODES).default("pickup"),
  address: z.string().trim().max(300).nullable().optional(),
  notes: z.string().trim().max(400).default(""),
  paymentStatus: z.enum(PAYMENT_STATUSES).default("unpaid"),
});

export const orderUpdateSchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
    notes: z.string().trim().max(400).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

export const messageDepartmentSchema = z.object({
  department: z.enum(MESSAGE_ROUTES),
});

export const reservationCreateSchema = z.object({
  guestName: z.string().trim().min(2).max(100),
  guestPhone: e164Schema,
  startsAt: z.string().datetime({ offset: true }),
  partySize: z.number().int().min(1).max(30),
  notes: z.string().trim().max(300).default(""),
  status: z.enum(BOOKING_STATUSES).default("confirmed"),
});

export const bookingStatusSchema = z.object({
  status: z.enum(BOOKING_STATUSES),
});

export const messageStatusSchema = z.object({
  status: z.enum(MESSAGE_STATUSES),
});

export const tenantStatusSchema = z.object({
  status: z.enum(TENANT_STATUSES),
});

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

export const devLoginSchema = z.object({
  role: z.enum(ROLES),
  vertical: z.enum(VERTICALS).default("clinic"),
  tenantId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().toLowerCase().email().optional(),
});

export const devPasswordLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const bookingsQuerySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const knowledgeApplySchema = z.object({
  businessName: displayName.optional(),
  vertical: z.enum(VERTICALS).optional(),
  timezone: timezoneSchema.optional(),
  currency: currencySchema.optional(),
  serviceMode: z.enum(SERVICE_MODES).optional(),
  phone: e164Schema.nullable().optional(),
  website: z.string().trim().max(200).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  description: z.string().trim().max(1000).optional(),
  greeting: z.string().trim().min(10).max(400).optional(),
  afterHoursMessage: z.string().trim().min(10).max(400).optional(),
  persona: z.string().trim().min(10).max(1600).optional(),
  businessHours: businessHoursSchema.optional(),
  routing: routingContactsSchema.optional(),
  menuItems: z
    .array(
      menuItemInputSchema.extend({
        availableQuantity: z.number().int().min(0).max(100000).nullable().default(null),
      }),
    )
    .max(200)
    .optional(),
  knowledgeBase: z
    .string()
    .max(KNOWLEDGE_MAX_CHARACTERS, KNOWLEDGE_MAX_CHARACTERS_MESSAGE)
    .optional(),
  documentName: z.string().trim().max(200).optional(),
  replaceMenu: z.boolean().optional(),
});

export const adminTenantUpdateSchema = tenantStatusSchema;

export const adminTenantCreateSchema = z
  .object({
    name: displayName,
    vertical: z.enum(VERTICALS),
    timezone: timezoneSchema,
    currency: currencySchema.optional(),
    serviceMode: z.enum(SERVICE_MODES).optional(),
    ownerEmail: z.string().trim().toLowerCase().email().optional(),
    ownerName: z.string().trim().min(2).max(80).optional(),
    ownerPassword: ownerPasswordSchema.optional(),
  })
  .superRefine((input, ctx) => {
    const wantsAccount = input.ownerPassword !== undefined || input.ownerName !== undefined;
    if (!wantsAccount) return;
    if (!input.ownerName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ownerName"],
        message: "Owner name is required when creating a client login",
      });
    }
    if (!input.ownerEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ownerEmail"],
        message: "Owner email is required when creating a client login",
      });
    }
    if (!input.ownerPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ownerPassword"],
        message: "Owner password is required when creating a client login",
      });
    }
  });

export type OnboardingInput = z.infer<typeof onboardingSchema>;
export type TenantUpdateInput = z.infer<typeof tenantUpdateSchema>;
export type AgentUpdateInput = z.infer<typeof agentUpdateSchema>;
export type PhoneNumberCreateInput = z.infer<typeof phoneNumberCreateSchema>;
export type AppointmentCreateInput = z.infer<typeof appointmentCreateSchema>;
export type ReservationCreateInput = z.infer<typeof reservationCreateSchema>;
export type BookingStatusInput = z.infer<typeof bookingStatusSchema>;
export type MessageStatusInput = z.infer<typeof messageStatusSchema>;
export type TenantStatusInput = z.infer<typeof tenantStatusSchema>;
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
export type DevLoginInput = z.infer<typeof devLoginSchema>;
export type DevPasswordLoginInput = z.infer<typeof devPasswordLoginSchema>;
export type BusinessHoursInput = z.infer<typeof businessHoursSchema>;
export type DayScheduleInput = z.infer<typeof dayScheduleSchema>;
export type MenuItemInput = z.infer<typeof menuItemInputSchema>;
export type MenuItemUpdateInput = z.infer<typeof menuItemUpdateSchema>;
export type MenuStockAdjustmentInput = z.infer<typeof menuStockAdjustmentSchema>;
export type ProviderCreateInput = z.infer<typeof providerCreateSchema>;
export type ProviderUpdateInput = z.infer<typeof providerUpdateSchema>;
export type OrderCreateInput = z.infer<typeof orderCreateSchema>;
export type OrderUpdateInput = z.infer<typeof orderUpdateSchema>;
export type AdminTenantCreateInput = z.infer<typeof adminTenantCreateSchema>;
export type RoutingContactsInput = z.infer<typeof routingContactsSchema>;
export type KnowledgeApplyInput = z.infer<typeof knowledgeApplySchema>;
