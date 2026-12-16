import { Hono } from "hono";
import type { MeResponse, Tenant, UserProfile } from "@rapida/shared";
import { profileUpdateSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { StoreConflictError } from "../data/store";
import { unauthorized } from "../errors";
import { readJson } from "../http";
import type { RouteDependencies } from "./context";

const ONE_HOUR = 3600000;

function meResponse(profile: UserProfile, tenant: Tenant | null): MeResponse {
  return {
    profile,
    tenant,
    needsOnboarding: profile.role !== "platform_admin" && profile.tenantId === null,
    isPlatformAdmin: profile.role === "platform_admin",
  };
}

export function authRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", deps.auth.verifyToken, deps.auth.loadProfile);

  app.get("/me", async (c) => {
    const auth = c.get("auth");
    let profile = auth.profile;
    let tenant = auth.tenant;

    if (!profile && deps.config.platformAdminEmails.includes(auth.claims.email)) {
      const now = deps.now();
      const timestamp = now.toISOString();
      try {
        profile = await deps.store.createUser({
          id: auth.claims.sub,
          email: auth.claims.email,
          name: auth.claims.name ?? auth.claims.email.split("@")[0],
          role: "platform_admin",
          tenantId: null,
          createdAt: timestamp,
          lastSeenAt: timestamp,
        });
      } catch (error) {
        if (!(error instanceof StoreConflictError)) throw error;
        profile = await deps.store.getUser(auth.claims.sub);
      }
      tenant = profile?.tenantId ? await deps.store.getTenant(profile.tenantId) : null;
    }

    if (!profile) {
      const pendingTenants = await deps.store.listTenants(500);
      const pending = pendingTenants.find(
        (candidate) => candidate.pendingOwnerEmail?.trim().toLowerCase() === auth.claims.email,
      );
      if (pending) {
        const timestamp = deps.now().toISOString();
        try {
          profile = await deps.store.createUser({
            id: auth.claims.sub,
            email: auth.claims.email,
            name: auth.claims.name ?? auth.claims.email.split("@")[0],
            role: "user",
            tenantId: pending.id,
            createdAt: timestamp,
            lastSeenAt: timestamp,
          });
        } catch (error) {
          if (!(error instanceof StoreConflictError)) throw error;
          profile = await deps.store.getUser(auth.claims.sub);
        }
        if (profile?.tenantId === pending.id) {
          tenant = pending;
          await deps.store.updateTenant(pending.id, { pendingOwnerEmail: null });
        } else if (profile?.tenantId) {
          // A concurrent onboarding request may have created this subject for
          // another workspace. Never return the pending workspace alongside a
          // profile that belongs elsewhere.
          tenant = await deps.store.getTenant(profile.tenantId);
        }
      }
    }

    if (!profile) {
      const body: MeResponse = {
        profile: null,
        tenant: null,
        needsOnboarding: true,
        isPlatformAdmin: false,
      };
      return c.json(body);
    }

    const lastSeen = Date.parse(profile.lastSeenAt);
    if (!Number.isFinite(lastSeen) || deps.now().getTime() - lastSeen > ONE_HOUR) {
      try {
        profile = await deps.store.updateUser(profile.id, {
          lastSeenAt: deps.now().toISOString(),
        });
      } catch (error) {
        deps.logger.warn("auth.last_seen.failed", { error });
      }
    }

    if (profile.tenantId && !tenant) {
      deps.logger.warn("auth.tenant.missing", {
        userId: profile.id,
        tenantId: profile.tenantId,
      });
    }

    return c.json(meResponse(profile, tenant));
  });

  app.patch("/me", async (c) => {
    const auth = c.get("auth");
    if (!auth.profile) throw unauthorized();
    const input = await readJson(c, profileUpdateSchema);
    const profile = await deps.store.updateUser(auth.profile.id, { name: input.name });
    return c.json({ profile });
  });

  return app;
}
