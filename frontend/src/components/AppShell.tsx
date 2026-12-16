import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  BookOpenText,
  Bot,
  CalendarCheck,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Phone,
  PhoneCall,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Stethoscope,
  Users,
  UtensilsCrossed,
  X,
  type LucideIcon,
} from "lucide-react";
import { can, type Permission, type Vertical } from "@rapida/shared";
import { useAuth } from "../lib/auth";
import { initials } from "../lib/format";
import { Logo } from "./Logo";
import { Badge, joinClasses } from "./ui";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
}

function tenantNavigation(vertical: Vertical | undefined): {
  workspace: NavItem[];
  configure: NavItem[];
} {
  const isRestaurant = vertical === "restaurant";
  return {
    workspace: [
      { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: "call:read" },
      { to: "/calls", label: "Calls", icon: PhoneCall, permission: "call:read" },
      {
        to: "/bookings",
        label: isRestaurant ? "Reservations" : "Appointments",
        icon: CalendarCheck,
        permission: "booking:read",
      },
      ...(isRestaurant
        ? [
            {
              to: "/orders",
              label: "Orders",
              icon: ShoppingBag,
              permission: "order:read" as Permission,
            },
          ]
        : []),
      { to: "/messages", label: "Messages", icon: MessageSquare, permission: "message:read" },
    ],
    configure: [
      ...(isRestaurant
        ? [
            {
              to: "/menu",
              label: "Menu and stock",
              icon: UtensilsCrossed,
              permission: "menu:read" as Permission,
            },
          ]
        : [
            {
              to: "/providers",
              label: "Doctors",
              icon: Stethoscope,
              permission: "provider:read" as Permission,
            },
          ]),
      { to: "/knowledge", label: "Knowledge setup", icon: BookOpenText, permission: "tenant:read" },
      { to: "/agent", label: "Receptionist", icon: Bot, permission: "agent:read" },
      { to: "/phone-numbers", label: "Phone numbers", icon: Phone, permission: "phone:read" },
      { to: "/team", label: "Team", icon: Users, permission: "tenant:read" },
      { to: "/settings", label: "Settings", icon: Settings, permission: "tenant:read" },
    ],
  };
}

const adminNavigation: NavItem[] = [
  {
    to: "/admin",
    label: "Workspaces",
    icon: ShieldCheck,
    permission: "admin:read",
  },
];

function NavSection({
  label,
  items,
  onNavigate,
}: {
  label: string;
  items: NavItem[];
  onNavigate: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="px-3">
      <p className="px-3 pb-2 pt-5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <div className="space-y-1">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/admin"}
            onClick={onNavigate}
            className={({ isActive }) =>
              joinClasses(
                "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                isActive
                  ? "bg-white/10 text-white"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-100",
              )
            }
          >
            <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {item.label}
          </NavLink>
        ))}
      </div>
    </div>
  );
}

export function AppShell() {
  const { me, signOut } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const profile = me?.profile;
  const tenant = me?.tenant;
  const isPlatformAdmin = profile?.role === "platform_admin";

  const navigation = tenantNavigation(tenant?.vertical);
  const workspaceItems = isPlatformAdmin
    ? []
    : navigation.workspace.filter((item) => (profile ? can(profile.role, item.permission) : false));
  const configureItems = isPlatformAdmin
    ? []
    : navigation.configure.filter((item) => (profile ? can(profile.role, item.permission) : false));
  const platformItems = isPlatformAdmin
    ? adminNavigation.filter((item) => (profile ? can(profile.role, item.permission) : false))
    : [];

  function closeMobile() {
    setMobileOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={closeMobile}
        />
      ) : null}

      <aside
        className={joinClasses(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-slate-950 transition-transform duration-200 lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
          <Logo tone="light" />
          <button
            type="button"
            onClick={closeMobile}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mx-3 mt-4 rounded-lg border border-white/5 bg-white/5 px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {isPlatformAdmin ? "Platform" : "Workspace"}
          </p>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium text-slate-200">
              {isPlatformAdmin ? "Rapida Frontdesk" : (tenant?.name ?? "No workspace")}
            </p>
            {tenant ? (
              <Badge tone={tenant.status === "active" ? "green" : "red"}>
                {tenant.status === "active" ? "Live" : "Paused"}
              </Badge>
            ) : null}
          </div>
        </div>

        <nav className="scrollbar-thin flex-1 overflow-y-auto pb-4">
          {workspaceItems.length > 0 ? (
            <>
              <NavSection label="Workspace" items={workspaceItems} onNavigate={closeMobile} />
              <NavSection label="Configure" items={configureItems} onNavigate={closeMobile} />
            </>
          ) : null}
          {platformItems.length > 0 ? (
            <NavSection label="Platform" items={platformItems} onNavigate={closeMobile} />
          ) : null}
        </nav>

        {profile ? (
          <div className="border-t border-white/10 p-3">
            <div className="flex items-center gap-3 rounded-lg px-2 py-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600/20 text-xs font-semibold text-brand-300">
                {initials(profile.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-200">{profile.name}</p>
                <p className="truncate text-xs text-slate-500">{profile.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : null}
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-slate-200 p-2 text-slate-600"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Logo />
        </header>

        <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          {tenant?.status === "suspended" ? (
            <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
              This workspace is suspended. Calls to your numbers are paused until it is reactivated.
            </div>
          ) : null}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
