import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, Pencil, Plus, Stethoscope } from "lucide-react";
import {
  DEFAULT_BUSINESS_HOURS,
  WEEKDAYS,
  can,
  type Agent,
  type BusinessHours,
  type Provider,
  type Weekday,
} from "@rapida/shared";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Field,
  Input,
  LoadingPanel,
  Modal,
  PageHeader,
  Select,
  SuccessNote,
  Toggle,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

interface ProviderForm {
  name: string;
  specialty: string;
  slotMinutes: string;
  active: boolean;
  workingHours: BusinessHours;
}

function emptyProviderForm(hours: BusinessHours): ProviderForm {
  return {
    name: "",
    specialty: "",
    slotMinutes: "30",
    active: true,
    workingHours: structuredClone(hours),
  };
}

function formFromProvider(provider: Provider): ProviderForm {
  return {
    name: provider.name,
    specialty: provider.specialty,
    slotMinutes: String(provider.slotMinutes),
    active: provider.active,
    workingHours: structuredClone(provider.workingHours),
  };
}

function hoursSummary(hours: BusinessHours): string {
  const open = WEEKDAYS.filter((day) => !hours[day].closed);
  if (open.length === 0) return "No working days";
  if (open.length === 7) return `Every day, ${hours.monday.open}–${hours.monday.close}`;
  const first = hours[open[0] as Weekday];
  return `${open
    .map((day) => day.slice(0, 3).replace(/^./, (letter) => letter.toUpperCase()))
    .join(", ")} · ${first.open}–${first.close}`;
}

