import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CalendarPlus, Phone, Search, UtensilsCrossed } from "lucide-react";
import {
  BOOKING_STATUSES,
  can,
  type Appointment,
  type BookingStatus,
  type Provider,
  type Reservation,
} from "@rapida/shared";
import { BookingStatusBadge } from "../components/StatusBadge";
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
  Textarea,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  dateTimeLocalInZone,
  formatDateTime,
  formatPhone,
  localDateTimeToIso,
  statusLabel,
} from "../lib/format";

type BookingRow = {
  id: string;
  name: string;
  phone: string;
  startsAt: string;
  status: BookingStatus;
  detail: string;
  providerName: string | null;
  source: "phone" | "dashboard";
};

type BookingResponse = {
  items: Array<Appointment | Reservation>;
};

interface BookingFormState {
  name: string;
  phone: string;
  startsAt: string;
  durationMinutes: string;
  partySize: string;
  providerId: string;
  detail: string;
}

function nextDefaultStart(timezone: string): string {
  const tomorrow = new Date(Date.now() + 86400000);
  return dateTimeLocalInZone(tomorrow, timezone).replace(/T\d{2}:\d{2}$/, "T10:00");
}

const emptyForm: BookingFormState = {
  name: "",
  phone: "",
  startsAt: "",
  durationMinutes: "30",
  partySize: "2",
  providerId: "",
  detail: "",
};

