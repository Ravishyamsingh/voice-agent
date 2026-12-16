import type {
  Agent,
  Appointment,
  Call,
  CallbackMessage,
  MenuItem,
  MessageRoute,
  MessageStatus,
  Order,
  OrderStatus,
  PhoneNumber,
  Provider,
  Reservation,
  Tenant,
  TenantUsage,
  UserProfile,
} from "@rapida/shared";

export interface CallListOptions {
  from?: string;
  limit?: number;
}

export interface BookingListOptions {
  from?: string;
  to?: string;
  limit?: number;
}

export interface MessageListOptions {
  status?: MessageStatus;
  limit?: number;
}

export interface OrderListOptions {
  status?: OrderStatus;
  limit?: number;
}

export interface MenuListOptions {
  includeInactive?: boolean;
}

export type TenantPatch = Partial<
  Pick<
    Tenant,
    | "name"
    | "vertical"
    | "timezone"
    | "currency"
    | "phone"
    | "website"
    | "address"
    | "status"
    | "description"
    | "serviceMode"
    | "routing"
    | "pendingOwnerEmail"
    | "knowledgeDocumentName"
    | "knowledgeBaseText"
  >
>;

export type MenuItemPatch = Partial<
  Pick<
    MenuItem,
    | "name"
    | "description"
    | "priceCents"
    | "availableQuantity"
    | "unit"
    | "category"
    | "pickupNote"
    | "deliveryNote"
    | "active"
  >
>;

export type OrderPatch = Partial<Pick<Order, "status" | "paymentStatus" | "notes">>;

export interface OrderStockLine {
  menuItemId: string;
  quantity: number;
}

export type MessagePatch = {
  status?: MessageStatus;
  department?: MessageRoute;
};

export type ProviderPatch = Partial<
  Pick<Provider, "name" | "specialty" | "slotMinutes" | "workingHours" | "active">
>;

export type UserPatch = Partial<Pick<UserProfile, "name" | "lastSeenAt">>;

export type AgentPatch = Partial<
  Pick<
    Agent,
    | "name"
    | "greeting"
    | "persona"
    | "voice"
    | "language"
    | "transferNumber"
    | "businessHours"
    | "afterHoursMessage"
    | "enabled"
  >
>;

export type CallPatch = Partial<
  Pick<
    Call,
    | "agentId"
    | "from"
    | "to"
    | "status"
    | "endedAt"
    | "durationSeconds"
    | "transcript"
    | "outcome"
    | "bookingId"
    | "messageId"
  >
>;

export type AppointmentPatch = Partial<
  Pick<Appointment, "startsAt" | "durationMinutes" | "reason" | "status">
>;

export type ReservationPatch = Partial<
  Pick<Reservation, "startsAt" | "partySize" | "notes" | "status">
>;

export interface Store {
  getTenant(id: string): Promise<Tenant | null>;
  listTenants(limit?: number): Promise<Tenant[]>;
  createTenant(tenant: Tenant): Promise<Tenant>;
  updateTenant(id: string, patch: TenantPatch): Promise<Tenant>;
  addTenantUsage(id: string, delta: Partial<TenantUsage>): Promise<void>;

  getUser(id: string): Promise<UserProfile | null>;
  createUser(user: UserProfile): Promise<UserProfile>;
  updateUser(id: string, patch: UserPatch): Promise<UserProfile>;
  listUsers(tenantId: string, limit?: number): Promise<UserProfile[]>;

  getAgent(tenantId: string, id: string): Promise<Agent | null>;
  listAgents(tenantId: string): Promise<Agent[]>;
  createAgent(agent: Agent): Promise<Agent>;
  updateAgent(tenantId: string, id: string, patch: AgentPatch): Promise<Agent>;

  getPhoneNumber(e164: string): Promise<PhoneNumber | null>;
  listPhoneNumbers(tenantId: string): Promise<PhoneNumber[]>;
  createPhoneNumber(phone: PhoneNumber): Promise<PhoneNumber>;
  deletePhoneNumber(e164: string): Promise<void>;

  getCall(id: string): Promise<Call | null>;
  listCalls(tenantId: string, options?: CallListOptions): Promise<Call[]>;
  createCall(call: Call): Promise<Call>;
  updateCall(id: string, patch: CallPatch): Promise<Call>;

  getAppointment(tenantId: string, id: string): Promise<Appointment | null>;
  listAppointments(tenantId: string, options?: BookingListOptions): Promise<Appointment[]>;
  createAppointment(appointment: Appointment): Promise<Appointment>;
  updateAppointment(tenantId: string, id: string, patch: AppointmentPatch): Promise<Appointment>;

  getReservation(tenantId: string, id: string): Promise<Reservation | null>;
  listReservations(tenantId: string, options?: BookingListOptions): Promise<Reservation[]>;
  createReservation(reservation: Reservation): Promise<Reservation>;
  updateReservation(tenantId: string, id: string, patch: ReservationPatch): Promise<Reservation>;

  getMessage(tenantId: string, id: string): Promise<CallbackMessage | null>;
  listMessages(tenantId: string, options?: MessageListOptions): Promise<CallbackMessage[]>;
  createMessage(message: CallbackMessage): Promise<CallbackMessage>;
  updateMessage(tenantId: string, id: string, patch: MessagePatch): Promise<CallbackMessage>;

  getMenuItem(tenantId: string, id: string): Promise<MenuItem | null>;
  listMenuItems(tenantId: string, options?: MenuListOptions): Promise<MenuItem[]>;
  createMenuItem(item: MenuItem): Promise<MenuItem>;
  updateMenuItem(tenantId: string, id: string, patch: MenuItemPatch): Promise<MenuItem>;
  adjustMenuItemStock(tenantId: string, id: string, delta: number): Promise<MenuItem>;

  getOrder(tenantId: string, id: string): Promise<Order | null>;
  listOrders(tenantId: string, options?: OrderListOptions): Promise<Order[]>;
  createOrder(order: Order): Promise<Order>;
  createOrderWithStock(order: Order, stock: OrderStockLine[]): Promise<Order>;
  updateOrder(
    tenantId: string,
    id: string,
    patch: OrderPatch,
    expectedStatus?: OrderStatus,
  ): Promise<Order>;
  cancelOrder(tenantId: string, id: string, patch?: OrderPatch): Promise<Order>;

  getProvider(tenantId: string, id: string): Promise<Provider | null>;
  listProviders(tenantId: string): Promise<Provider[]>;
  createProvider(provider: Provider): Promise<Provider>;
  updateProvider(tenantId: string, id: string, patch: ProviderPatch): Promise<Provider>;
}

export class StoreConflictError extends Error {
  constructor(message = "An item with these keys already exists") {
    super(message);
    this.name = "StoreConflictError";
  }
}

export class StoreNotFoundError extends Error {
  constructor(message = "Item not found") {
    super(message);
    this.name = "StoreNotFoundError";
  }
}
