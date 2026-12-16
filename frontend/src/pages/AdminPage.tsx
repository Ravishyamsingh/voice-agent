import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CalendarCheck,
  Clock3,
  Globe2,
  Phone,
  PhoneCall,
  Plus,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  COMMON_TIMEZONES,
  CURRENCY_OPTIONS,
  SERVICE_MODE_LABELS,
  can,
  type Agent,
  type Call,
  type PhoneNumber,
  type ServiceMode,
  type TenantSummary,
  type Vertical,
} from "@rapida/shared";
import { CallStatusBadge, TenantStatusBadge } from "../components/StatusBadge";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorPanel,
  Field,
  Input,
  LoadingPanel,
  Modal,
  PageHeader,
  Select,
  StatCard,
  SuccessNote,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime, formatDuration, formatPhone, relativeTime } from "../lib/format";

type AdminTab = "workspaces" | "calls";

interface AdminOverview {
  stats: {
    tenantCount: number;
    activeTenantCount: number;
    totalCalls: number;
    totalMinutes: number;
    totalBookings: number;
    totalNumbers: number;
  };
  tenants: TenantSummary[];
}

type AdminCall = Call & { tenantName: string };

interface AdminCreateResponse {
  ownerInvited: boolean;
  ownerAccountCreated: boolean;
  owner: { id: string; email: string; name: string } | null;
}

interface CreateFormState {
  name: string;
  vertical: Vertical;
  timezone: string;
  currency: string;
  serviceMode: ServiceMode;
  ownerName: string;
  ownerEmail: string;
  ownerPassword: string;
}

function emptyCreateForm(): CreateFormState {
  return {
    name: "",
    vertical: "clinic",
    timezone: "America/New_York",
    currency: "USD",
    serviceMode: "appointments",
    ownerName: "",
    ownerEmail: "",
    ownerPassword: "",
  };
}

const serviceModes: ServiceMode[] = ["appointments", "reservations", "orders", "hybrid"];

function createErrorMessage(cause: unknown): string {
  if (!(cause instanceof ApiError)) return "The workspace could not be created.";
  const details = cause.details as { fields?: Record<string, string[] | string> } | undefined;
  const fields = details?.fields;
  if (fields) {
    for (const key of [
      "ownerPassword",
      "ownerEmail",
      "ownerName",
      "name",
      "timezone",
      "vertical",
      "serviceMode",
      "currency",
    ]) {
      const value = fields[key];
      const message = Array.isArray(value) ? value[0] : value;
      if (message) return message;
    }
  }
  return cause.message;
}

