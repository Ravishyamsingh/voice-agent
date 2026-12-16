import { Hono } from "hono";
import { z } from "zod";
import type { PhoneNumber, TenantSummary } from "@rapida/shared";
import {
  adminTenantCreateSchema,
  adminTenantUpdateSchema,
  phoneNumberCreateSchema,
} from "@rapida/shared";
import type { UserProfile } from "@rapida/shared";
import type { AppEnv } from "../context";
import {
  AccountConflictError,
  AccountProvisioningError,
  type ProvisionedAccount,
} from "../auth/accounts";
import { ApiError, badRequest, conflict, notFound } from "../errors";
import { readJson, readQuery } from "../http";
import { StoreConflictError } from "../data/store";
import { provisionTenant } from "../services/provisioning";
import type { RouteDependencies } from "./context";

const callsQuerySchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export function adminRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", deps.auth.requirePermission("admin:read"));

  async function tenantSummaries(): Promise<TenantSummary[]> {
    const tenants = await deps.store.listTenants(500);
    return Promise.all(
      tenants.map(async (tenant) => {
        const [agents, phones] = await Promise.all([
          deps.store.listAgents(tenant.id),
          deps.store.listPhoneNumbers(tenant.id),
        ]);
        return {
          ...tenant,
          agentCount: agents.length,
          phoneCount: phones.length,
        };
      }),
    );
  }

  app.get("/overview", async (c) => {
    const tenants = await tenantSummaries();
    const stats = {
      tenantCount: tenants.length,
      activeTenantCount: tenants.filter((tenant) => tenant.status === "active").length,
      totalCalls: tenants.reduce((sum, tenant) => sum + tenant.usage.calls, 0),
      totalMinutes: tenants.reduce((sum, tenant) => sum + tenant.usage.minutes, 0),
      totalBookings: tenants.reduce((sum, tenant) => sum + tenant.usage.bookings, 0),
      totalNumbers: tenants.reduce((sum, tenant) => sum + tenant.phoneCount, 0),
    };
    return c.json({ stats, tenants });
  });

  app.get("/tenants", async (c) => {
    const items = await tenantSummaries();
    return c.json({ items });
  });

  app.post("/tenants", deps.auth.requirePermission("admin:manage"), async (c) => {
    const input = await readJson(c, adminTenantCreateSchema);
    const ownerEmail = input.ownerEmail ?? null;
    const directAccount = Boolean(input.ownerPassword);

    if (directAccount && (!input.ownerName || !ownerEmail || !input.ownerPassword)) {
      throw badRequest("Owner name, email, and password are required to create a client login");
    }
    if (ownerEmail && deps.config.platformAdminEmails.includes(ownerEmail)) {
      throw badRequest("The super admin cannot be a workspace owner");
    }
    if (ownerEmail) {
      const tenants = await deps.store.listTenants(500);
      if (tenants.some((tenant) => tenant.pendingOwnerEmail?.trim().toLowerCase() === ownerEmail)) {
        throw conflict("That email already has a pending workspace invitation");
      }
      const users = (
        await Promise.all(tenants.map((tenant) => deps.store.listUsers(tenant.id, 500)))
      ).flat();
      if (users.some((user) => user.email.trim().toLowerCase() === ownerEmail)) {
        throw conflict("That email already belongs to a workspace");
      }
    }

    let provisionedAccount: ProvisionedAccount | null = null;
    if (directAccount && input.ownerName && ownerEmail && input.ownerPassword) {
      try {
        provisionedAccount = await deps.accounts.createUser({
          email: ownerEmail,
          name: input.ownerName,
          password: input.ownerPassword,
        });
      } catch (error) {
        if (error instanceof AccountConflictError) {
          throw conflict(error.message);
        }
        if (error instanceof AccountProvisioningError) {
          throw new ApiError(502, "ACCOUNT_PROVISIONING_FAILED", error.message);
        }
        throw error;
      }
    }

    let workspace: Awaited<ReturnType<typeof provisionTenant>>;
    let ownerProfile: UserProfile | null = null;
    try {
      workspace = await provisionTenant(deps.store, {
        name: input.name,
        vertical: input.vertical,
        timezone: input.timezone,
        ...(input.currency ? { currency: input.currency } : {}),
        ...(input.serviceMode ? { serviceMode: input.serviceMode } : {}),
        ownerEmail: directAccount ? null : ownerEmail,
        now: deps.now(),
      });

      if (provisionedAccount && input.ownerName) {
        const timestamp = deps.now().toISOString();
        ownerProfile = await deps.store.createUser({
          id: provisionedAccount.id,
          email: provisionedAccount.email,
          name: input.ownerName,
          role: "user",
          tenantId: workspace.tenant.id,
          createdAt: timestamp,
          lastSeenAt: timestamp,
        });
      }
    } catch (error) {
      if (provisionedAccount) {
        await deps.accounts
          .deleteUser(provisionedAccount.email, provisionedAccount.providerUsername)
          .catch(() => undefined);
      }
      if (error instanceof StoreConflictError) {
        throw conflict("That client account could not be saved. Please try again.");
      }
      throw error;
    }

    deps.logger.info("admin.tenant_created", {
      tenantId: workspace.tenant.id,
      vertical: workspace.tenant.vertical,
      ownerEmail: ownerEmail,
      ownerAccountCreated: Boolean(ownerProfile),
    });
    return c.json(
      {
        tenant: workspace.tenant,
        agent: workspace.agent,
        ownerInvited: !directAccount && Boolean(ownerEmail),
        ownerAccountCreated: Boolean(ownerProfile),
        owner: ownerProfile
          ? {
              id: ownerProfile.id,
              email: ownerProfile.email,
              name: ownerProfile.name,
            }
          : null,
      },
      201,
    );
  });

  app.patch("/tenants/:id", deps.auth.requirePermission("admin:manage"), async (c) => {
    const tenant = await deps.store.getTenant(c.req.param("id"));
    if (!tenant) throw notFound("Workspace not found");
    const input = await readJson(c, adminTenantUpdateSchema);
    const updated = await deps.store.updateTenant(tenant.id, {
      status: input.status,
    });
    deps.logger.info("admin.tenant_status_changed", {
      tenantId: updated.id,
      status: updated.status,
    });
    return c.json({ tenant: updated });
  });

  app.post("/tenants/:id/phone-numbers", deps.auth.requirePermission("admin:manage"), async (c) => {
    const tenant = await deps.store.getTenant(c.req.param("id"));
    if (!tenant) throw notFound("Workspace not found");
    const input = await readJson(c, phoneNumberCreateSchema);
    const agent = await deps.store.getAgent(tenant.id, input.agentId);
    if (!agent) throw badRequest("Choose a receptionist that belongs to this workspace");

    const existing = await deps.store.getPhoneNumber(input.e164);
    if (existing) {
      throw badRequest("That phone number is already assigned to a workspace");
    }

    const phone: PhoneNumber = {
      e164: input.e164,
      tenantId: tenant.id,
      agentId: agent.id,
      label: input.label,
      provider: "twilio",
      createdAt: deps.now().toISOString(),
    };
    try {
      await deps.store.createPhoneNumber(phone);
    } catch (error) {
      if (error instanceof StoreConflictError) {
        throw conflict("That phone number is already assigned to a workspace");
      }
      throw error;
    }
    if (!tenant.phone) {
      await deps.store.updateTenant(tenant.id, { phone: input.e164 });
    }
    deps.logger.info("admin.phone_assigned", {
      tenantId: tenant.id,
      phoneNumber: input.e164,
      agentId: agent.id,
    });
    return c.json({ item: phone }, 201);
  });

  app.get("/calls", async (c) => {
    const query = readQuery(c, callsQuerySchema);
    if (query.tenantId) {
      const tenant = await deps.store.getTenant(query.tenantId);
      if (!tenant) throw notFound("Workspace not found");
      const items = await deps.store.listCalls(tenant.id, { limit: query.limit });
      return c.json({
        items: items.map((call) => ({ ...call, tenantName: tenant.name })),
      });
    }

    const tenants = await deps.store.listTenants(100);
    const all = await Promise.all(
      tenants.map(async (tenant) => {
        const calls = await deps.store.listCalls(tenant.id, {
          limit: query.limit,
        });
        return calls.map((call) => ({ ...call, tenantName: tenant.name }));
      }),
    );
    const items = all
      .flat()
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, query.limit);
    return c.json({ items });
  });

  app.get("/tenants/:id/agents", async (c) => {
    const tenant = await deps.store.getTenant(c.req.param("id"));
    if (!tenant) throw notFound("Workspace not found");
    const items = await deps.store.listAgents(tenant.id);
    return c.json({ items });
  });

  return app;
}
