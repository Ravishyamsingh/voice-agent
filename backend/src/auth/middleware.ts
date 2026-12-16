import type { MiddlewareHandler } from "hono";
import { can, type Permission } from "@rapida/shared";
import type { AppEnv } from "../context";
import type { Store } from "../data/store";
import { ApiError, forbidden, unauthorized } from "../errors";
import type { TokenVerifier } from "./types";

export interface AuthDependencies {
  store: Store;
  verifyToken: TokenVerifier;
  platformAdminEmails: string[];
  now: () => Date;
}

export function createAuthMiddleware(deps: AuthDependencies) {
  const verifyToken: MiddlewareHandler<AppEnv> = async (c, next) => {
    const header = c.req.header("authorization");
    if (!header?.startsWith("Bearer ")) {
      throw unauthorized();
    }

    let claims;
    try {
      const verified = await deps.verifyToken(header.slice("Bearer ".length).trim());
      claims = {
        ...verified,
        email: verified.email.trim().toLowerCase(),
      };
    } catch {
      throw unauthorized("Your session is invalid or has expired. Sign in again.");
    }

    c.set("claims", claims);
    await next();
  };

  const loadProfile: MiddlewareHandler<AppEnv> = async (c, next) => {
    const claims = c.get("claims");
    const storedProfile = await deps.store.getUser(claims.sub);
    // Only the configured super admin email can hold the platform_admin role.
    // Every other account (including legacy tenant_admin/staff rows) is a regular user.
    const isSuperAdmin = deps.platformAdminEmails.includes(claims.email);
    const profile = storedProfile
      ? {
          ...storedProfile,
          role: isSuperAdmin ? ("platform_admin" as const) : ("user" as const),
        }
      : null;
    const tenant = profile?.tenantId ? await deps.store.getTenant(profile.tenantId) : null;
    c.set("auth", { claims, profile, tenant });
    await next();
  };

  const requireProfile: MiddlewareHandler<AppEnv> = async (c, next) => {
    const auth = c.get("auth");
    if (!auth?.profile) {
      throw new ApiError(
        403,
        "PROFILE_REQUIRED",
        "Finish setting up your workspace before using this feature",
      );
    }
    if (auth.profile.tenantId && !auth.tenant) {
      throw forbidden("Your workspace could not be found. Contact support.");
    }
    if (auth.tenant?.status === "suspended" && auth.profile.role !== "platform_admin") {
      throw forbidden("This workspace is suspended. Contact support to restore access.");
    }
    await next();
  };

  const requirePermission = (permission: Permission): MiddlewareHandler<AppEnv> => {
    return async (c, next) => {
      const auth = c.get("auth");
      if (!auth?.profile) {
        throw unauthorized();
      }
      if (!can(auth.profile.role, permission)) {
        throw forbidden();
      }
      await next();
    };
  };

  const requireTenant: MiddlewareHandler<AppEnv> = async (c, next) => {
    const auth = c.get("auth");
    if (!auth?.profile?.tenantId || !auth.tenant) {
      throw forbidden("This feature requires a workspace");
    }
    await next();
  };

  return {
    verifyToken,
    loadProfile,
    requireProfile,
    requirePermission,
    requireTenant,
  };
}
