import type { Agent, BusinessHours, MenuItem, RoutingContacts, Tenant } from "@rapida/shared";
import { KNOWLEDGE_MAX_CHARACTERS } from "@rapida/shared";
import type { MenuItemPatch, Store, TenantPatch } from "../data/store";
import { newId } from "../ids";

export interface WorkspaceSetupInput {
  phone?: string | null;
  website?: string | null;
  address?: string | null;
  description?: string;
  serviceMode?: Tenant["serviceMode"];
  routing?: Partial<RoutingContacts>;
  greeting?: string;
  persona?: string;
  afterHoursMessage?: string;
  businessHours?: BusinessHours;
  knowledgeBase?: string;
  knowledgeDocumentName?: string;
  menuItems?: Array<{
    name: string;
    description?: string;
    priceCents?: number | null;
    availableQuantity?: number | null;
    unit?: string;
    category?: string;
    pickupNote?: string | null;
    deliveryNote?: string | null;
  }>;
  replaceMenu?: boolean;
}

export async function applyWorkspaceSetup(
  store: Store,
  workspace: { tenant: Tenant; agent: Agent },
  input: WorkspaceSetupInput,
  now: Date,
): Promise<{ tenant: Tenant; agent: Agent }> {
  const tenantPatch: TenantPatch = {};
  if (input.phone !== undefined) tenantPatch.phone = input.phone;
  if (input.website !== undefined) tenantPatch.website = input.website;
  if (input.address !== undefined) tenantPatch.address = input.address;
  if (input.description !== undefined) tenantPatch.description = input.description;
  if (input.serviceMode !== undefined) tenantPatch.serviceMode = input.serviceMode;
  if (input.knowledgeBase !== undefined) {
    tenantPatch.knowledgeBaseText = input.knowledgeBase.slice(0, KNOWLEDGE_MAX_CHARACTERS);
  }
  if (input.knowledgeDocumentName !== undefined) {
    tenantPatch.knowledgeDocumentName = input.knowledgeDocumentName.slice(0, 200);
  }
  if (input.routing) {
    tenantPatch.routing = {
      admin:
        input.routing.admin === undefined ? workspace.tenant.routing.admin : input.routing.admin,
      handover:
        input.routing.handover === undefined
          ? workspace.tenant.routing.handover
          : input.routing.handover,
      supplier:
        input.routing.supplier === undefined
          ? workspace.tenant.routing.supplier
          : input.routing.supplier,
    };
  }

  const tenant =
    Object.keys(tenantPatch).length > 0
      ? await store.updateTenant(workspace.tenant.id, tenantPatch)
      : workspace.tenant;

  const agentPatch: Partial<Agent> = {};
  if (input.greeting !== undefined) agentPatch.greeting = input.greeting;
  if (input.persona !== undefined) agentPatch.persona = input.persona;
  if (input.afterHoursMessage !== undefined) {
    agentPatch.afterHoursMessage = input.afterHoursMessage;
  }
  if (input.businessHours !== undefined) {
    agentPatch.businessHours = input.businessHours;
  }

  const agent =
    Object.keys(agentPatch).length > 0
      ? await store.updateAgent(tenant.id, workspace.agent.id, agentPatch)
      : workspace.agent;

  if (input.menuItems && input.menuItems.length > 0) {
    if (input.replaceMenu) {
      const existing = await store.listMenuItems(tenant.id, {
        includeInactive: true,
      });
      for (const item of existing) {
        await store.updateMenuItem(tenant.id, item.id, {
          active: false,
        } as MenuItemPatch);
      }
    }

    const existing = await store.listMenuItems(tenant.id, {
      includeInactive: true,
    });
    const byName = new Map(existing.map((item) => [item.name.trim().toLowerCase(), item]));
    const timestamp = now.toISOString();

    for (const draft of input.menuItems) {
      const key = draft.name.trim().toLowerCase();
      const found = byName.get(key);
      if (found) {
        await store.updateMenuItem(tenant.id, found.id, {
          description: draft.description ?? found.description,
          priceCents: draft.priceCents === undefined ? found.priceCents : draft.priceCents,
          availableQuantity:
            draft.availableQuantity === undefined || draft.availableQuantity === null
              ? found.availableQuantity
              : draft.availableQuantity,
          unit: draft.unit ?? found.unit,
          category: draft.category ?? found.category,
          pickupNote: draft.pickupNote === undefined ? found.pickupNote : draft.pickupNote,
          deliveryNote: draft.deliveryNote === undefined ? found.deliveryNote : draft.deliveryNote,
          active: true,
        });
        continue;
      }

      const item: MenuItem = {
        id: newId("itm"),
        tenantId: tenant.id,
        name: draft.name.trim(),
        description: draft.description ?? "",
        priceCents: draft.priceCents ?? null,
        availableQuantity: draft.availableQuantity ?? 0,
        unit: draft.unit ?? "piece",
        category: draft.category ?? "Menu",
        pickupNote: draft.pickupNote ?? null,
        deliveryNote: draft.deliveryNote ?? null,
        active: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await store.createMenuItem(item);
      byName.set(key, item);
    }
  }

  return { tenant, agent };
}
