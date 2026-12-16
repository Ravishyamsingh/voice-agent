import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { BookOpenText, Building2, CheckCircle2, Globe2, Route, ShieldCheck } from "lucide-react";
import {
  COMMON_TIMEZONES,
  CURRENCY_OPTIONS,
  SERVICE_MODE_LABELS,
  can,
  type RoutingContacts,
  type ServiceMode,
  type Tenant,
} from "@rapida/shared";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorPanel,
  Field,
  Input,
  PageHeader,
  Select,
  SuccessNote,
  Textarea,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

const serviceModes: ServiceMode[] = ["appointments", "reservations", "orders", "hybrid"];

interface SettingsForm {
  name: string;
  timezone: string;
  currency: string;
  serviceMode: ServiceMode;
  phone: string;
  website: string;
  address: string;
  description: string;
  routing: { admin: string; handover: string; supplier: string };
}

function formFromTenant(tenant: Tenant): SettingsForm {
  return {
    name: tenant.name,
    timezone: tenant.timezone,
    currency: tenant.currency,
    serviceMode: tenant.serviceMode,
    phone: tenant.phone ?? "",
    website: tenant.website ?? "",
    address: tenant.address ?? "",
    description: tenant.description,
    routing: {
      admin: tenant.routing.admin ?? "",
      handover: tenant.routing.handover ?? "",
      supplier: tenant.routing.supplier ?? "",
    },
  };
}

function routingPayload(routing: SettingsForm["routing"]): Partial<RoutingContacts> {
  return {
    admin: routing.admin.trim() ? routing.admin.trim() : null,
    handover: routing.handover.trim() ? routing.handover.trim() : null,
    supplier: routing.supplier.trim() ? routing.supplier.trim() : null,
  };
}

