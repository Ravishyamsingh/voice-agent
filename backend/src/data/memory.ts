import type {
  Agent,
  Appointment,
  Call,
  CallbackMessage,
  MenuItem,
  Order,
  OrderStatus,
  PhoneNumber,
  Provider,
  Reservation,
  Tenant,
  TenantUsage,
  UserProfile,
} from "@rapida/shared";
import {
  StoreConflictError,
  StoreNotFoundError,
  type AgentPatch,
  type AppointmentPatch,
  type BookingListOptions,
  type CallListOptions,
  type CallPatch,
  type MenuItemPatch,
  type MenuListOptions,
  type MessageListOptions,
  type MessagePatch,
  type OrderListOptions,
  type OrderPatch,
  type OrderStockLine,
  type ProviderPatch,
  type ReservationPatch,
  type Store,
  type TenantPatch,
  type UserPatch,
} from "./store";
import { seedDemoData } from "./seed";

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class MemoryStore implements Store {
  private readonly tenants = new Map<string, Tenant>();
  private readonly users = new Map<string, UserProfile>();
  private readonly agents = new Map<string, Agent>();
  private readonly phones = new Map<string, PhoneNumber>();
  private readonly calls = new Map<string, Call>();
  private readonly appointments = new Map<string, Appointment>();
  private readonly reservations = new Map<string, Reservation>();
  private readonly messages = new Map<string, CallbackMessage>();
  private readonly menuItems = new Map<string, MenuItem>();
  private readonly orders = new Map<string, Order>();
  private readonly providers = new Map<string, Provider>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async getTenant(id: string): Promise<Tenant | null> {
    return clone(this.tenants.get(id) ?? null);
  }

  async listTenants(limit = 100): Promise<Tenant[]> {
    return clone(
      [...this.tenants.values()]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    );
  }

  async createTenant(tenant: Tenant): Promise<Tenant> {
    if (this.tenants.has(tenant.id)) {
      throw new StoreConflictError("Tenant already exists");
    }
    this.tenants.set(tenant.id, clone(tenant));
    return clone(tenant);
  }

  async updateTenant(id: string, patch: TenantPatch): Promise<Tenant> {
    const existing = this.tenants.get(id);
    if (!existing) throw new StoreNotFoundError("Tenant not found");
    const updated: Tenant = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.tenants.set(id, updated);
    return clone(updated);
  }

  async addTenantUsage(id: string, delta: Partial<TenantUsage>): Promise<void> {
    const existing = this.tenants.get(id);
    if (!existing) throw new StoreNotFoundError("Tenant not found");
    const usage = {
      calls: existing.usage.calls + (delta.calls ?? 0),
      minutes: existing.usage.minutes + (delta.minutes ?? 0),
      bookings: existing.usage.bookings + (delta.bookings ?? 0),
    };
    this.tenants.set(id, { ...existing, usage, updatedAt: this.now().toISOString() });
  }

  async getUser(id: string): Promise<UserProfile | null> {
    return clone(this.users.get(id) ?? null);
  }

  async createUser(user: UserProfile): Promise<UserProfile> {
    if (this.users.has(user.id)) {
      throw new StoreConflictError("User already exists");
    }
    this.users.set(user.id, clone(user));
    return clone(user);
  }

  async updateUser(id: string, patch: UserPatch): Promise<UserProfile> {
    const existing = this.users.get(id);
    if (!existing) throw new StoreNotFoundError("User not found");
    const updated = { ...existing, ...patch };
    this.users.set(id, updated);
    return clone(updated);
  }

  async listUsers(tenantId: string, limit = 100): Promise<UserProfile[]> {
    return clone(
      [...this.users.values()]
        .filter((user) => user.tenantId === tenantId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit),
    );
  }

  async getAgent(tenantId: string, id: string): Promise<Agent | null> {
    const agent = this.agents.get(`${tenantId}:${id}`);
    return clone(agent && agent.tenantId === tenantId ? agent : null);
  }

  async listAgents(tenantId: string): Promise<Agent[]> {
    return clone(
      [...this.agents.values()]
        .filter((agent) => agent.tenantId === tenantId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  }

  async createAgent(agent: Agent): Promise<Agent> {
    const key = `${agent.tenantId}:${agent.id}`;
    if (this.agents.has(key)) throw new StoreConflictError("Agent already exists");
    this.agents.set(key, clone(agent));
    return clone(agent);
  }

  async updateAgent(tenantId: string, id: string, patch: AgentPatch): Promise<Agent> {
    const key = `${tenantId}:${id}`;
    const existing = this.agents.get(key);
    if (!existing) throw new StoreNotFoundError("Agent not found");
    const updated: Agent = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.agents.set(key, updated);
    return clone(updated);
  }

  async getPhoneNumber(e164: string): Promise<PhoneNumber | null> {
    return clone(this.phones.get(e164) ?? null);
  }

  async listPhoneNumbers(tenantId: string): Promise<PhoneNumber[]> {
    return clone(
      [...this.phones.values()]
        .filter((phone) => phone.tenantId === tenantId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  }

  async createPhoneNumber(phone: PhoneNumber): Promise<PhoneNumber> {
    if (this.phones.has(phone.e164)) {
      throw new StoreConflictError("This phone number is already assigned");
    }
    this.phones.set(phone.e164, clone(phone));
    return clone(phone);
  }

  async deletePhoneNumber(e164: string): Promise<void> {
    this.phones.delete(e164);
  }

  async getCall(id: string): Promise<Call | null> {
    return clone(this.calls.get(id) ?? null);
  }

  async listCalls(tenantId: string, options: CallListOptions = {}): Promise<Call[]> {
    return clone(
      [...this.calls.values()]
        .filter((call) => call.tenantId === tenantId)
        .filter((call) => !options.from || call.startedAt >= options.from)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, options.limit ?? 50),
    );
  }

  async createCall(call: Call): Promise<Call> {
    if (this.calls.has(call.id)) throw new StoreConflictError("Call already exists");
    this.calls.set(call.id, clone(call));
    return clone(call);
  }

  async updateCall(id: string, patch: CallPatch): Promise<Call> {
    const existing = this.calls.get(id);
    if (!existing) throw new StoreNotFoundError("Call not found");
    const updated = { ...existing, ...patch };
    this.calls.set(id, updated);
    return clone(updated);
  }

  async getAppointment(tenantId: string, id: string): Promise<Appointment | null> {
    const appointment = this.appointments.get(id);
    return clone(appointment?.tenantId === tenantId ? appointment : null);
  }

  async listAppointments(
    tenantId: string,
    options: BookingListOptions = {},
  ): Promise<Appointment[]> {
    return clone(
      [...this.appointments.values()]
        .filter((appointment) => appointment.tenantId === tenantId)
        .filter((appointment) => !options.from || appointment.startsAt >= options.from)
        .filter((appointment) => !options.to || appointment.startsAt <= options.to)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, options.limit ?? 100),
    );
  }

  async createAppointment(appointment: Appointment): Promise<Appointment> {
    if (this.appointments.has(appointment.id)) {
      throw new StoreConflictError("Appointment already exists");
    }
    this.appointments.set(appointment.id, clone(appointment));
    return clone(appointment);
  }

  async updateAppointment(
    tenantId: string,
    id: string,
    patch: AppointmentPatch,
  ): Promise<Appointment> {
    const existing = this.appointments.get(id);
    if (!existing || existing.tenantId !== tenantId) {
      throw new StoreNotFoundError("Appointment not found");
    }
    const updated: Appointment = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.appointments.set(id, updated);
    return clone(updated);
  }

  async getReservation(tenantId: string, id: string): Promise<Reservation | null> {
    const reservation = this.reservations.get(id);
    return clone(reservation?.tenantId === tenantId ? reservation : null);
  }

  async listReservations(
    tenantId: string,
    options: BookingListOptions = {},
  ): Promise<Reservation[]> {
    return clone(
      [...this.reservations.values()]
        .filter((reservation) => reservation.tenantId === tenantId)
        .filter((reservation) => !options.from || reservation.startsAt >= options.from)
        .filter((reservation) => !options.to || reservation.startsAt <= options.to)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, options.limit ?? 100),
    );
  }

  async createReservation(reservation: Reservation): Promise<Reservation> {
    if (this.reservations.has(reservation.id)) {
      throw new StoreConflictError("Reservation already exists");
    }
    this.reservations.set(reservation.id, clone(reservation));
    return clone(reservation);
  }

  async updateReservation(
    tenantId: string,
    id: string,
    patch: ReservationPatch,
  ): Promise<Reservation> {
    const existing = this.reservations.get(id);
    if (!existing || existing.tenantId !== tenantId) {
      throw new StoreNotFoundError("Reservation not found");
    }
    const updated: Reservation = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.reservations.set(id, updated);
    return clone(updated);
  }

  async getMessage(tenantId: string, id: string): Promise<CallbackMessage | null> {
    const message = this.messages.get(id);
    return clone(message?.tenantId === tenantId ? message : null);
  }

  async listMessages(
    tenantId: string,
    options: MessageListOptions = {},
  ): Promise<CallbackMessage[]> {
    return clone(
      [...this.messages.values()]
        .filter((message) => message.tenantId === tenantId)
        .filter((message) => !options.status || message.status === options.status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, options.limit ?? 50),
    );
  }

  async createMessage(message: CallbackMessage): Promise<CallbackMessage> {
    if (this.messages.has(message.id)) {
      throw new StoreConflictError("Message already exists");
    }
    this.messages.set(message.id, clone(message));
    return clone(message);
  }

  async updateMessage(tenantId: string, id: string, patch: MessagePatch): Promise<CallbackMessage> {
    const existing = this.messages.get(id);
    if (!existing || existing.tenantId !== tenantId) {
      throw new StoreNotFoundError("Message not found");
    }
    const updated = { ...existing, ...patch };
    this.messages.set(id, updated);
    return clone(updated);
  }

  async getMenuItem(tenantId: string, id: string): Promise<MenuItem | null> {
    const item = this.menuItems.get(`${tenantId}:${id}`);
    return clone(item ?? null);
  }

  async listMenuItems(tenantId: string, options: MenuListOptions = {}): Promise<MenuItem[]> {
    return clone(
      [...this.menuItems.values()]
        .filter((item) => item.tenantId === tenantId)
        .filter((item) => options.includeInactive || item.active)
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }

  async createMenuItem(item: MenuItem): Promise<MenuItem> {
    const key = `${item.tenantId}:${item.id}`;
    if (this.menuItems.has(key)) throw new StoreConflictError("Menu item already exists");
    this.menuItems.set(key, clone(item));
    return clone(item);
  }

  async updateMenuItem(tenantId: string, id: string, patch: MenuItemPatch): Promise<MenuItem> {
    const key = `${tenantId}:${id}`;
    const existing = this.menuItems.get(key);
    if (!existing) throw new StoreNotFoundError("Menu item not found");
    const updated: MenuItem = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.menuItems.set(key, updated);
    return clone(updated);
  }

  async adjustMenuItemStock(tenantId: string, id: string, delta: number): Promise<MenuItem> {
    const key = `${tenantId}:${id}`;
    const existing = this.menuItems.get(key);
    if (!existing) throw new StoreNotFoundError("Menu item not found");
    const next = existing.availableQuantity + delta;
    if (next < 0) {
      throw new StoreConflictError(`Only ${existing.availableQuantity} left of ${existing.name}`);
    }
    const updated: MenuItem = {
      ...existing,
      availableQuantity: next,
      updatedAt: this.now().toISOString(),
    };
    this.menuItems.set(key, updated);
    return clone(updated);
  }

  async getOrder(tenantId: string, id: string): Promise<Order | null> {
    const order = this.orders.get(id);
    return clone(order?.tenantId === tenantId ? order : null);
  }

  async listOrders(tenantId: string, options: OrderListOptions = {}): Promise<Order[]> {
    return clone(
      [...this.orders.values()]
        .filter((order) => order.tenantId === tenantId)
        .filter((order) => !options.status || order.status === options.status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, options.limit ?? 100),
    );
  }

  async createOrder(order: Order): Promise<Order> {
    if (this.orders.has(order.id)) throw new StoreConflictError("Order already exists");
    this.orders.set(order.id, clone(order));
    return clone(order);
  }

  async createOrderWithStock(order: Order, stock: OrderStockLine[]): Promise<Order> {
    if (this.orders.has(order.id)) throw new StoreConflictError("Order already exists");

    const quantities = new Map<string, number>();
    for (const line of stock) {
      quantities.set(line.menuItemId, (quantities.get(line.menuItemId) ?? 0) + line.quantity);
    }

    const items = [...quantities.entries()].map(([menuItemId, quantity]) => {
      const item = this.menuItems.get(`${order.tenantId}:${menuItemId}`);
      if (!item) throw new StoreNotFoundError("Menu item not found");
      if (!item.active) throw new StoreConflictError(`${item.name} is no longer available`);
      if (item.availableQuantity < quantity) {
        throw new StoreConflictError(`Only ${item.availableQuantity} left of ${item.name}`);
      }
      return { item, quantity };
    });

    for (const { item, quantity } of items) {
      this.menuItems.set(`${order.tenantId}:${item.id}`, {
        ...item,
        availableQuantity: item.availableQuantity - quantity,
        updatedAt: this.now().toISOString(),
      });
    }
    this.orders.set(order.id, clone(order));
    return clone(order);
  }

  async updateOrder(
    tenantId: string,
    id: string,
    patch: OrderPatch,
    expectedStatus?: OrderStatus,
  ): Promise<Order> {
    const existing = this.orders.get(id);
    if (!existing || existing.tenantId !== tenantId) {
      throw new StoreNotFoundError("Order not found");
    }
    if (expectedStatus !== undefined && existing.status !== expectedStatus) {
      throw new StoreConflictError("Order changed before it could be updated");
    }
    const updated: Order = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.orders.set(id, updated);
    return clone(updated);
  }

  async cancelOrder(tenantId: string, id: string, patch: OrderPatch = {}): Promise<Order> {
    const existing = this.orders.get(id);
    if (!existing || existing.tenantId !== tenantId) {
      throw new StoreNotFoundError("Order not found");
    }
    if (existing.status === "completed") {
      throw new StoreConflictError("A completed order cannot be cancelled");
    }
    if (existing.status === "cancelled") {
      return this.updateOrder(tenantId, id, { ...patch, status: "cancelled" }, "cancelled");
    }

    const quantities = new Map<string, number>();
    for (const line of existing.items) {
      quantities.set(line.menuItemId, (quantities.get(line.menuItemId) ?? 0) + line.quantity);
    }
    const items = [...quantities.entries()].map(([menuItemId, quantity]) => {
      const item = this.menuItems.get(`${tenantId}:${menuItemId}`);
      if (!item) throw new StoreNotFoundError("Menu item not found");
      return { item, quantity };
    });

    for (const { item, quantity } of items) {
      this.menuItems.set(`${tenantId}:${item.id}`, {
        ...item,
        availableQuantity: item.availableQuantity + quantity,
        updatedAt: this.now().toISOString(),
      });
    }
    const updated: Order = {
      ...existing,
      ...patch,
      status: "cancelled",
      updatedAt: this.now().toISOString(),
    };
    this.orders.set(id, updated);
    return clone(updated);
  }

  async getProvider(tenantId: string, id: string): Promise<Provider | null> {
    const provider = this.providers.get(`${tenantId}:${id}`);
    return clone(provider ?? null);
  }

  async listProviders(tenantId: string): Promise<Provider[]> {
    return clone(
      [...this.providers.values()]
        .filter((provider) => provider.tenantId === tenantId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }

  async createProvider(provider: Provider): Promise<Provider> {
    const key = `${provider.tenantId}:${provider.id}`;
    if (this.providers.has(key)) throw new StoreConflictError("Provider already exists");
    this.providers.set(key, clone(provider));
    return clone(provider);
  }

  async updateProvider(tenantId: string, id: string, patch: ProviderPatch): Promise<Provider> {
    const key = `${tenantId}:${id}`;
    const existing = this.providers.get(key);
    if (!existing) throw new StoreNotFoundError("Provider not found");
    const updated: Provider = {
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    };
    this.providers.set(key, updated);
    return clone(updated);
  }
}

export async function createMemoryStore(
  options: {
    seed?: boolean;
    now?: () => Date;
  } = {},
): Promise<MemoryStore> {
  const store = new MemoryStore(options.now);
  if (options.seed) {
    await seedDemoData(store, options.now?.() ?? new Date());
  }
  return store;
}
