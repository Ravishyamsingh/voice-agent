import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CalendarCheck,
  CheckCircle2,
  Clock3,
  Inbox,
  PackageSearch,
  PhoneCall,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import type { DashboardSummary } from "@rapida/shared";
import { CallStatusBadge, BookingStatusBadge } from "../components/StatusBadge";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorPanel,
  LoadingPanel,
  PageHeader,
  StatCard,
} from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  dateKeyLabel,
  dayLabel,
  formatDateTime,
  formatDuration,
  formatPhone,
  relativeTime,
} from "../lib/format";

export function DashboardPage() {
  const { api, me } = useAuth();
  const navigate = useNavigate();
  const tenant = me?.tenant;

  const summaryQuery = useQuery({
    queryKey: ["dashboard", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => {
      if (!tenant) throw new Error("No workspace is available");
      return api.get<{ summary: DashboardSummary }>("/dashboard");
    },
  });

  if (!tenant) return null;

  const summary = summaryQuery.data?.summary;
  const today = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: tenant.timezone,
  }).format(new Date());
  const maxCalls = Math.max(1, ...(summary?.callsByDay.map((day) => day.count) ?? [1]));
  const firstName = me?.profile?.name.split(" ")[0] ?? "there";

  return (
    <div>
      <PageHeader
        title={`Good to see you, ${firstName}`}
        description={`${today}. Here is what the front desk handled recently.`}
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate("/agent")}>
              Edit receptionist
            </Button>
            <Button onClick={() => navigate("/calls")}>
              View calls
              <ArrowRight className="h-4 w-4" />
            </Button>
          </>
        }
      />

      {summaryQuery.isError ? (
        <div className="mb-6">
          <ErrorPanel
            message={
              summaryQuery.error instanceof Error
                ? summaryQuery.error.message
                : "The dashboard could not be loaded"
            }
            onRetry={() => void summaryQuery.refetch()}
          />
        </div>
      ) : null}

      {summaryQuery.isPending ? (
        <Card>
          <LoadingPanel label="Loading your front desk" />
        </Card>
      ) : summary ? (
        <>
          {summary.newMessages > 0 ? (
            <Link
              to="/messages"
              className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 transition hover:border-amber-300"
            >
              <div className="flex items-center gap-3">
                <span className="rounded-lg bg-amber-100 p-2 text-amber-700">
                  <Inbox className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-medium text-amber-900">
                    {summary.newMessages} new{" "}
                    {summary.newMessages === 1 ? "message is" : "messages are"} waiting
                  </p>
                  <p className="text-xs text-amber-700">
                    Callers asked for a follow-up. Review the details and mark them handled.
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-amber-700" />
            </Link>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Calls today"
              value={summary.callsToday}
              detail={`${summary.callsThisWeek} this week`}
              icon={PhoneCall}
              accent="brand"
            />
            <StatCard
              label="Answer rate"
              value={`${summary.answerRate}%`}
              detail="Calls answered by the agent"
              icon={CheckCircle2}
              accent="blue"
            />
            <StatCard
              label="Minutes handled"
              value={summary.minutesHandled}
              detail="Total conversation time"
              icon={Clock3}
              accent="violet"
            />
            <StatCard
              label="Upcoming bookings"
              value={summary.bookingsUpcoming}
              detail="Next 7 days"
              icon={CalendarCheck}
              accent="amber"
            />
            {tenant.vertical === "restaurant" ? (
              <>
                <StatCard
                  label="Orders today"
                  value={summary.ordersToday}
                  detail="Placed by callers or the team"
                  icon={ShoppingBag}
                  accent="brand"
                />
                <StatCard
                  label="Low stock"
                  value={summary.lowStockItems}
                  detail="Dishes at 3 or fewer"
                  icon={PackageSearch}
                  accent="amber"
                />
              </>
            ) : null}
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_1fr]">
            <Card>
              <CardHeader
                title="Call volume"
                description="Answered calls over the last 7 days"
                action={
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                    {summary.callsThisWeek} calls
                  </span>
                }
              />
              <div className="px-5 pb-5 pt-6">
                <div className="flex h-44 items-end gap-2 sm:gap-3">
                  {summary.callsByDay.map((day, index) => {
                    const isToday = index === summary.callsByDay.length - 1;
                    const height = Math.max(6, Math.round((day.count / maxCalls) * 100));
                    return (
                      <div key={day.date} className="flex flex-1 flex-col items-center gap-2">
                        <span className="text-xs font-medium text-slate-500">{day.count}</span>
                        <div className="flex h-32 w-full items-end rounded-md bg-slate-50">
                          <div
                            className={
                              isToday
                                ? "w-full rounded-md bg-brand-600"
                                : "w-full rounded-md bg-brand-300"
                            }
                            style={{ height: `${height}%` }}
                            title={`${dateKeyLabel(day.date)}: ${day.count} calls`}
                          />
                        </div>
                        <div className="text-center">
                          <p className="text-xs font-medium text-slate-600">{dayLabel(day.date)}</p>
                          <p className="text-[10px] text-slate-400">{dateKeyLabel(day.date)}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Upcoming bookings"
                description="The next appointments and reservations"
                action={
                  <Link
                    to="/bookings"
                    className="text-xs font-medium text-brand-700 hover:text-brand-800"
                  >
                    View all
                  </Link>
                }
              />
              {summary.upcomingBookings.length === 0 ? (
                <EmptyState
                  icon={CalendarCheck}
                  title="No bookings yet"
                  description="When a caller books through the receptionist, it will appear here."
                />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {summary.upcomingBookings.map((booking) => (
                    <li key={booking.id} className="flex items-start gap-3 px-5 py-3.5">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                        <CalendarCheck className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {booking.name}
                          </p>
                          <BookingStatusBadge status={booking.status} />
                        </div>
                        <p className="text-xs text-slate-500">
                          {booking.detail} · {formatDateTime(booking.startsAt, tenant.timezone)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card className="mt-6">
            <CardHeader
              title="Recent calls"
              description="The latest conversations handled by your receptionist"
              action={
                <Link
                  to="/calls"
                  className="text-xs font-medium text-brand-700 hover:text-brand-800"
                >
                  View all calls
                </Link>
              }
            />
            {summary.recentCalls.length === 0 ? (
              <EmptyState
                icon={PhoneCall}
                title="No calls yet"
                description="Once your phone number is connected, every call will show up here with a full transcript."
                action={
                  <Button variant="secondary" onClick={() => navigate("/phone-numbers")}>
                    Connect a number
                  </Button>
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Caller</th>
                      <th className="px-5 py-2.5 font-medium">Status</th>
                      <th className="px-5 py-2.5 font-medium">Outcome</th>
                      <th className="px-5 py-2.5 font-medium">Duration</th>
                      <th className="px-5 py-2.5 font-medium">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.recentCalls.map((call) => (
                      <tr key={call.id} className="transition hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-5 py-3">
                          <Link
                            to={`/calls/${call.id}`}
                            className="font-medium text-slate-900 hover:text-brand-700"
                          >
                            {formatPhone(call.from)}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3">
                          <CallStatusBadge status={call.status} />
                        </td>
                        <td className="max-w-[220px] truncate px-5 py-3 text-slate-600">
                          {call.outcome ?? "In progress"}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {formatDuration(call.durationSeconds)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-500">
                          {relativeTime(call.startedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {summary.callsThisWeek === 0 ? (
            <div className="mt-6 flex items-start gap-4 rounded-xl border border-brand-200 bg-brand-50 px-5 py-5">
              <span className="rounded-lg bg-brand-100 p-2 text-brand-700">
                <Sparkles className="h-5 w-5" />
              </span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-brand-900">Your receptionist is ready</p>
                <p className="mt-1 text-sm text-brand-800">
                  Assign a Twilio number and point its voice webhook at this workspace to start
                  answering real calls.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => navigate("/phone-numbers")}>
                Set up a number
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