export function SettingsPage() {
  const { api, me, refreshMe } = useAuth();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "tenant:manage") : false;
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.patch<{ tenant: Tenant }>("/tenants", payload),
    onSuccess: async (result) => {
      setError(null);
      setFieldErrors({});
      setNotice(`Saved. ${result.tenant.name} is up to date.`);
      setForm(formFromTenant(result.tenant));
      await refreshMe();
    },
    onError: (cause) => {
      setNotice(null);
      if (cause instanceof ApiError) {
        setError(cause.message);
        const details = cause.details as { fields?: Record<string, string[] | string> } | undefined;
        if (details?.fields) {
          const mapped: Record<string, string> = {};
          for (const [key, value] of Object.entries(details.fields)) {
            mapped[key] = Array.isArray(value) ? (value[0] ?? "") : value;
          }
          setFieldErrors(mapped);
        }
      } else {
        setError("The settings could not be saved.");
      }
    },
  });

  if (!tenant) return null;

  const current = form ?? formFromTenant(tenant);
  const isRestaurant = tenant.vertical === "restaurant";
  const timezoneOptions = (COMMON_TIMEZONES as readonly string[]).includes(current.timezone)
    ? COMMON_TIMEZONES
    : [current.timezone, ...COMMON_TIMEZONES];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setFieldErrors({});
    saveMutation.mutate({
      name: current.name,
      timezone: current.timezone,
      currency: current.currency,
      serviceMode: current.serviceMode,
      phone: current.phone.trim() ? current.phone.trim() : null,
      website: current.website.trim() || null,
      address: current.address.trim() || null,
      description: current.description,
      ...(isRestaurant ? { routing: routingPayload(current.routing) } : {}),
    });
  }

  return (
    <div>
      <PageHeader
        title="Settings"
        description="The business details the receptionist uses on every call, plus the people who handle escalations."
        actions={
          <Badge tone={tenant.status === "active" ? "green" : "red"}>
            {tenant.status === "active" ? "Workspace live" : "Workspace paused"}
          </Badge>
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      <form className="space-y-6" onSubmit={(event) => void submit(event)}>
        {error ? <ErrorPanel message={error} /> : null}
        {!canManage ? (
          <div className="rounded-xl border border-slate-200 bg-slate-100/70 px-5 py-4 text-sm text-slate-600">
            Staff accounts can review settings but only workspace admins can change them.
          </div>
        ) : null}

        <Card>
          <CardHeader
            title="Business profile"
            description="Shown in the dashboard and used to introduce the business on calls."
            action={
              <span className="rounded-lg bg-brand-50 p-2 text-brand-700">
                <Building2 className="h-4 w-4" />
              </span>
            }
          />
          <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
            <Field label="Business name" htmlFor="tenant-name" error={fieldErrors.name}>
              <Input
                id="tenant-name"
                required
                minLength={2}
                maxLength={80}
                disabled={!canManage}
                value={current.name}
                onChange={(event) => setForm({ ...current, name: event.target.value })}
              />
            </Field>
            <Field
              label="Public phone"
              htmlFor="tenant-phone"
              error={fieldErrors.phone}
              hint="Optional contact number shown to callers."
            >
              <Input
                id="tenant-phone"
                placeholder="+919980916929"
                disabled={!canManage}
                value={current.phone}
                onChange={(event) => setForm({ ...current, phone: event.target.value })}
              />
            </Field>
            <Field label="Timezone" htmlFor="tenant-timezone" error={fieldErrors.timezone}>
              <Select
                id="tenant-timezone"
                disabled={!canManage}
                value={current.timezone}
                onChange={(event) => setForm({ ...current, timezone: event.target.value })}
              >
                {timezoneOptions.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll("_", " ")}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Currency" htmlFor="tenant-currency" error={fieldErrors.currency}>
              <Select
                id="tenant-currency"
                disabled={!canManage}
                value={current.currency}
                onChange={(event) => setForm({ ...current, currency: event.target.value })}
              >
                {CURRENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="How calls are handled"
              htmlFor="tenant-mode"
              error={fieldErrors.serviceMode}
            >
              <Select
                id="tenant-mode"
                disabled={!canManage}
                value={current.serviceMode}
                onChange={(event) =>
                  setForm({
                    ...current,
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
            <Field label="Website" htmlFor="tenant-website" error={fieldErrors.website}>
              <Input
                id="tenant-website"
                placeholder="https://example.com"
                disabled={!canManage}
                value={current.website}
                onChange={(event) => setForm({ ...current, website: event.target.value })}
              />
            </Field>
            <Field
              label="Address"
              htmlFor="tenant-address"
              error={fieldErrors.address}
              className="sm:col-span-2"
            >
              <Input
                id="tenant-address"
                placeholder="Street, area, city"
                disabled={!canManage}
                value={current.address}
                onChange={(event) => setForm({ ...current, address: event.target.value })}
              />
            </Field>
            <Field
              label="What the business does"
              htmlFor="tenant-description"
              error={fieldErrors.description}
              className="sm:col-span-2"
            >
              <Textarea
                id="tenant-description"
                rows={3}
                maxLength={1000}
                disabled={!canManage}
                value={current.description}
                onChange={(event) => setForm({ ...current, description: event.target.value })}
              />
            </Field>
          </div>
        </Card>

        {isRestaurant ? (
          <Card>
            <CardHeader
              title="Callback routing"
              description="Where the receptionist sends requests it cannot resolve. Numbers are internal and never read out to callers."
              action={
                <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
                  <Route className="h-4 w-4" />
                </span>
              }
            />
            <div className="grid gap-5 px-5 py-5 lg:grid-cols-3">
              <Field
                label="Admin"
                htmlFor="routing-admin"
                hint="Payments, refunds, payouts, billing."
                error={fieldErrors["routing.admin"]}
              >
                <Input
                  id="routing-admin"
                  placeholder="+919980916929"
                  disabled={!canManage}
                  value={current.routing.admin}
                  onChange={(event) =>
                    setForm({
                      ...current,
                      routing: { ...current.routing, admin: event.target.value },
                    })
                  }
                />
              </Field>
              <Field
                label="Handover coordinator"
                htmlFor="routing-handover"
                hint="Pickup, delivery, missing or wrong items."
                error={fieldErrors["routing.handover"]}
              >
                <Input
                  id="routing-handover"
                  placeholder="+919980916929"
                  disabled={!canManage}
                  value={current.routing.handover}
                  onChange={(event) =>
                    setForm({
                      ...current,
                      routing: { ...current.routing, handover: event.target.value },
                    })
                  }
                />
              </Field>
              <Field
                label="Supplier"
                htmlFor="routing-supplier"
                hint="Ingredients, allergens, dietary suitability."
                error={fieldErrors["routing.supplier"]}
              >
                <Input
                  id="routing-supplier"
                  placeholder="+919980916929"
                  disabled={!canManage}
                  value={current.routing.supplier}
                  onChange={(event) =>
                    setForm({
                      ...current,
                      routing: { ...current.routing, supplier: event.target.value },
                    })
                  }
                />
              </Field>
            </div>
          </Card>
        ) : null}

        {canManage ? (
          <div className="flex justify-end">
            <Button type="submit" loading={saveMutation.isPending}>
              Save settings
            </Button>
          </div>
        ) : null}
      </form>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Knowledge base"
            description="The document the receptionist uses to answer business questions."
            action={
              <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
                <BookOpenText className="h-4 w-4" />
              </span>
            }
          />
          <div className="px-5 py-5">
            {tenant.knowledgeDocumentName ? (
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" />
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    {tenant.knowledgeDocumentName}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {(tenant.knowledgeBaseText?.length ?? 0).toLocaleString()} characters stored for
                    call answers.
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                No knowledge base has been added yet. Upload a document so the receptionist can
                answer detailed questions.
              </p>
            )}
            <Link
              to="/knowledge"
              className="mt-4 inline-flex text-sm font-medium text-brand-700 hover:text-brand-800"
            >
              {tenant.knowledgeDocumentName ? "Replace or refresh" : "Upload a document"} →
            </Link>
          </div>
        </Card>

        <div className="rounded-xl border border-slate-200 bg-slate-100/60 p-5">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <ShieldCheck className="h-4 w-4 text-slate-500" />
            Privacy guardrails
          </p>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li>The receptionist never asks for a UPI PIN, OTP, password, or full card number.</li>
            <li>Payment problems are recorded and routed to Admin instead of being promised.</li>
            <li>Callbacks are requested, never promised at a guessed time.</li>
          </ul>
          <p className="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
            <Globe2 className="h-3.5 w-3.5" />
            Workspace ID: <span className="font-mono">{tenant.id}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
