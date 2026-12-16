import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, PhoneCall, RefreshCw, Search } from "lucide-react";
import type { Call, CallStatus } from "@rapida/shared";
import { CallStatusBadge } from "../components/StatusBadge";
import {
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Input,
  LoadingPanel,
  PageHeader,
  Select,
} from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDateTime, formatDuration, formatPhone } from "../lib/format";

const STATUS_FILTERS: Array<{ value: "all" | CallStatus; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "no_answer", label: "No answer" },
  { value: "busy", label: "Busy" },
  { value: "failed", label: "Failed" },
];

export function CallsPage() {
  const { api, me } = useAuth();
  const tenant = me?.tenant;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | CallStatus>("all");

  const callsQuery = useQuery({
    queryKey: ["calls", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: Call[] }>("/calls?limit=100"),
  });

  const calls = callsQuery.data?.items ?? [];
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return calls.filter((call) => {
      if (status !== "all" && call.status !== status) return false;
      if (!term) return true;
      return (
        call.from.toLowerCase().includes(term) ||
        call.to.toLowerCase().includes(term) ||
        (call.outcome ?? "").toLowerCase().includes(term)
      );
    });
  }, [calls, search, status]);

  const activeCount = calls.filter((call) => call.status === "in_progress").length;

  if (!tenant) return null;

  return (
    <div>
      <PageHeader
        title="Calls"
        description="Every conversation your receptionist has handled, with a complete transcript."
        actions={
          <Button
            variant="secondary"
            onClick={() => void callsQuery.refetch()}
            loading={callsQuery.isFetching}
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        }
      />

      {callsQuery.isError ? (
        <div className="mb-6">
          <ErrorPanel
            message={
              callsQuery.error instanceof Error
                ? callsQuery.error.message
                : "Calls could not be loaded"
            }
            onRetry={() => void callsQuery.refetch()}
          />
        </div>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search by number or outcome"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="w-44">
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(event) => setStatus(event.target.value as "all" | CallStatus)}
            >
              {STATUS_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-slate-500">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {activeCount} live
            <span className="text-slate-300">·</span>
            {calls.length} total
          </div>
        </div>

        {callsQuery.isPending ? (
          <LoadingPanel label="Loading calls" />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={PhoneCall}
            title={calls.length === 0 ? "No calls yet" : "No calls match those filters"}
            description={
              calls.length === 0
                ? "When a caller reaches your number, the conversation will appear here with a full transcript."
                : "Try a different search term or status filter."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Caller</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Outcome</th>
                  <th className="px-5 py-3 font-medium">Duration</th>
                  <th className="px-5 py-3 font-medium">Started</th>
                  <th className="w-12 px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((call) => (
                  <tr key={call.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-900">{formatPhone(call.from)}</p>
                      <p className="text-xs text-slate-500">to {formatPhone(call.to)}</p>
                    </td>
                    <td className="px-5 py-4">
                      <CallStatusBadge status={call.status} />
                    </td>
                    <td className="max-w-[260px] px-5 py-4">
                      <p className="truncate text-slate-700">{call.outcome ?? "In progress"}</p>
                      <p className="text-xs text-slate-400">
                        {call.transcript.length} transcript entries
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-slate-600">
                      {formatDuration(call.durationSeconds)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-slate-500">
                      {formatDateTime(call.startedAt, tenant.timezone)}
                    </td>
                    <td className="px-5 py-4">
                      <Link
                        to={`/calls/${call.id}`}
                        className="inline-flex rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        aria-label={`Open call from ${formatPhone(call.from)}`}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
