import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";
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
import type { AppConfig } from "../config";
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

interface BaseItem {
  pk: string;
  sk: string;
  entity: string;
  gsi1pk?: string;
  gsi1sk?: string;
}

type Item<T> = T & BaseItem;

// Keep this in sync with the GSI name in template.yaml. DynamoDB index names
// are case-sensitive, so the in-memory store would not expose this mismatch.
const INDEX = "GSI1";

function stripKeys<T>(item: Record<string, unknown> | undefined): T | null {
  if (!item) return null;
  const { pk, sk, entity, gsi1pk, gsi1sk, ...rest } = item;
  void pk;
  void sk;
  void entity;
  void gsi1pk;
  void gsi1sk;
  return rest as T;
}

function updateParts(
  patch: Record<string, unknown>,
  extraValues?: Record<string, unknown>,
): {
  UpdateExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
} {
  const fields = Object.entries(patch).filter(([, value]) => value !== undefined);
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = { ...extraValues };

  const assignments = fields.map(([key, value], index) => {
    names[`#f${index}`] = key;
    values[`:v${index}`] = value;
    return `#f${index} = :v${index}`;
  });

  return {
    UpdateExpression: `SET ${assignments.join(", ")}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };
}

function isConditionalFailure(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "ConditionalCheckFailedException"
  );
}

export class DynamoStore implements Store {
  private readonly client: DynamoDBDocumentClient;
  private readonly tableName: string;

  constructor(config: AppConfig, client?: DynamoDBDocumentClient) {
    this.tableName = config.tableName;
    this.client =
      client ??
      DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.region, maxAttempts: 3 }), {
        marshallOptions: { removeUndefinedValues: true },
      });
  }

  private async query(
    input: Omit<QueryCommandInput, "TableName">,
  ): Promise<Record<string, unknown>[]> {
    const result = await this.client.send(
      new QueryCommand({ ...input, TableName: this.tableName }),
    );
    return (result.Items ?? []) as Record<string, unknown>[];
  }

  async getTenant(id: string): Promise<Tenant | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `TENANT#${id}`, sk: "PROFILE" },
      }),
    );
    return stripKeys<Tenant>(result.Item);
  }

  async listTenants(limit = 100): Promise<Tenant[]> {
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": "TENANTS" },
      ScanIndexForward: false,
      Limit: limit,
    });
    return items
      .map((item) => stripKeys<Tenant>(item))
      .filter((tenant): tenant is Tenant => tenant !== null);
  }

  async createTenant(tenant: Tenant): Promise<Tenant> {
    const item: Item<Tenant> = {
      ...tenant,
      pk: `TENANT#${tenant.id}`,
      sk: "PROFILE",
      entity: "tenant",
      gsi1pk: "TENANTS",
      gsi1sk: `${tenant.createdAt}#${tenant.id}`,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Tenant already exists");
      throw error;
    }
    return tenant;
  }

  async updateTenant(id: string, patch: TenantPatch): Promise<Tenant> {
    const parts = updateParts({
      ...patch,
      updatedAt: new Date().toISOString(),
    });
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `TENANT#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk)",
          ReturnValues: "ALL_NEW",
          ...parts,
        }),
      );
      return stripKeys<Tenant>(result.Attributes) as Tenant;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Tenant not found");
      throw error;
    }
  }

  async addTenantUsage(id: string, delta: Partial<TenantUsage>): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `TENANT#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk)",
          UpdateExpression:
            "SET #usage.#calls = #usage.#calls + :calls, #usage.#minutes = #usage.#minutes + :minutes, #usage.#bookings = #usage.#bookings + :bookings, #updatedAt = :updatedAt",
          ExpressionAttributeNames: {
            "#usage": "usage",
            "#calls": "calls",
            "#minutes": "minutes",
            "#bookings": "bookings",
            "#updatedAt": "updatedAt",
          },
          ExpressionAttributeValues: {
            ":calls": delta.calls ?? 0,
            ":minutes": delta.minutes ?? 0,
            ":bookings": delta.bookings ?? 0,
            ":updatedAt": new Date().toISOString(),
          },
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Tenant not found");
      throw error;
    }
  }

  async getUser(id: string): Promise<UserProfile | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${id}`, sk: "PROFILE" },
      }),
    );
    return stripKeys<UserProfile>(result.Item);
  }

  async createUser(user: UserProfile): Promise<UserProfile> {
    const tenantGroup = user.tenantId ?? "PLATFORM";
    const item: Item<UserProfile> = {
      ...user,
      pk: `USER#${user.id}`,
      sk: "PROFILE",
      entity: "user",
      gsi1pk: `TENANT#${tenantGroup}#USERS`,
      gsi1sk: user.email,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("User already exists");
      throw error;
    }
    return user;
  }

  async updateUser(id: string, patch: UserPatch): Promise<UserProfile> {
    const parts = updateParts(patch);
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `USER#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk)",
          ReturnValues: "ALL_NEW",
          ...parts,
        }),
      );
      return stripKeys<UserProfile>(result.Attributes) as UserProfile;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("User not found");
      throw error;
    }
  }

  async listUsers(tenantId: string, limit = 100): Promise<UserProfile[]> {
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}#USERS` },
      Limit: limit,
    });
    return items
      .map((item) => stripKeys<UserProfile>(item))
      .filter((user): user is UserProfile => user !== null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getAgent(tenantId: string, id: string): Promise<Agent | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `TENANT#${tenantId}`, sk: `AGENT#${id}` },
      }),
    );
    return stripKeys<Agent>(result.Item);
  }

  async listAgents(tenantId: string): Promise<Agent[]> {
    const items = await this.query({
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}`, ":prefix": "AGENT#" },
    });
    return items
      .map((item) => stripKeys<Agent>(item))
      .filter((agent): agent is Agent => agent !== null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createAgent(agent: Agent): Promise<Agent> {
    const item: Item<Agent> = {
      ...agent,
      pk: `TENANT#${agent.tenantId}`,
      sk: `AGENT#${agent.id}`,
      entity: "agent",
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Agent already exists");
      throw error;
    }
    return agent;
  }

  async updateAgent(tenantId: string, id: string, patch: AgentPatch): Promise<Agent> {
    const parts = updateParts({ ...patch, updatedAt: new Date().toISOString() });
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `TENANT#${tenantId}`, sk: `AGENT#${id}` },
          ConditionExpression: "attribute_exists(pk)",
          ReturnValues: "ALL_NEW",
          ...parts,
        }),
      );
      return stripKeys<Agent>(result.Attributes) as Agent;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Agent not found");
      throw error;
    }
  }

  async getPhoneNumber(e164: string): Promise<PhoneNumber | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `PHONE#${e164}`, sk: "PROFILE" },
      }),
    );
    return stripKeys<PhoneNumber>(result.Item);
  }

  async listPhoneNumbers(tenantId: string): Promise<PhoneNumber[]> {
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}#PHONES` },
    });
    return items
      .map((item) => stripKeys<PhoneNumber>(item))
      .filter((phone): phone is PhoneNumber => phone !== null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createPhoneNumber(phone: PhoneNumber): Promise<PhoneNumber> {
    const item: Item<PhoneNumber> = {
      ...phone,
      pk: `PHONE#${phone.e164}`,
      sk: "PROFILE",
      entity: "phone",
      gsi1pk: `TENANT#${phone.tenantId}#PHONES`,
      gsi1sk: phone.e164,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new StoreConflictError("This phone number is already assigned");
      }
      throw error;
    }
    return phone;
  }

  async deletePhoneNumber(e164: string): Promise<void> {
    await this.client.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { pk: `PHONE#${e164}`, sk: "PROFILE" },
      }),
    );
  }

  async getCall(id: string): Promise<Call | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `CALL#${id}`, sk: "PROFILE" },
      }),
    );
    return stripKeys<Call>(result.Item);
  }

  async listCalls(tenantId: string, options: CallListOptions = {}): Promise<Call[]> {
    const values: Record<string, unknown> = { ":pk": `TENANT#${tenantId}#CALLS` };
    let keyCondition = "gsi1pk = :pk";
    if (options.from) {
      keyCondition += " AND gsi1sk >= :from";
      values[":from"] = options.from;
    }
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: keyCondition,
      ExpressionAttributeValues: values,
      ScanIndexForward: false,
      Limit: options.limit ?? 50,
    });
    return items.map((item) => stripKeys<Call>(item)).filter((call): call is Call => call !== null);
  }

  async createCall(call: Call): Promise<Call> {
    const item: Item<Call> = {
      ...call,
      pk: `CALL#${call.id}`,
      sk: "PROFILE",
      entity: "call",
      gsi1pk: `TENANT#${call.tenantId}#CALLS`,
      gsi1sk: `${call.startedAt}#${call.id}`,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Call already exists");
      throw error;
    }
    return call;
  }

  async updateCall(id: string, patch: CallPatch): Promise<Call> {
    const parts = updateParts(patch);
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `CALL#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk)",
          ReturnValues: "ALL_NEW",
          ...parts,
        }),
      );
      return stripKeys<Call>(result.Attributes) as Call;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Call not found");
      throw error;
    }
  }

  async getAppointment(tenantId: string, id: string): Promise<Appointment | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `APPOINTMENT#${id}`, sk: "PROFILE" },
      }),
    );
    const appointment = stripKeys<Appointment>(result.Item);
    return appointment?.tenantId === tenantId ? appointment : null;
  }

  private async listBookings<T>(
    tenantId: string,
    kind: "APPOINTMENTS" | "RESERVATIONS",
    options: BookingListOptions,
  ): Promise<T[]> {
    const values: Record<string, unknown> = { ":pk": `TENANT#${tenantId}#${kind}` };
    let keyCondition = "gsi1pk = :pk";
    if (options.from && options.to) {
      keyCondition += " AND gsi1sk BETWEEN :from AND :to";
      values[":from"] = options.from;
      values[":to"] = `${options.to}~`;
    } else if (options.from) {
      keyCondition += " AND gsi1sk >= :from";
      values[":from"] = options.from;
    } else if (options.to) {
      keyCondition += " AND gsi1sk <= :to";
      values[":to"] = `${options.to}~`;
    }
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: keyCondition,
      ExpressionAttributeValues: values,
      Limit: options.limit ?? 100,
    });
    return items.map((item) => stripKeys<T>(item)).filter((item): item is T => item !== null);
  }

  async listAppointments(
    tenantId: string,
    options: BookingListOptions = {},
  ): Promise<Appointment[]> {
    return this.listBookings<Appointment>(tenantId, "APPOINTMENTS", options);
  }

  async createAppointment(appointment: Appointment): Promise<Appointment> {
    const item: Item<Appointment> = {
      ...appointment,
      pk: `APPOINTMENT#${appointment.id}`,
      sk: "PROFILE",
      entity: "appointment",
      gsi1pk: `TENANT#${appointment.tenantId}#APPOINTMENTS`,
      gsi1sk: `${appointment.startsAt}#${appointment.id}`,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new StoreConflictError("Appointment already exists");
      }
      throw error;
    }
    return appointment;
  }

  async updateAppointment(
    tenantId: string,
    id: string,
    patch: AppointmentPatch,
  ): Promise<Appointment> {
    const values: Record<string, unknown> = { ":tenantId": tenantId };
    const extraPatch: Record<string, unknown> = {
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    if (patch.startsAt) {
      extraPatch.gsi1sk = `${patch.startsAt}#${id}`;
    }
    const parts = updateParts(extraPatch);
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `APPOINTMENT#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk) AND tenantId = :tenantId",
          ExpressionAttributeValues: { ...parts.ExpressionAttributeValues, ...values },
          ExpressionAttributeNames: parts.ExpressionAttributeNames,
          UpdateExpression: parts.UpdateExpression,
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<Appointment>(result.Attributes) as Appointment;
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new StoreNotFoundError("Appointment not found");
      }
      throw error;
    }
  }

  async getReservation(tenantId: string, id: string): Promise<Reservation | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `RESERVATION#${id}`, sk: "PROFILE" },
      }),
    );
    const reservation = stripKeys<Reservation>(result.Item);
    return reservation?.tenantId === tenantId ? reservation : null;
  }

  async listReservations(
    tenantId: string,
    options: BookingListOptions = {},
  ): Promise<Reservation[]> {
    return this.listBookings<Reservation>(tenantId, "RESERVATIONS", options);
  }

  async createReservation(reservation: Reservation): Promise<Reservation> {
    const item: Item<Reservation> = {
      ...reservation,
      pk: `RESERVATION#${reservation.id}`,
      sk: "PROFILE",
      entity: "reservation",
      gsi1pk: `TENANT#${reservation.tenantId}#RESERVATIONS`,
      gsi1sk: `${reservation.startsAt}#${reservation.id}`,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new StoreConflictError("Reservation already exists");
      }
      throw error;
    }
    return reservation;
  }

  async updateReservation(
    tenantId: string,
    id: string,
    patch: ReservationPatch,
  ): Promise<Reservation> {
    const extraPatch: Record<string, unknown> = {
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    if (patch.startsAt) {
      extraPatch.gsi1sk = `${patch.startsAt}#${id}`;
    }
    const parts = updateParts(extraPatch);
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `RESERVATION#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk) AND tenantId = :tenantId",
          ExpressionAttributeValues: {
            ...parts.ExpressionAttributeValues,
            ":tenantId": tenantId,
          },
          ExpressionAttributeNames: parts.ExpressionAttributeNames,
          UpdateExpression: parts.UpdateExpression,
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<Reservation>(result.Attributes) as Reservation;
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new StoreNotFoundError("Reservation not found");
      }
      throw error;
    }
  }

  async getMessage(tenantId: string, id: string): Promise<CallbackMessage | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `MESSAGE#${id}`, sk: "PROFILE" },
      }),
    );
    const message = stripKeys<CallbackMessage>(result.Item);
    return message?.tenantId === tenantId ? message : null;
  }

  async listMessages(
    tenantId: string,
    options: MessageListOptions = {},
  ): Promise<CallbackMessage[]> {
    const input: Omit<QueryCommandInput, "TableName"> = {
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}#MESSAGES` },
      ScanIndexForward: false,
      Limit: options.limit ?? 50,
    };
    if (options.status) {
      input.FilterExpression = "#status = :status";
      input.ExpressionAttributeNames = { "#status": "status" };
      input.ExpressionAttributeValues = {
        ...input.ExpressionAttributeValues,
        ":status": options.status,
      };
    }
    const items = await this.query(input);
    return items
      .map((item) => stripKeys<CallbackMessage>(item))
      .filter((message): message is CallbackMessage => message !== null);
  }

  async createMessage(message: CallbackMessage): Promise<CallbackMessage> {
    const item: Item<CallbackMessage> = {
      ...message,
      pk: `MESSAGE#${message.id}`,
      sk: "PROFILE",
      entity: "message",
      gsi1pk: `TENANT#${message.tenantId}#MESSAGES`,
      gsi1sk: message.createdAt,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: item,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Message already exists");
      throw error;
    }
    return message;
  }

  async updateMessage(tenantId: string, id: string, patch: MessagePatch): Promise<CallbackMessage> {
    const parts = updateParts({ ...patch });
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `MESSAGE#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk) AND tenantId = :tenantId",
          ExpressionAttributeValues: {
            ...parts.ExpressionAttributeValues,
            ":tenantId": tenantId,
          },
          ExpressionAttributeNames: parts.ExpressionAttributeNames,
          UpdateExpression: parts.UpdateExpression,
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<CallbackMessage>(result.Attributes) as CallbackMessage;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Message not found");
      throw error;
    }
  }

  async getMenuItem(tenantId: string, id: string): Promise<MenuItem | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `MENU#${id}`, sk: "PROFILE" },
      }),
    );
    const item = stripKeys<MenuItem>(result.Item);
    return item?.tenantId === tenantId ? item : null;
  }

  async listMenuItems(tenantId: string, options: MenuListOptions = {}): Promise<MenuItem[]> {
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}#MENU` },
    });
    return items
      .map((item) => stripKeys<MenuItem>(item))
      .filter((item): item is MenuItem => item !== null && (options.includeInactive || item.active))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async createMenuItem(item: MenuItem): Promise<MenuItem> {
    const record: Item<MenuItem> = {
      ...item,
      pk: `MENU#${item.id}`,
      sk: "PROFILE",
      entity: "menu_item",
      gsi1pk: `TENANT#${item.tenantId}#MENU`,
      gsi1sk: `${item.createdAt}#${item.id}`,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: record,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Menu item already exists");
      throw error;
    }
    return item;
  }

  async updateMenuItem(tenantId: string, id: string, patch: MenuItemPatch): Promise<MenuItem> {
    const parts = updateParts({ ...patch, updatedAt: new Date().toISOString() });
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `MENU#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk) AND tenantId = :tenantId",
          ExpressionAttributeValues: {
            ...parts.ExpressionAttributeValues,
            ":tenantId": tenantId,
          },
          ExpressionAttributeNames: parts.ExpressionAttributeNames,
          UpdateExpression: parts.UpdateExpression,
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<MenuItem>(result.Attributes) as MenuItem;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Menu item not found");
      throw error;
    }
  }

  async adjustMenuItemStock(tenantId: string, id: string, delta: number): Promise<MenuItem> {
    const conditions = ["attribute_exists(pk)", "tenantId = :tenantId"];
    if (delta < 0) conditions.push("availableQuantity >= :needed");
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `MENU#${id}`, sk: "PROFILE" },
          ConditionExpression: conditions.join(" AND "),
          UpdateExpression: "SET updatedAt = :now ADD availableQuantity :delta",
          ExpressionAttributeValues: {
            ":delta": delta,
            ":now": new Date().toISOString(),
            ":tenantId": tenantId,
            ...(delta < 0 ? { ":needed": Math.abs(delta) } : {}),
          },
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<MenuItem>(result.Attributes) as MenuItem;
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new StoreConflictError("Not enough stock available for this item");
      }
      throw error;
    }
  }

  async getOrder(tenantId: string, id: string): Promise<Order | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `ORDER#${id}`, sk: "PROFILE" },
        ConsistentRead: true,
      }),
    );
    const order = stripKeys<Order>(result.Item);
    return order?.tenantId === tenantId ? order : null;
  }

  async listOrders(tenantId: string, options: OrderListOptions = {}): Promise<Order[]> {
    const input: Omit<QueryCommandInput, "TableName"> = {
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}#ORDERS` },
      ScanIndexForward: false,
      Limit: options.limit ?? 100,
    };
    if (options.status) {
      input.FilterExpression = "#status = :status";
      input.ExpressionAttributeNames = { "#status": "status" };
      input.ExpressionAttributeValues = {
        ...input.ExpressionAttributeValues,
        ":status": options.status,
      };
    }
    const items = await this.query(input);
    return items
      .map((item) => stripKeys<Order>(item))
      .filter((order): order is Order => order !== null);
  }

  async createOrder(order: Order): Promise<Order> {
    const record: Item<Order> = {
      ...order,
      pk: `ORDER#${order.id}`,
      sk: "PROFILE",
      entity: "order",
      gsi1pk: `TENANT#${order.tenantId}#ORDERS`,
      gsi1sk: order.createdAt,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: record,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Order already exists");
      throw error;
    }
    return order;
  }

  async createOrderWithStock(order: Order, stock: OrderStockLine[]): Promise<Order> {
    const quantities = new Map<string, number>();
    for (const line of stock) {
      quantities.set(line.menuItemId, (quantities.get(line.menuItemId) ?? 0) + line.quantity);
    }

    const record: Item<Order> = {
      ...order,
      pk: `ORDER#${order.id}`,
      sk: "PROFILE",
      entity: "order",
      gsi1pk: `TENANT#${order.tenantId}#ORDERS`,
      gsi1sk: order.createdAt,
    };
    const now = new Date().toISOString();
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.tableName,
                Item: record,
                ConditionExpression: "attribute_not_exists(pk)",
              },
            },
            ...[...quantities.entries()].map(([menuItemId, quantity]) => ({
              Update: {
                TableName: this.tableName,
                Key: { pk: `MENU#${menuItemId}`, sk: "PROFILE" },
                ConditionExpression:
                  "attribute_exists(pk) AND tenantId = :tenantId AND active = :active AND availableQuantity >= :needed",
                UpdateExpression: "SET updatedAt = :now ADD availableQuantity :delta",
                ExpressionAttributeValues: {
                  ":tenantId": order.tenantId,
                  ":active": true,
                  ":needed": quantity,
                  ":delta": -quantity,
                  ":now": now,
                },
              },
            })),
          ],
        }),
      );
    } catch (error) {
      if (
        isConditionalFailure(error) ||
        (typeof error === "object" &&
          error !== null &&
          "name" in error &&
          (error as { name?: string }).name === "TransactionCanceledException")
      ) {
        throw new StoreConflictError("Stock changed while placing this order");
      }
      throw error;
    }
    return order;
  }

  async updateOrder(
    tenantId: string,
    id: string,
    patch: OrderPatch,
    expectedStatus?: OrderStatus,
  ): Promise<Order> {
    const parts = updateParts({ ...patch, updatedAt: new Date().toISOString() });
    const conditions = ["attribute_exists(pk)", "tenantId = :tenantId"];
    if (expectedStatus !== undefined) conditions.push("#status = :expectedStatus");
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `ORDER#${id}`, sk: "PROFILE" },
          ConditionExpression: conditions.join(" AND "),
          ExpressionAttributeValues: {
            ...parts.ExpressionAttributeValues,
            ":tenantId": tenantId,
            ...(expectedStatus !== undefined ? { ":expectedStatus": expectedStatus } : {}),
          },
          ExpressionAttributeNames: {
            ...parts.ExpressionAttributeNames,
            ...(expectedStatus !== undefined ? { "#status": "status" } : {}),
          },
          UpdateExpression: parts.UpdateExpression,
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<Order>(result.Attributes) as Order;
    } catch (error) {
      if (isConditionalFailure(error)) {
        if (expectedStatus !== undefined) {
          throw new StoreConflictError("Order changed before it could be updated");
        }
        throw new StoreNotFoundError("Order not found");
      }
      throw error;
    }
  }

  async cancelOrder(tenantId: string, id: string, patch: OrderPatch = {}): Promise<Order> {
    const existing = await this.getOrder(tenantId, id);
    if (!existing) throw new StoreNotFoundError("Order not found");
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
    const now = new Date().toISOString();
    const orderParts = updateParts({
      ...patch,
      status: "cancelled",
      updatedAt: now,
    });
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tableName,
                Key: { pk: `ORDER#${id}`, sk: "PROFILE" },
                ConditionExpression:
                  "attribute_exists(pk) AND tenantId = :tenantId AND #expectedStatus = :expectedStatus",
                UpdateExpression: orderParts.UpdateExpression,
                ExpressionAttributeNames: {
                  ...orderParts.ExpressionAttributeNames,
                  "#expectedStatus": "status",
                },
                ExpressionAttributeValues: {
                  ...orderParts.ExpressionAttributeValues,
                  ":tenantId": tenantId,
                  ":expectedStatus": existing.status,
                },
              },
            },
            ...[...quantities.entries()].map(([menuItemId, quantity]) => ({
              Update: {
                TableName: this.tableName,
                Key: { pk: `MENU#${menuItemId}`, sk: "PROFILE" },
                ConditionExpression: "attribute_exists(pk) AND tenantId = :tenantId",
                UpdateExpression: "SET updatedAt = :now ADD availableQuantity :quantity",
                ExpressionAttributeValues: {
                  ":tenantId": tenantId,
                  ":quantity": quantity,
                  ":now": now,
                },
              },
            })),
          ],
        }),
      );
    } catch (error) {
      if (
        isConditionalFailure(error) ||
        (typeof error === "object" &&
          error !== null &&
          "name" in error &&
          (error as { name?: string }).name === "TransactionCanceledException")
      ) {
        throw new StoreConflictError("Order changed before it could be cancelled");
      }
      throw error;
    }

    return (await this.getOrder(tenantId, id)) as Order;
  }

  async getProvider(tenantId: string, id: string): Promise<Provider | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `PROVIDER#${id}`, sk: "PROFILE" },
      }),
    );
    const provider = stripKeys<Provider>(result.Item);
    return provider?.tenantId === tenantId ? provider : null;
  }

  async listProviders(tenantId: string): Promise<Provider[]> {
    const items = await this.query({
      IndexName: INDEX,
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": `TENANT#${tenantId}#PROVIDERS` },
    });
    return items
      .map((item) => stripKeys<Provider>(item))
      .filter((provider): provider is Provider => provider !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async createProvider(provider: Provider): Promise<Provider> {
    const record: Item<Provider> = {
      ...provider,
      pk: `PROVIDER#${provider.id}`,
      sk: "PROFILE",
      entity: "provider",
      gsi1pk: `TENANT#${provider.tenantId}#PROVIDERS`,
      gsi1sk: provider.name,
    };
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: record,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreConflictError("Provider already exists");
      throw error;
    }
    return provider;
  }

  async updateProvider(tenantId: string, id: string, patch: ProviderPatch): Promise<Provider> {
    const parts = updateParts({ ...patch, updatedAt: new Date().toISOString() });
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `PROVIDER#${id}`, sk: "PROFILE" },
          ConditionExpression: "attribute_exists(pk) AND tenantId = :tenantId",
          ExpressionAttributeValues: {
            ...parts.ExpressionAttributeValues,
            ":tenantId": tenantId,
          },
          ExpressionAttributeNames: parts.ExpressionAttributeNames,
          UpdateExpression: parts.UpdateExpression,
          ReturnValues: "ALL_NEW",
        }),
      );
      return stripKeys<Provider>(result.Attributes) as Provider;
    } catch (error) {
      if (isConditionalFailure(error)) throw new StoreNotFoundError("Provider not found");
      throw error;
    }
  }
}

export function createDynamoStore(config: AppConfig): DynamoStore {
  return new DynamoStore(config);
}