export function ProvidersPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "provider:manage") : false;

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Provider | null>(null);
  const [form, setForm] = useState<ProviderForm>(() => emptyProviderForm(DEFAULT_BUSINESS_HOURS));
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const providersQuery = useQuery({
    queryKey: ["providers", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: Provider[] }>("/providers"),
  });

  const agentsQuery = useQuery({
    queryKey: ["agents", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: Agent[] }>("/agents"),
  });

  const saveMutation = useMutation({
    mutationFn: (values: ProviderForm) => {
      const payload = {
        name: values.name.trim(),
        specialty: values.specialty.trim(),
        slotMinutes: Number.parseInt(values.slotMinutes, 10) || 30,
        active: values.active,
        workingHours: values.workingHours,
      };
      return editing
        ? api.patch<{ item: Provider }>(`/providers/${editing.id}`, payload)
        : api.post<{ item: Provider }>("/providers", payload);
    },
    onSuccess: (result) => {
      setModalOpen(false);
      setFormError(null);
      setNotice(
        editing ? `${result.item.name} updated.` : `${result.item.name} can now take appointments.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["providers"] });
      void queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
    onError: (cause) => {
      setFormError(cause instanceof ApiError ? cause.message : "The clinician could not be saved.");
    },
  });

  if (!tenant) return null;
  if (tenant.vertical !== "clinic") return null;

  const providers = providersQuery.data?.items ?? [];
  const agent = agentsQuery.data?.items[0];
  const defaultHours = agent?.businessHours ?? DEFAULT_BUSINESS_HOURS;
  const activeCount = providers.filter((provider) => provider.active).length;

  function updateDay(day: Weekday, patch: Partial<BusinessHours[Weekday]>) {
    setForm((current) => ({
      ...current,
      workingHours: {
        ...current.workingHours,
        [day]: { ...current.workingHours[day], ...patch },
      },
    }));
  }

  function openCreate() {
    setEditing(null);
    setForm(emptyProviderForm(defaultHours));
    setFormError(null);
    setModalOpen(true);
  }

  function openEdit(provider: Provider) {
    setEditing(provider);
    setForm(formFromProvider(provider));
    setFormError(null);
    setModalOpen(true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    saveMutation.mutate(form);
  }

  return (
    <div>
      <PageHeader
        title="Doctors and availability"
        description="Appointments are offered only in a clinician's working hours. Add each doctor and the days they see patients."
        actions={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Add clinician
            </Button>
          ) : undefined
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {[
          { label: "Clinicians", value: providers.length },
          { label: "Accepting appointments", value: activeCount },
          {
            label: "Clinic timezone",
            value: tenant.timezone.replaceAll("_", " "),
          },
        ].map((stat) => (
          <Card key={stat.label} className="p-5">
            <p className="text-sm text-slate-500">{stat.label}</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{stat.value}</p>
          </Card>
        ))}
      </div>

      {providersQuery.isPending ? (
        <Card>
          <LoadingPanel label="Loading clinicians" />
        </Card>
      ) : providersQuery.isError ? (
        <Card className="p-5">
          <ErrorPanel
            message={
              providersQuery.error instanceof Error
                ? providersQuery.error.message
                : "Clinicians could not be loaded"
            }
            onRetry={() => void providersQuery.refetch()}
          />
        </Card>
      ) : providers.length === 0 ? (
        <Card>
          <EmptyState
            icon={Stethoscope}
            title="No clinicians yet"
            description="Add the doctors or practitioners who see patients. The receptionist will offer times inside their working hours."
            action={
              canManage ? <Button onClick={openCreate}>Add the first clinician</Button> : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((provider) => (
            <Card key={provider.id} className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                    <Stethoscope className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{provider.name}</p>
                    <p className="text-xs text-slate-500">
                      {provider.specialty || "General practice"} · {provider.slotMinutes} minute
                      slots
                    </p>
                  </div>
                </div>
                <Badge tone={provider.active ? "green" : "slate"}>
                  {provider.active ? "Accepting" : "Paused"}
                </Badge>
              </div>
              <p className="mt-4 flex items-start gap-2 text-xs text-slate-500">
                <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {hoursSummary(provider.workingHours)}
              </p>
              {canManage ? (
                <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(provider)}>
                    <Pencil className="h-3.5 w-3.5" />
                    Edit availability
                  </Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : "Add a clinician"}
        description="Only appointments inside these hours are offered to callers."
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="provider-form" loading={saveMutation.isPending}>
              {editing ? "Save changes" : "Add clinician"}
            </Button>
          </>
        }
      >
        <form id="provider-form" className="space-y-5" onSubmit={(event) => void submit(event)}>
          {formError ? <ErrorPanel message={formError} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor="provider-name">
              <Input
                id="provider-name"
                required
                minLength={2}
                maxLength={100}
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="Dr. Priya Nair"
              />
            </Field>
            <Field label="Specialty" htmlFor="provider-specialty">
              <Input
                id="provider-specialty"
                maxLength={100}
                value={form.specialty}
                onChange={(event) => setForm({ ...form, specialty: event.target.value })}
                placeholder="Family medicine"
              />
            </Field>
            <Field label="Appointment length" htmlFor="provider-slot">
              <Select
                id="provider-slot"
                value={form.slotMinutes}
                onChange={(event) => setForm({ ...form, slotMinutes: event.target.value })}
              >
                {[10, 15, 20, 30, 45, 60, 90, 120].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} minutes
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end pb-2">
              <Toggle
                checked={form.active}
                onChange={(active) => setForm({ ...form, active })}
                label="Accepting appointments"
                description="Paused clinicians stay on the page but are not offered."
              />
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">Working hours</p>
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {WEEKDAYS.map((day) => {
                const schedule = form.workingHours[day];
                return (
                  <div
                    key={day}
                    className="flex flex-wrap items-center gap-3 px-4 py-2.5 sm:flex-nowrap"
                  >
                    <label className="flex w-32 items-center gap-2 text-sm font-medium capitalize text-slate-700">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                        checked={!schedule.closed}
                        onChange={(event) => updateDay(day, { closed: !event.target.checked })}
                      />
                      {day}
                    </label>
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <Input
                        type="time"
                        aria-label={`${day} opening time`}
                        className="w-32"
                        disabled={schedule.closed}
                        value={schedule.open}
                        onChange={(event) => updateDay(day, { open: event.target.value })}
                      />
                      <span className="text-xs text-slate-400">to</span>
                      <Input
                        type="time"
                        aria-label={`${day} closing time`}
                        className="w-32"
                        disabled={schedule.closed}
                        value={schedule.close}
                        onChange={(event) => updateDay(day, { close: event.target.value })}
                      />
                      {schedule.closed ? (
                        <span className="text-xs font-medium text-slate-400">Closed</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