export function AdminPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const canManage = me?.profile ? can(me.profile.role, "admin:manage") : false;

  const [tab, setTab] = useState<AdminTab>("workspaces");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<CreateFormState>(emptyCreateForm);
  const [createError, setCreateError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [phoneTenant, setPhoneTenant] = useState<TenantSummary | null>(null);
  const [phoneForm, setPhoneForm] = useState({ e164: "", label: "Reception line", agentId: "" });
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [selectedCall, setSelectedCall] = useState<AdminCall | null>(null);
  const [callTenantId, setCallTenantId] = useState("");

  const overviewQuery = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => api.get<AdminOverview>("/admin/overview"),
  });

  const callsQuery = useQuery({
    queryKey: ["admin-calls", callTenantId],
    queryFn: () =>
      api.get<{ items: AdminCall[] }>(
        `/admin/calls?limit=100${callTenantId ? `&tenantId=${callTenantId}` : ""}`,
      ),
  });

  const agentsQuery = useQuery({
    queryKey: ["admin-agents", phoneTenant?.id],
    enabled: Boolean(phoneTenant),
    queryFn: () => api.get<{ items: Agent[] }>(`/admin/tenants/${phoneTenant?.id}/agents`),
  });

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.post<AdminCreateResponse>("/admin/tenants", payload),
    onSuccess: (result) => {
      setCreating(false);
      setCreateError(null);
      setNotice(
        result.ownerAccountCreated
          ? "Client created. They can sign in immediately with the email and password you entered."
          : "Workspace created. The owner can sign in with the invited email.",
      );
      setCreateForm(emptyCreateForm());
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (cause) => {
      setCreateError(createErrorMessage(cause));
    },
  });

  const statusMutation = useMutation({
    mutationFn: (input: { id: string; status: "active" | "suspended" }) =>
      api.patch(`/admin/tenants/${input.id}`, { status: input.status }),
    onSuccess: (_result, input) => {
      setNotice(input.status === "active" ? "Workspace reactivated." : "Workspace suspended.");
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
    onError: (cause) => {
      setNotice(cause instanceof ApiError ? cause.message : "The status could not be changed.");
    },
  });

  const phoneMutation = useMutation({
    mutationFn: (input: { tenantId: string; payload: Record<string, unknown> }) =>
      api.post<{ item: PhoneNumber }>(
        `/admin/tenants/${input.tenantId}/phone-numbers`,
        input.payload,
      ),
    onSuccess: (result) => {
      setPhoneTenant(null);
      setPhoneForm({ e164: "", label: "Reception line", agentId: "" });
      setPhoneError(null);
      setNotice(`${formatPhone(result.item.e164)} assigned.`);
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-calls"] });
    },
    onError: (cause) => {
      setPhoneError(
        cause instanceof ApiError ? cause.message : "The number could not be assigned.",
      );
    },
  });

  const overview = overviewQuery.data;
  const tenants = useMemo(() => {
    const term = search.trim().toLowerCase();
    const items = overview?.tenants ?? [];
    if (!term) return items;
    return items.filter(
      (tenant) =>
        tenant.name.toLowerCase().includes(term) ||
        tenant.slug.toLowerCase().includes(term) ||
        (tenant.phone ?? "").includes(term),
    );
  }, [overview?.tenants, search]);

  function openCreate() {
    setCreateError(null);
    setCreating(true);
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    createMutation.mutate({
      name: createForm.name,
      vertical: createForm.vertical,
      timezone: createForm.timezone,
      currency: createForm.currency,
      serviceMode: createForm.serviceMode,
      ownerName: createForm.ownerName.trim(),
      ownerEmail: createForm.ownerEmail.trim(),
      ownerPassword: createForm.ownerPassword,
    });
  }

  function openPhone(tenant: TenantSummary) {
    setPhoneTenant(tenant);
    setPhoneForm({ e164: "", label: "Reception line", agentId: "" });
    setPhoneError(null);
  }

  function submitPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!phoneTenant) return;
    setPhoneError(null);
    phoneMutation.mutate({
      tenantId: phoneTenant.id,
      payload: {
        e164: phoneForm.e164.trim(),
        label: phoneForm.label.trim(),
        agentId: phoneForm.agentId,
      },
    });
  }

  if (!overview && overviewQuery.isPending) {
    return (
      <div>
        <PageHeader title="Platform" description="All Rapida Frontdesk workspaces." />
        <Card>
          <LoadingPanel label="Loading the platform" />
        </Card>
      </div>
    );
  }

  if (overviewQuery.isError) {
    return (
      <div>
        <PageHeader title="Platform" description="All Rapida Frontdesk workspaces." />
        <ErrorPanel
          message={
            overviewQuery.error instanceof Error
              ? overviewQuery.error.message
              : "The platform could not be loaded"
          }
          onRetry={() => void overviewQuery.refetch()}
        />
      </div>
    );
  }

  const stats = overview?.stats;
  const calls = callsQuery.data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Platform"
        description="Create workspaces, assign phone numbers, and watch calls across every business."
        actions={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Add client
            </Button>
          ) : undefined
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Workspaces"
          value={stats?.tenantCount ?? 0}
          detail={`${stats?.activeTenantCount ?? 0} active`}
          icon={Building2}
        />
        <StatCard
          label="Calls handled"
          value={stats?.totalCalls ?? 0}
          detail={`${stats?.totalMinutes ?? 0} minutes`}
          icon={PhoneCall}
          accent="blue"
        />
        <StatCard
          label="Bookings"
          value={stats?.totalBookings ?? 0}
          detail="Appointments and reservations"
          icon={CalendarCheck}
          accent="amber"
        />
        <StatCard
          label="Phone numbers"
          value={stats?.totalNumbers ?? 0}
          detail="Connected Twilio lines"
          icon={Phone}
          accent="violet"
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(["workspaces", "calls"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setTab(option)}
            className={
              tab === option
                ? "rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
                : "rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
            }
          >
            {option === "workspaces" ? "Workspaces" : "All calls"}
          </button>
        ))}
      </div>

      {tab === "workspaces" ? (
        <Card>
          <CardHeader
            title="Client workspaces"
            description="Suspend a workspace to pause its calls, or add a phone number for a new client."
            action={
              <div className="relative min-w-[220px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  className="pl-9"
                  placeholder="Search name or number"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            }
          />
          {tenants.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No workspaces match"
              description="Create a workspace for a new client, or clear the search term."
              action={canManage ? <Button onClick={openCreate}>Add client</Button> : undefined}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left text-sm">
                <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3 font-medium">Workspace</th>
                    <th className="px-5 py-3 font-medium">Type</th>
                    <th className="px-5 py-3 font-medium">Numbers</th>
                    <th className="px-5 py-3 font-medium">Usage</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tenants.map((tenant) => (
                    <tr key={tenant.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-4">
                        <p className="font-medium text-slate-900">{tenant.name}</p>
                        <p className="text-xs text-slate-500">
                          {tenant.slug} · {tenant.timezone}
                        </p>
                        {tenant.pendingOwnerEmail ? (
                          <p className="mt-1 text-xs text-amber-700">
                            Invited: {tenant.pendingOwnerEmail}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-5 py-4">
                        <Badge tone={tenant.vertical === "clinic" ? "blue" : "amber"}>
                          {tenant.vertical === "clinic" ? "Clinic" : "Food"}
                        </Badge>
                        <p className="mt-1 text-xs text-slate-500">
                          {SERVICE_MODE_LABELS[tenant.serviceMode]}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <p className="text-slate-700">{tenant.phoneCount}</p>
                        <p className="text-xs text-slate-500">
                          {tenant.phone ? formatPhone(tenant.phone) : "No number yet"}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <p className="text-slate-700">
                          {tenant.usage.calls} calls · {tenant.usage.minutes} min
                        </p>
                        <p className="text-xs text-slate-500">
                          {tenant.usage.bookings} bookings · {tenant.agentCount} agent
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <TenantStatusBadge status={tenant.status} />
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          {canManage ? (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => openPhone(tenant)}>
                                <Phone className="h-3.5 w-3.5" />
                                Add number
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={
                                  statusMutation.isPending &&
                                  statusMutation.variables?.id === tenant.id
                                }
                                onClick={() =>
                                  statusMutation.mutate({
                                    id: tenant.id,
                                    status: tenant.status === "active" ? "suspended" : "active",
                                  })
                                }
                              >
                                {tenant.status === "active" ? "Suspend" : "Reactivate"}
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card>
          <CardHeader
            title="Calls across the platform"
            description="Click a call to review the transcript and outcome."
            action={
              <Select
                className="min-w-[200px]"
                value={callTenantId}
                onChange={(event) => setCallTenantId(event.target.value)}
              >
                <option value="">All workspaces</option>
                {(overview?.tenants ?? []).map((tenant) => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.name}
                  </option>
                ))}
              </Select>
            }
          />
          {callsQuery.isPending ? (
            <LoadingPanel label="Loading calls" />
          ) : callsQuery.isError ? (
            <div className="p-5">
              <ErrorPanel
                message={
                  callsQuery.error instanceof Error
                    ? callsQuery.error.message
                    : "Calls could not be loaded"
                }
                onRetry={() => void callsQuery.refetch()}
              />
            </div>
          ) : calls.length === 0 ? (
            <EmptyState
              icon={PhoneCall}
              title="No calls yet"
              description="Calls appear here once a client's Twilio number is connected and someone dials in."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3 font-medium">Workspace</th>
                    <th className="px-5 py-3 font-medium">Caller</th>
                    <th className="px-5 py-3 font-medium">Started</th>
                    <th className="px-5 py-3 font-medium">Duration</th>
                    <th className="px-5 py-3 font-medium">Outcome</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {calls.map((call) => (
                    <tr
                      key={call.id}
                      className="cursor-pointer hover:bg-slate-50/70"
                      onClick={() => setSelectedCall(call)}
                    >
                      <td className="px-5 py-4 font-medium text-slate-900">{call.tenantName}</td>
                      <td className="px-5 py-4">
                        <p className="text-slate-700">{formatPhone(call.from)}</p>
                        <p className="text-xs text-slate-500">to {formatPhone(call.to)}</p>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">
                        {formatDateTime(call.startedAt, "UTC")}
                      </td>
                      <td className="px-5 py-4 text-slate-600">
                        {formatDuration(call.durationSeconds)}
                      </td>
                      <td className="max-w-[260px] px-5 py-4">
                        <p className="truncate text-xs text-slate-500">
                          {call.outcome ?? "No outcome recorded"}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <CallStatusBadge status={call.status} />
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setSelectedCall(call)}>
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Add a client"
        description="Create a client workspace and a login they can use immediately."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" form="admin-create-form" loading={createMutation.isPending}>
              Create client
            </Button>
          </>
        }
      >
        <form
          id="admin-create-form"
          className="space-y-4"
          onSubmit={(event) => void submitCreate(event)}
        >
          {createError ? <ErrorPanel message={createError} /> : null}
          <Field label="Business name" htmlFor="admin-name">
            <Input
              id="admin-name"
              required
              minLength={2}
              maxLength={80}
              value={createForm.name}
              onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business type" htmlFor="admin-vertical">
              <Select
                id="admin-vertical"
                value={createForm.vertical}
                onChange={(event) => {
                  const vertical = event.target.value as Vertical;
                  setCreateForm({
                    ...createForm,
                    vertical,
                    serviceMode: vertical === "clinic" ? "appointments" : "orders",
                    currency:
                      vertical === "restaurant"
                        ? "INR"
                        : createForm.currency === "INR"
                          ? "USD"
                          : createForm.currency,
                  });
                }}
              >
                <option value="clinic">Clinic</option>
                <option value="restaurant">Restaurant or food business</option>
              </Select>
            </Field>
            <Field label="How calls are handled" htmlFor="admin-mode">
              <Select
                id="admin-mode"
                value={createForm.serviceMode}
                onChange={(event) =>
                  setCreateForm({
                    ...createForm,
                    serviceMode: event.target.value as ServiceMode,
                  })
                }
              >
                {serviceModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {SERVICE_MODE_LABELS[mode]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Timezone" htmlFor="admin-timezone">
              <Select
                id="admin-timezone"
                value={createForm.timezone}
                onChange={(event) => setCreateForm({ ...createForm, timezone: event.target.value })}
              >
                {COMMON_TIMEZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll("_", " ")}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Currency" htmlFor="admin-currency">
              <Select
                id="admin-currency"
                value={createForm.currency}
                onChange={(event) => setCreateForm({ ...createForm, currency: event.target.value })}
              >
                {CURRENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Client owner name" htmlFor="admin-owner-name">
              <Input
                id="admin-owner-name"
                required
                minLength={2}
                maxLength={80}
                autoComplete="name"
                placeholder="Client name"
                value={createForm.ownerName}
                onChange={(event) =>
                  setCreateForm({ ...createForm, ownerName: event.target.value })
                }
              />
            </Field>
            <Field label="Client email" htmlFor="admin-owner-email">
              <Input
                id="admin-owner-email"
                type="email"
                required
                autoComplete="email"
                placeholder="owner@example.com"
                value={createForm.ownerEmail}
                onChange={(event) =>
                  setCreateForm({ ...createForm, ownerEmail: event.target.value })
                }
              />
            </Field>
          </div>
          <Field
            label="Client password"
            htmlFor="admin-owner-password"
            hint="12+ characters with uppercase, lowercase, a number, and a symbol. Share it securely; the client can sign in immediately."
          >
            <Input
              id="admin-owner-password"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={createForm.ownerPassword}
              onChange={(event) =>
                setCreateForm({ ...createForm, ownerPassword: event.target.value })
              }
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={phoneTenant !== null}
        onClose={() => setPhoneTenant(null)}
        title={phoneTenant ? `Add a number for ${phoneTenant.name}` : "Add a number"}
        description="Assign a Twilio number that you already own to this workspace."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPhoneTenant(null)}>
              Cancel
            </Button>
            <Button type="submit" form="admin-phone-form" loading={phoneMutation.isPending}>
              Assign number
            </Button>
          </>
        }
      >
        <form
          id="admin-phone-form"
          className="space-y-4"
          onSubmit={(event) => void submitPhone(event)}
        >
          {phoneError ? <ErrorPanel message={phoneError} /> : null}
          <Field
            label="Phone number"
            htmlFor="admin-phone-e164"
            hint="E.164, such as +919980916929."
          >
            <Input
              id="admin-phone-e164"
              required
              placeholder="+919980916929"
              value={phoneForm.e164}
              onChange={(event) => setPhoneForm({ ...phoneForm, e164: event.target.value })}
            />
          </Field>
          <Field label="Label" htmlFor="admin-phone-label">
            <Input
              id="admin-phone-label"
              required
              minLength={2}
              maxLength={60}
              value={phoneForm.label}
              onChange={(event) => setPhoneForm({ ...phoneForm, label: event.target.value })}
            />
          </Field>
          <Field label="Receptionist" htmlFor="admin-phone-agent">
            <Select
              id="admin-phone-agent"
              required
              value={phoneForm.agentId}
              onChange={(event) => setPhoneForm({ ...phoneForm, agentId: event.target.value })}
            >
              <option value="">Choose a receptionist</option>
              {(agentsQuery.data?.items ?? []).map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
          </Field>
          {agentsQuery.isPending ? (
            <p className="text-xs text-slate-500">Loading receptionists...</p>
          ) : null}
          {(agentsQuery.data?.items ?? []).length === 0 && !agentsQuery.isPending ? (
            <p className="text-xs text-amber-700">
              This workspace has no receptionist yet. Ask the client to finish setup.
            </p>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={selectedCall !== null}
        onClose={() => setSelectedCall(null)}
        title={selectedCall ? `Call from ${formatPhone(selectedCall.from)}` : "Call detail"}
        description={
          selectedCall
            ? `${selectedCall.tenantName} · ${formatDateTime(
                selectedCall.startedAt,
                "UTC",
              )} · ${formatDuration(selectedCall.durationSeconds)}`
            : undefined
        }
        width="lg"
      >
        {selectedCall ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <CallStatusBadge status={selectedCall.status} />
              <Badge tone="slate">to {formatPhone(selectedCall.to)}</Badge>
              <span className="text-xs text-slate-500">
                Ended {selectedCall.endedAt ? relativeTime(selectedCall.endedAt) : "n/a"}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
              <p className="text-xs font-medium text-slate-500">Outcome</p>
              <p className="mt-0.5 text-sm text-slate-800">
                {selectedCall.outcome ?? "No outcome recorded"}
              </p>
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-slate-500">Transcript</p>
              {selectedCall.transcript.length === 0 ? (
                <p className="text-sm text-slate-500">No transcript was stored.</p>
              ) : (
                <ol className="max-h-80 space-y-2 overflow-y-auto">
                  {selectedCall.transcript.map((entry, index) => (
                    <li
                      key={`${entry.at}-${index}`}
                      className={
                        entry.role === "caller"
                          ? "rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700"
                          : entry.role === "assistant"
                            ? "ml-6 rounded-lg bg-brand-50 px-3 py-2 text-sm text-slate-800"
                            : "ml-6 rounded-lg border border-dashed border-slate-200 px-3 py-2 text-xs text-slate-500"
                      }
                    >
                      <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        {entry.role}
                      </p>
                      {entry.text}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <div className="mt-6 rounded-xl border border-slate-200 bg-slate-100/60 px-5 py-4 text-xs text-slate-500">
        <p className="flex items-center gap-2 font-medium text-slate-700">
          <ShieldCheck className="h-4 w-4" />
          Platform guardrails
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <Globe2 className="h-3.5 w-3.5" /> Free-tier serverless
          </span>
          <span className="inline-flex items-center gap-1">
            <Phone className="h-3.5 w-3.5" /> Twilio numbers billed separately
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3.5 w-3.5" /> Active workspaces answer calls
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5" /> Workspace data stays isolated
          </span>
        </p>
      </div>
    </div>
  );
}
