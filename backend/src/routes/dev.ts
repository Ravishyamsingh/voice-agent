import { Hono } from "hono";
import type { UserProfile } from "@rapida/shared";
import { devLoginSchema, devPasswordLoginSchema } from "@rapida/shared";
import type { AppEnv } from "../context";
import { createDevTokenSigner } from "../auth/dev";
import { notFound, unauthorized } from "../errors";
import { readJson } from "../http";
import { provisionTenant } from "../services/provisioning";
import type { RouteDependencies } from "./context";

export function devRoutes(deps: RouteDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post("/login", async (c) => {
    if (deps.config.nodeEnv === "production" || deps.config.authMode !== "dev") {
      throw notFound();
    }
    if (!deps.config.devJwtSecret) {
      throw new Error("DEV_JWT_SECRET is not configured");
    }

    const input = await readJson(c, devLoginSchema);
    const vertical = input.vertical ?? "clinic";
    const tenant = await ensureTenant(deps, vertical);
    const now = deps.now().toISOString();

    let profile: UserProfile | null;
    if (input.role === "platform_admin") {
      profile = await deps.store.getUser("usr_dev_platform");
      if (!profile) {
        profile = await deps.store.createUser({
          id: "usr_dev_platform",
          email:
            input.email ?? deps.config.superAdminEmail ?? "superadmin@demo.local",
          name: input.name ?? "Super Admin",
          role: "platform_admin",
          tenantId: null,
          createdAt: now,
          lastSeenAt: now,
        });
      }
    } else {
      if (!tenant) throw new Error("Unable to provision a demo workspace");
      const userId = `usr_dev_user_${tenant.id}`;
      profile = await deps.store.getUser(userId);
      if (!profile) {
        profile = await deps.store.createUser({
          id: userId,
          email: input.email ?? `user.${vertical}@demo.local`,
          name: input.name ?? "Demo User",
          role: "user",
          tenantId: tenant.id,
          createdAt: now,
          lastSeenAt: now,
        });
      }
    }

    if (!profile) throw new Error("Unable to create the demo user");

    const token = await createDevTokenSigner(deps.config.devJwtSecret)({
      sub: profile.id,
      email: profile.email,
      name: profile.name,
    });

    deps.logger.info("dev.login", { role: profile.role, tenantId: profile.tenantId });
    return c.json({ token, profile });
  });

  app.post("/login-password", async (c) => {
    if (deps.config.nodeEnv === "production" || deps.config.authMode !== "dev") {
      throw notFound();
    }
    if (!deps.config.devJwtSecret) {
      throw new Error("DEV_JWT_SECRET is not configured");
    }
    const input = await readJson(c, devPasswordLoginSchema);
    const account = await deps.accounts.verifyPassword?.({ email: input.email, password: input.password });
    let profile = account ? await deps.store.getUser(account.id) : null;
    if (account && !profile && deps.config.platformAdminEmails.includes(account.email)) {
      const timestamp = deps.now().toISOString();
      profile = await deps.store.createUser({
        id: account.id,
        email: account.email,
        name: account.name || "Super Admin",
        role: "platform_admin",
        tenantId: null,
        createdAt: timestamp,
        lastSeenAt: timestamp,
      });
    }
    if (!profile) {
      throw unauthorized("Invalid email or password");
    }

    const token = await createDevTokenSigner(deps.config.devJwtSecret)({
      sub: profile.id,
      email: profile.email,
      name: profile.name,
    });
    deps.logger.info("dev.login_password", { tenantId: profile.tenantId });
    return c.json({ token, profile });
  });

  return app;
}

async function ensureTenant(deps: RouteDependencies, vertical: "clinic" | "restaurant") {
  const tenants = await deps.store.listTenants(100);
  const existing = tenants.find(
    (tenant) => tenant.vertical === vertical && tenant.status === "active",
  );
  if (existing) return existing;

  const workspace = await provisionTenant(deps.store, {
    name: vertical === "clinic" ? "Demo Clinic" : "Demo Restaurant",
    vertical,
    timezone: vertical === "clinic" ? "America/New_York" : "America/Los_Angeles",
    now: deps.now(),
  });
  return workspace.tenant;
}
