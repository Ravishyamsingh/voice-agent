export const VERTICALS = ["clinic", "restaurant"] as const;
export type Vertical = (typeof VERTICALS)[number];

export const ROLES = ["platform_admin", "user"] as const;
export type Role = (typeof ROLES)[number];

export const TENANT_STATUSES = ["active", "suspended"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const CALL_STATUSES = [
  "ringing",
  "in_progress",
  "completed",
  "failed",
  "no_answer",
  "busy",
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const BOOKING_STATUSES = ["confirmed", "cancelled", "completed", "no_show"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const MESSAGE_STATUSES = ["new", "handled"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const SERVICE_MODES = ["appointments", "reservations", "orders", "hybrid"] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number];

export const MESSAGE_ROUTES = ["admin", "handover", "supplier", "general"] as const;
export type MessageRoute = (typeof MESSAGE_ROUTES)[number];

export const FULFILLMENT_MODES = ["pickup", "delivery"] as const;
export type FulfillmentMode = (typeof FULFILLMENT_MODES)[number];

export const ORDER_STATUSES = ["pending", "confirmed", "ready", "completed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ["unpaid", "paid", "refund_pending"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface DaySchedule {
  closed: boolean;
  open: string;
  close: string;
}

export type BusinessHours = Record<Weekday, DaySchedule>;

export interface TenantUsage {
  calls: number;
  minutes: number;
  bookings: number;
}

export interface RoutingContacts {
  admin: string | null;
  handover: string | null;
  supplier: string | null;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  vertical: Vertical;
  serviceMode: ServiceMode;
  timezone: string;
  currency: string;
  status: TenantStatus;
  plan: "free";
  phone: string | null;
  website: string | null;
  address: string | null;
  description: string;
  routing: RoutingContacts;
  pendingOwnerEmail: string | null;
  knowledgeDocumentName: string | null;
  knowledgeBaseText: string | null;
  usage: TenantUsage;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: Role;
  tenantId: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface Agent {
  id: string;
  tenantId: string;
  name: string;
  greeting: string;
  persona: string;
  voice: string;
  language: string;
  transferNumber: string | null;
  businessHours: BusinessHours;
  afterHoursMessage: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PhoneNumber {
  e164: string;
  tenantId: string;
  agentId: string;
  label: string;
  provider: "twilio";
  createdAt: string;
}

export interface TranscriptMessage {
  role: "caller" | "assistant" | "tool";
  text: string;
  at: string;
}

export interface Call {
  id: string;
  tenantId: string;
  agentId: string | null;
  direction: "inbound";
  from: string;
  to: string;
  status: CallStatus;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  transcript: TranscriptMessage[];
  outcome: string | null;
  bookingId: string | null;
  messageId: string | null;
}

export interface Provider {
  id: string;
  tenantId: string;
  name: string;
  specialty: string;
  slotMinutes: number;
  workingHours: BusinessHours;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Appointment {
  id: string;
  tenantId: string;
  callId: string | null;
  providerId: string | null;
  providerName: string | null;
  patientName: string;
  patientPhone: string;
  startsAt: string;
  durationMinutes: number;
  reason: string;
  status: BookingStatus;
  source: "phone" | "dashboard";
  createdAt: string;
  updatedAt: string;
}

export interface Reservation {
  id: string;
  tenantId: string;
  callId: string | null;
  guestName: string;
  guestPhone: string;
  startsAt: string;
  partySize: number;
  notes: string;
  status: BookingStatus;
  source: "phone" | "dashboard";
  createdAt: string;
  updatedAt: string;
}

export interface CallbackMessage {
  id: string;
  tenantId: string;
  callId: string | null;
  name: string;
  phone: string;
  message: string;
  department: MessageRoute;
  reference: string | null;
  status: MessageStatus;
  createdAt: string;
}

export interface MenuItem {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  priceCents: number | null;
  availableQuantity: number;
  unit: string;
  category: string;
  pickupNote: string | null;
  deliveryNote: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPriceCents: number | null;
}

export interface Order {
  id: string;
  tenantId: string;
  callId: string | null;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  items: OrderItem[];
  totalCents: number | null;
  fulfillment: FulfillmentMode;
  address: string | null;
  notes: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardBooking {
  id: string;
  type: "appointment" | "reservation";
  name: string;
  detail: string;
  startsAt: string;
  status: BookingStatus;
}

export interface DashboardSummary {
  callsToday: number;
  callsThisWeek: number;
  answerRate: number;
  minutesHandled: number;
  bookingsUpcoming: number;
  newMessages: number;
  ordersToday: number;
  lowStockItems: number;
  callsByDay: Array<{ date: string; count: number }>;
  recentCalls: Call[];
  upcomingBookings: DashboardBooking[];
}

export interface KnowledgeMenuDraft {
  name: string;
  description: string;
  priceCents: number | null;
  availableQuantity: number | null;
  unit: string;
  category: string;
}

export interface KnowledgeProfile {
  businessName: string | null;
  vertical: Vertical | null;
  serviceMode: ServiceMode | null;
  timezone: string | null;
  phone: string | null;
  website: string | null;
  address: string | null;
  description: string | null;
  greeting: string | null;
  afterHoursMessage: string | null;
  persona: string | null;
  businessHours: BusinessHours | null;
  menuItems: KnowledgeMenuDraft[];
  missingFields: string[];
}

export interface KnowledgeAnalysis {
  profile: KnowledgeProfile;
  documentName: string;
  characterCount: number;
  source: "gemini" | "document";
  text: string;
}

export interface MeResponse {
  profile: UserProfile | null;
  tenant: Tenant | null;
  needsOnboarding: boolean;
  isPlatformAdmin: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ListResponse<T> {
  items: T[];
}

export interface TenantSummary extends Tenant {
  agentCount: number;
  phoneCount: number;
}
