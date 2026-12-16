import type { Agent, ServiceMode, Tenant, Vertical } from "@rapida/shared";
import {
  DEFAULT_BUSINESS_HOURS,
  EMPTY_ROUTING_CONTACTS,
  defaultAgentConfig,
  defaultServiceMode,
} from "@rapida/shared";
import type { Store } from "../data/store";
import { newId, tenantSlug } from "../ids";

export interface ProvisionedWorkspace {
  tenant: Tenant;
  agent: Agent;
}

export async function provisionTenant(
  store: Store,
  input: {
    name: string;
    vertical: Vertical;
    timezone: string;
    serviceMode?: ServiceMode;
    currency?: string;
    ownerEmail?: string | null;
    now: Date;
  },
): Promise<ProvisionedWorkspace> {
  const timestamp = input.now.toISOString();
  const tenantId = newId("ten");
  const tenant: Tenant = {
    id: tenantId,
    name: input.name,
    slug: tenantSlug(input.name, tenantId),
    vertical: input.vertical,
    serviceMode: input.serviceMode ?? defaultServiceMode(input.vertical),
    timezone: input.timezone,
    currency: input.currency ?? "USD",
    status: "active",
    plan: "free",
    phone: null,
    website: null,
    address: null,
    description: "",
    routing: { ...EMPTY_ROUTING_CONTACTS },
    pendingOwnerEmail: input.ownerEmail?.trim().toLowerCase() ?? null,
    knowledgeDocumentName: null,
    knowledgeBaseText: null,
    usage: { calls: 0, minutes: 0, bookings: 0 },
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const defaults = defaultAgentConfig(input.vertical);
  const agent: Agent = {
    id: newId("agt"),
    tenantId,
    name: defaults.name,
    greeting: defaults.greeting,
    persona: defaults.persona,
    voice: defaults.voice,
    language: defaults.language,
    transferNumber: null,
    businessHours: structuredClone(DEFAULT_BUSINESS_HOURS),
    afterHoursMessage: defaults.afterHoursMessage,
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  await store.createTenant(tenant);
  await store.createAgent(agent);
  return { tenant, agent };
}
