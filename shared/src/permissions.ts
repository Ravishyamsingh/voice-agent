import type { Role } from "./types";

export const PERMISSIONS = [
  "tenant:read",
  "tenant:manage",
  "agent:read",
  "agent:manage",
  "phone:read",
  "phone:manage",
  "call:read",
  "booking:read",
  "booking:manage",
  "message:read",
  "message:manage",
  "menu:read",
  "menu:manage",
  "order:read",
  "order:manage",
  "provider:read",
  "provider:manage",
  "admin:read",
  "admin:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const USER_PERMISSIONS: Permission[] = [
  "tenant:read",
  "tenant:manage",
  "agent:read",
  "agent:manage",
  "phone:read",
  "phone:manage",
  "call:read",
  "booking:read",
  "booking:manage",
  "message:read",
  "message:manage",
  "menu:read",
  "menu:manage",
  "order:read",
  "order:manage",
  "provider:read",
  "provider:manage",
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  platform_admin: ["admin:read", "admin:manage"],
  user: USER_PERMISSIONS,
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function isTenantRole(role: Role): boolean {
  return role === "user";
}
