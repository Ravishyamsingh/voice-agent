import type { Agent, PhoneNumber, Tenant, UserProfile } from "@rapida/shared";
import {
  DEFAULT_BUSINESS_HOURS,
  EMPTY_ROUTING_CONTACTS,
  defaultAgentConfig,
  defaultServiceMode,
} from "@rapida/shared";
import { createApp } from "../src/app";
import { createDevTokenSigner, createDevVerifier } from "../src/auth/dev";
import { loadConfig, type AppConfig } from "../src/config";
import { createMemoryStore, type MemoryStore } from "../src/data/memory";
import type { LlmClient, LlmCompletionRequest } from "../src/services/llm";
import type { Logger } from "../src/logger";

export const NOW = new Date("2026-06-01T14:00:00.000Z");
export const CLINIC_PHONE = "+15550102030";
export const RESTAURANT_PHONE = "+15550104050";

export const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: "test",
    AUTH_MODE: "dev",
    STORE_MODE: "memory",
    DEV_JWT_SECRET: "test-secret-that-is-long-enough-for-hs256",
    LOG_LEVEL: "error",
    TWILIO_SKIP_SIGNATURE_VALIDATION: "true",
    PLATFORM_ADMIN_EMAILS: "admin@test.local",
    PUBLIC_API_URL: "http://localhost:3001",
    ...overrides,
  });
}

export function makeTenant(input: {
  id: string;
  name: string;
  vertical: "clinic" | "restaurant";
  timezone: string;
}): Tenant {
  const timestamp = NOW.toISOString();
  return {
    id: input.id,
    name: input.name,
    slug: `${input.name.toLowerCase().replaceAll(" ", "-")}-${input.id}`,
    vertical: input.vertical,
    serviceMode: defaultServiceMode(input.vertical),
    timezone: input.timezone,
    currency: "USD",
    status: "active",
    plan: "free",
    phone: null,
    website: null,
    address: null,
    description: "",
    routing: { ...EMPTY_ROUTING_CONTACTS },
    pendingOwnerEmail: null,
    knowledgeDocumentName: null,
    knowledgeBaseText: null,
    usage: { calls: 0, minutes: 0, bookings: 0 },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function makeAgent(tenant: Tenant, id: string): Agent {
  const defaults = defaultAgentConfig(tenant.vertical);
  const timestamp = NOW.toISOString();
  return {
    id,
    tenantId: tenant.id,
    name: defaults.name,
    greeting: defaults.greeting,
    persona: defaults.persona,
    voice: defaults.voice,
    language: defaults.language,
    transferNumber: "+15550109999",
    businessHours: structuredClone(DEFAULT_BUSINESS_HOURS),
    afterHoursMessage: defaults.afterHoursMessage,
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function makeUser(
  id: string,
  email: string,
  role: UserProfile["role"],
  tenantId: string | null,
): UserProfile {
  return {
    id,
    email,
    name: id,
    role,
    tenantId,
    createdAt: NOW.toISOString(),
    lastSeenAt: NOW.toISOString(),
  };
}

export function fakeLlm(
  handler: (request: LlmCompletionRequest) => Promise<{
    content: string | null;
    toolCalls: Array<{ id: string; name: string; arguments: string }>;
  }> = async () => ({ content: "How can I help with your appointment?", toolCalls: [] }),
): LlmClient {
  return { complete: handler };
}

export interface Fixture {
  app: ReturnType<typeof createApp>;
  store: MemoryStore;
  config: AppConfig;
  clinic: Tenant;
  restaurant: Tenant;
  clinicAgent: Agent;
  restaurantAgent: Agent;
  tokens: {
    clinicOwner: string;
    clinicStaff: string;
    restaurantOwner: string;
    platformAdmin: string;
    newUser: string;
    newAdmin: string;
  };
  llm: LlmClient;
}

export async function createFixture(
  options: {
    config?: Record<string, string>;
    llm?: LlmClient;
  } = {},
): Promise<Fixture> {
  const config = testConfig(options.config);
  const store = await createMemoryStore();
  const clinic = makeTenant({
    id: "ten_clinic",
    name: "Test Clinic",
    vertical: "clinic",
    timezone: "America/New_York",
  });
  const restaurant = makeTenant({
    id: "ten_restaurant",
    name: "Test Restaurant",
    vertical: "restaurant",
    timezone: "America/Los_Angeles",
  });
  await store.createTenant(clinic);
  await store.createTenant(restaurant);

  const clinicAgent = makeAgent(clinic, "agt_clinic");
  const restaurantAgent = makeAgent(restaurant, "agt_restaurant");
  await store.createAgent(clinicAgent);
  await store.createAgent(restaurantAgent);

  const clinicPhone: PhoneNumber = {
    e164: CLINIC_PHONE,
    tenantId: clinic.id,
    agentId: clinicAgent.id,
    label: "Main",
    provider: "twilio",
    createdAt: NOW.toISOString(),
  };
  const restaurantPhone: PhoneNumber = {
    e164: RESTAURANT_PHONE,
    tenantId: restaurant.id,
    agentId: restaurantAgent.id,
    label: "Host",
    provider: "twilio",
    createdAt: NOW.toISOString(),
  };
  await store.createPhoneNumber(clinicPhone);
  await store.createPhoneNumber(restaurantPhone);

  await store.createUser(
    makeUser("usr_clinic_owner", "owner@clinic.test", "user", clinic.id),
  );
  await store.createUser(makeUser("usr_clinic_staff", "staff@clinic.test", "user", clinic.id));
  await store.createUser(
    makeUser("usr_restaurant_owner", "owner@restaurant.test", "user", restaurant.id),
  );
  await store.createUser(makeUser("usr_platform", "admin@test.local", "platform_admin", null));

  const signer = createDevTokenSigner(config.devJwtSecret!);
  const token = (sub: string, email: string, name: string) => signer({ sub, email, name });

  const llm = options.llm ?? fakeLlm();
  const app = createApp({
    config,
    store,
    verifyToken: createDevVerifier(config.devJwtSecret!),
    llm,
    logger: silentLogger,
    now: () => new Date(NOW),
  });

  return {
    app,
    store,
    config,
    clinic,
    restaurant,
    clinicAgent,
    restaurantAgent,
    llm,
    tokens: {
      clinicOwner: await token("usr_clinic_owner", "owner@clinic.test", "Clinic Owner"),
      clinicStaff: await token("usr_clinic_staff", "staff@clinic.test", "Clinic Staff"),
      restaurantOwner: await token(
        "usr_restaurant_owner",
        "owner@restaurant.test",
        "Restaurant Owner",
      ),
      platformAdmin: await token("usr_platform", "admin@test.local", "Platform Admin"),
      newUser: await token("usr_new_user", "new@test.local", "New User"),
      newAdmin: await token("usr_new_admin", "admin@test.local", "New Admin"),
    },
  };
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export async function jsonRequest(
  app: Fixture["app"],
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return app.request(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}