export function BookingsPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const tenant = me?.tenant;
  const isClinic = tenant?.vertical === "clinic";
  const canManage = me?.profile ? can(me.profile.role, "booking:manage") : false;

  const [view, setView] = useState<"upcoming" | "past" | "all">("upcoming");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<BookingFormState>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const bookingsQuery = useQuery({
    queryKey: ["bookings", tenant?.id, tenant?.vertical],
    enabled: Boolean(tenant),
    queryFn: () => {
      if (!tenant) throw new Error("No workspace is available");
      const path = tenant.vertical === "clinic" ? "/appointments" : "/reservations";
      return api.get<BookingResponse>(`${path}?limit=200`);
    },
  });

  const providersQuery = useQuery({
    queryKey: ["providers", tenant?.id],
    enabled: Boolean(tenant && tenant.vertical === "clinic"),
    queryFn: () => api.get<{ items: Provider[] }>("/providers"),
  });

  const rows = useMemo<BookingRow[]>(() => {
    const items = bookingsQuery.data?.items ?? [];
    return items
      .map((item) => {
        if ("patientName" in item) {
          return {
            id: item.id,
            name: item.patientName,
            phone: item.patientPhone,
            startsAt: item.startsAt,
            status: item.status,
            detail: `${item.durationMinutes} min · ${item.reason || "General visit"}`,
            providerName: item.providerName,
            source: item.source,
          };
        }
        return {
          id: item.id,
          name: item.guestName,
          phone: item.guestPhone,
          startsAt: item.startsAt,
          status: item.status,
          detail: `Party of ${item.partySize} · ${item.notes || "No notes"}`,
          providerName: null,
          source: item.source,
        };
      })
      .sort((a, b) =>
        view === "past"
          ? b.startsAt.localeCompare(a.startsAt)
          : a.startsAt.localeCompare(b.startsAt),
      );
  }, [bookingsQuery.data, view]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const now = Date.now();
    return rows.filter((row) => {
      const startsAt = new Date(row.startsAt).getTime();
      if (view === "upcoming" && startsAt < now - 3600000) return false;
      if (view === "past" && startsAt >= now) return false;
      if (!term) return true;
      return (
        row.name.toLowerCase().includes(term) ||
        row.phone.toLowerCase().includes(term) ||
        row.detail.toLowerCase().includes(term)
      );
    });
  }, [rows, search, view]);

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => {
      if (!tenant) throw new Error("No workspace is available");
      const path = tenant.vertical === "clinic" ? "/appointments" : "/reservations";
      return api.post(path, payload);
    },
    onSuccess: () => {
      setCreating(false);
      setForm(emptyForm);
      setNotice(isClinic ? "Appointment added to the calendar." : "Reservation added to the book.");
      void queryClient.invalidateQueries({ queryKey: ["bookings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (error) => {
      setFormError(error instanceof ApiError ? error.message : "The booking could not be saved.");
    },
  });

  const statusMutation = useMutation({
    mutationFn: (input: { id: string; status: BookingStatus }) => {
      if (!tenant) throw new Error("No workspace is available");
      const path = tenant.vertical === "clinic" ? "/appointments" : "/reservations";
      return api.patch(`${path}/${input.id}`, { status: input.status });
    },
    onSuccess: () => {
      setNotice("Booking status updated.");
      void queryClient.invalidateQueries({ queryKey: ["bookings"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (error) => {
      setNotice(error instanceof ApiError ? error.message : "The status could not be updated.");
    },
  });

  if (!tenant) return null;
  const workspace = tenant;

  const bookingLabel = isClinic ? "appointment" : "reservation";
  const bookingsLabel = isClinic ? "Appointments" : "Reservations";

  const providers = providersQuery.data?.items ?? [];

  function openCreate() {
    const verticalDefaults = isClinic ? "30" : "2";
    setForm({
      ...emptyForm,
      startsAt: nextDefaultStart(workspace.timezone),
      durationMinutes: verticalDefaults,
      partySize: verticalDefaults,
      providerId: isClinic ? (providers.find((provider) => provider.active)?.id ?? "") : "",
    });
    setFormError(null);
    setCreating(true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const startsAt = localDateTimeToIso(form.startsAt, workspace.timezone);
    if (!startsAt) {
      setFormError("Choose a valid date and time.");
      return;
    }

    if (isClinic) {
      createMutation.mutate({
        patientName: form.name,
        patientPhone: form.phone,
        providerId: form.providerId || null,
        startsAt,
        durationMinutes: Number(form.durationMinutes),
        reason: form.detail,
      });
    } else {
      createMutation.mutate({
        guestName: form.name,
        guestPhone: form.phone,
        startsAt,
        partySize: Number(form.partySize),
        notes: form.detail,
      });
    }
  }

  return (
    <div>
      <PageHeader
        title={bookingsLabel}
        description={
          isClinic
            ? "Patient visits booked by the receptionist or added by your team."
            : "Tables booked by the virtual host or added by your team."
        }
        actions={
          canManage ? (
            <Button onClick={openCreate}>
              <CalendarPlus className="h-4 w-4" />
              New {bookingLabel}
            </Button>
          ) : null
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      {bookingsQuery.isError ? (
        <div className="mb-6">
          <ErrorPanel
            message={
              bookingsQuery.error instanceof Error
                ? bookingsQuery.error.message
                : "Bookings could not be loaded"
            }
            onRetry={() => void bookingsQuery.refetch()}
          />
        </div>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex rounded-lg bg-slate-100 p-1">
            {(["upcoming", "past", "all"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setView(option)}
                className={
                  view === option
                    ? "rounded-md bg-white px-3 py-1.5 text-xs font-medium text-slate-900 shadow-sm"
                    : "rounded-md px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-700"
                }
              >
                {option === "all" ? "All" : option === "past" ? "Past" : "Upcoming"}
              </button>
            ))}
          </div>
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search by name, phone, or notes"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <span className="ml-auto text-xs text-slate-500">
            {filtered.length} {filtered.length === 1 ? bookingLabel : `${bookingLabel}s`}
          </span>
        </div>

        {bookingsQuery.isPending ? (
          <LoadingPanel label={`Loading ${bookingLabel}s`} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={isClinic ? CalendarCheck : UtensilsCrossed}
            title={
              rows.length === 0 ? `No ${bookingLabel}s yet` : `No ${bookingLabel}s in this view`
            }
            description={
              rows.length === 0
                ? `When a caller books a ${bookingLabel}, it will appear here. You can also add one manually.`
                : "Change the filter or search term to see more bookings."
            }
            action={
              canManage && rows.length === 0 ? (
                <Button variant="secondary" onClick={openCreate}>
                  Add the first {bookingLabel}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">{isClinic ? "Patient" : "Guest"}</th>
                  {isClinic ? <th className="px-5 py-3 font-medium">Doctor</th> : null}
                  <th className="px-5 py-3 font-medium">When</th>
                  <th className="px-5 py-3 font-medium">Details</th>
                  <th className="px-5 py-3 font-medium">Source</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  {canManage ? <th className="px-5 py-3 font-medium">Update</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((row) => (
                  <tr key={row.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-900">{row.name}</p>
                      <p className="flex items-center gap-1 text-xs text-slate-500">
                        <Phone className="h-3 w-3" />
                        {formatPhone(row.phone)}
                      </p>
                    </td>
                    {isClinic ? (
                      <td className="px-5 py-4 text-slate-600">
                        {row.providerName ?? "Any clinician"}
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap px-5 py-4 text-slate-700">
                      {formatDateTime(row.startsAt, tenant.timezone)}
                    </td>
                    <td className="max-w-[280px] px-5 py-4">
                      <p className="truncate text-slate-600">{row.detail}</p>
                    </td>
                    <td className="px-5 py-4">
                      <Badge tone={row.source === "phone" ? "brand" : "slate"}>
                        {row.source === "phone" ? "Receptionist" : "Dashboard"}
                      </Badge>
                    </td>
                    <td className="px-5 py-4">
                      <BookingStatusBadge status={row.status} />
                    </td>
                    {canManage ? (
                      <td className="px-5 py-4">
                        <Select
                          aria-label={`Update status for ${row.name}`}
                          className="h-9 min-w-[130px] text-xs"
                          value={row.status}
                          disabled={
                            statusMutation.isPending && statusMutation.variables?.id === row.id
                          }
                          onChange={(event) =>
                            statusMutation.mutate({
                              id: row.id,
                              status: event.target.value as BookingStatus,
                            })
                          }
                        >
                          {BOOKING_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {statusLabel(status)}
                            </option>
                          ))}
                        </Select>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={`New ${bookingLabel}`}
        description={
          isClinic
            ? "Add a patient visit directly to the clinic calendar."
            : "Add a table directly to the reservation book."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" form="booking-form" loading={createMutation.isPending}>
              Save {bookingLabel}
            </Button>
          </>
        }
      >
        <form id="booking-form" className="space-y-4" onSubmit={(event) => void submit(event)}>
          {formError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {formError}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={isClinic ? "Patient name" : "Guest name"} htmlFor="booking-name">
              <Input
                id="booking-name"
                required
                minLength={2}
                maxLength={100}
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field
              label="Phone number"
              htmlFor="booking-phone"
              hint="E.164 format, such as +14155550123"
            >
              <Input
                id="booking-phone"
                required
                placeholder="+14155550123"
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date and time" htmlFor="booking-time">
              <Input
                id="booking-time"
                type="datetime-local"
                required
                value={form.startsAt}
                onChange={(event) => setForm({ ...form, startsAt: event.target.value })}
              />
            </Field>
            {isClinic ? (
              <Field label="Visit length" htmlFor="booking-duration">
                <Select
                  id="booking-duration"
                  value={form.durationMinutes}
                  onChange={(event) => setForm({ ...form, durationMinutes: event.target.value })}
                >
                  {[15, 30, 45, 60, 90].map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes} minutes
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <Field label="Party size" htmlFor="booking-party">
                <Input
                  id="booking-party"
                  type="number"
                  min={1}
                  max={30}
                  required
                  value={form.partySize}
                  onChange={(event) => setForm({ ...form, partySize: event.target.value })}
                />
              </Field>
            )}
          </div>

          {isClinic ? (
            <Field
              label="Doctor"
              htmlFor="booking-provider"
              hint="Availability follows the clinician's working hours."
            >
              <Select
                id="booking-provider"
                value={form.providerId}
                onChange={(event) => {
                  const providerId = event.target.value;
                  const provider = providers.find((entry) => entry.id === providerId);
                  setForm({
                    ...form,
                    providerId,
                    durationMinutes: provider ? String(provider.slotMinutes) : form.durationMinutes,
                  });
                }}
              >
                <option value="">Any available clinician</option>
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                    {provider.active ? "" : " (paused)"}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}

          <Field
            label={isClinic ? "Reason for visit" : "Notes"}
            htmlFor="booking-detail"
            hint={
              isClinic
                ? "Optional. Shared with the care team."
                : "Optional. Occasion, seating, or allergy notes."
            }
          >
            <Textarea
              id="booking-detail"
              rows={3}
              maxLength={300}
              value={form.detail}
              onChange={(event) => setForm({ ...form, detail: event.target.value })}
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
