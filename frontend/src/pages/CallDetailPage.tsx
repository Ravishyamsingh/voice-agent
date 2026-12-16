import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bot,
  CalendarCheck,
  Clock3,
  MessageSquare,
  PhoneIncoming,
  UserRound,
  Wrench,
} from "lucide-react";
import type { Call } from "@rapida/shared";
import { CallStatusBadge } from "../components/StatusBadge";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  LoadingPanel,
  PageHeader,
  joinClasses,
} from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDateTime, formatDuration, formatPhone, formatTime } from "../lib/format";

export function CallDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { api, me } = useAuth();
  const navigate = useNavigate();
  const tenant = me?.tenant;

  const callQuery = useQuery({
    queryKey: ["call", tenant?.id, id],
    enabled: Boolean(tenant && id),
    queryFn: () => api.get<{ call: Call }>(`/calls/${id}`),
    refetchInterval: (query) => {
      const data = query.state.data as { call: Call } | undefined;
      return data?.call.status === "in_progress" ? 5000 : false;
    },
  });

  if (!tenant) return null;

  const call = callQuery.data?.call;

  if (callQuery.isPending) {
    return (
      <div>
        <PageHeader title="Call details" />
        <Card>
          <LoadingPanel label="Loading the conversation" />
        </Card>
      </div>
    );
  }

  if (callQuery.isError || !call) {
    return (
      <div>
        <PageHeader
          title="Call details"
          actions={
            <Button variant="secondary" onClick={() => navigate("/calls")}>
              <ArrowLeft className="h-4 w-4" />
              Back to calls
            </Button>
          }
        />
        <Card>
          <EmptyState
            icon={PhoneIncoming}
            title="This call could not be found"
            description="It may have been removed, or it belongs to another workspace."
            action={
              <Button variant="secondary" onClick={() => navigate("/calls")}>
                View all calls
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4">
        <Link
          to="/calls"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800"
        >
          <ArrowLeft className="h-4 w-4" />
          All calls
        </Link>
      </div>

      <PageHeader
        title={`Call from ${formatPhone(call.from)}`}
        description={`${formatDateTime(call.startedAt, tenant.timezone)} · ${formatDuration(call.durationSeconds)} · ${call.transcript.length} transcript entries`}
        actions={<CallStatusBadge status={call.status} />}
      />

      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader
            title="Conversation transcript"
            description="Caller speech, agent responses, and actions taken during the call"
          />
          <div className="scrollbar-thin max-h-[640px] space-y-4 overflow-y-auto px-5 py-5">
            {call.transcript.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No transcript was captured for this call.
              </p>
            ) : (
              call.transcript.map((entry, index) => {
                if (entry.role === "tool") {
                  return (
                    <div key={`${entry.at}-${index}`} className="flex justify-center">
                      <div className="flex max-w-xl items-start gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs text-slate-500">
                        <Wrench className="mt-0.5 h-3 w-3 shrink-0" />
                        <span className="line-clamp-2">{entry.text}</span>
                        <span className="shrink-0 text-slate-400">
                          {formatTime(entry.at, tenant.timezone)}
                        </span>
                      </div>
                    </div>
                  );
                }

                const fromCaller = entry.role === "caller";
                return (
                  <div
                    key={`${entry.at}-${index}`}
                    className={joinClasses(
                      "flex items-end gap-2",
                      fromCaller ? "justify-end" : "justify-start",
                    )}
                  >
                    {!fromCaller ? (
                      <span className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700">
                        <Bot className="h-3.5 w-3.5" />
                      </span>
                    ) : null}
                    <div
                      className={joinClasses(
                        "max-w-[80%] rounded-2xl px-4 py-2.5 text-sm",
                        fromCaller
                          ? "rounded-br-md bg-brand-700 text-white"
                          : "rounded-bl-md bg-slate-100 text-slate-800",
                      )}
                    >
                      <p className="whitespace-pre-wrap leading-relaxed">{entry.text}</p>
                      <p
                        className={joinClasses(
                          "mt-1 text-[10px]",
                          fromCaller ? "text-brand-200" : "text-slate-400",
                        )}
                      >
                        {fromCaller ? "Caller" : "Receptionist"} ·{" "}
                        {formatTime(entry.at, tenant.timezone)}
                      </p>
                    </div>
                    {fromCaller ? (
                      <span className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600">
                        <UserRound className="h-3.5 w-3.5" />
                      </span>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Call summary" />
            <div className="space-y-4 px-5 py-5 text-sm">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Outcome
                </p>
                <p className="mt-1 text-sm font-medium text-slate-900">
                  {call.outcome ?? "No outcome recorded"}
                </p>
              </div>
              <dl className="space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Caller</dt>
                  <dd className="font-medium text-slate-900">{formatPhone(call.from)}</dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Dialed</dt>
                  <dd className="font-medium text-slate-900">{formatPhone(call.to)}</dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Started</dt>
                  <dd className="text-right font-medium text-slate-900">
                    {formatDateTime(call.startedAt, tenant.timezone)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Ended</dt>
                  <dd className="text-right font-medium text-slate-900">
                    {call.endedAt ? formatDateTime(call.endedAt, tenant.timezone) : "Still live"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="flex items-center gap-1.5 text-slate-500">
                    <Clock3 className="h-3.5 w-3.5" />
                    Duration
                  </dt>
                  <dd className="font-medium text-slate-900">
                    {formatDuration(call.durationSeconds)}
                  </dd>
                </div>
              </dl>
            </div>
          </Card>

          {call.bookingId ? (
            <Card className="p-5">
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-emerald-50 p-2 text-emerald-700">
                  <CalendarCheck className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">Booking created</p>
                  <p className="mt-1 text-sm text-slate-500">
                    This call created a booking on your calendar.
                  </p>
                  <Link
                    to="/bookings"
                    className="mt-2 inline-flex text-sm font-medium text-brand-700 hover:text-brand-800"
                  >
                    Open bookings
                  </Link>
                </div>
              </div>
            </Card>
          ) : null}

          {call.messageId ? (
            <Card className="p-5">
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-amber-50 p-2 text-amber-700">
                  <MessageSquare className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">Callback message saved</p>
                  <p className="mt-1 text-sm text-slate-500">
                    The caller asked the team to follow up.
                  </p>
                  <Link
                    to="/messages"
                    className="mt-2 inline-flex text-sm font-medium text-brand-700 hover:text-brand-800"
                  >
                    Open messages
                  </Link>
                </div>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
