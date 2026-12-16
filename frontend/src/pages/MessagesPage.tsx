import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Inbox, MessageSquare, Phone, RotateCcw, Search } from "lucide-react";
import {
  MESSAGE_ROUTES,
  MESSAGE_ROUTE_LABELS,
  can,
  type CallbackMessage,
  type MessageRoute,
  type MessageStatus,
} from "@rapida/shared";
import { MessageStatusBadge } from "../components/StatusBadge";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Input,
  LoadingPanel,
  PageHeader,
  Select,
  SuccessNote,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime, formatPhone, relativeTime } from "../lib/format";

type MessageFilter = "all" | MessageStatus;

export function MessagesPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "message:manage") : false;

  const [filter, setFilter] = useState<MessageFilter>("all");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState(false);

  const messagesQuery = useQuery({
    queryKey: ["messages", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: CallbackMessage[] }>("/messages?limit=100"),
  });

  const statusMutation = useMutation({
    mutationFn: (input: { id: string; status?: MessageStatus; department?: MessageRoute }) => {
      const { id, ...patch } = input;
      return api.patch(`/messages/${id}`, patch);
    },
    onSuccess: (_data, variables) => {
      setNoticeError(false);
      if (variables.department) {
        setNotice(`Message routed to ${MESSAGE_ROUTE_LABELS[variables.department]}.`);
      } else {
        setNotice(
          variables.status === "handled"
            ? "Message marked as handled."
            : "Message moved back to the new queue.",
        );
      }
      void queryClient.invalidateQueries({ queryKey: ["messages"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (error) => {
      setNoticeError(true);
      setNotice(error instanceof ApiError ? error.message : "The message could not be updated.");
    },
  });

  const messages = messagesQuery.data?.items ?? [];
  const newCount = messages.filter((message) => message.status === "new").length;
  const handledCount = messages.filter((message) => message.status === "handled").length;

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return messages
      .filter((message) => filter === "all" || message.status === filter)
      .filter((message) => {
        if (!term) return true;
        return (
          message.name.toLowerCase().includes(term) ||
          message.phone.toLowerCase().includes(term) ||
          message.message.toLowerCase().includes(term) ||
          (message.reference ?? "").toLowerCase().includes(term) ||
          MESSAGE_ROUTE_LABELS[message.department].toLowerCase().includes(term)
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [messages, filter, search]);

  if (!tenant) return null;

  const tabs: Array<{ value: MessageFilter; label: string; count: number }> = [
    { value: "all", label: "All", count: messages.length },
    { value: "new", label: "New", count: newCount },
    { value: "handled", label: "Handled", count: handledCount },
  ];

  return (
    <div>
      <PageHeader
        title="Messages"
        description="Callers who asked your team to follow up. Every message includes a link to the call transcript."
      />

      {notice ? (
        <div className="mb-5">
          {noticeError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {notice}
            </div>
          ) : (
            <SuccessNote message={notice} />
          )}
        </div>
      ) : null}

      {messagesQuery.isError ? (
        <div className="mb-6">
          <ErrorPanel
            message={
              messagesQuery.error instanceof Error
                ? messagesQuery.error.message
                : "Messages could not be loaded"
            }
            onRetry={() => void messagesQuery.refetch()}
          />
        </div>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex rounded-lg bg-slate-100 p-1">
            {tabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setFilter(tab.value)}
                className={
                  filter === tab.value
                    ? "rounded-md bg-white px-3 py-1.5 text-xs font-medium text-slate-900 shadow-sm"
                    : "rounded-md px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-700"
                }
              >
                {tab.label}
                <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search messages"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <span className="ml-auto text-xs text-slate-500">{newCount} waiting for a response</span>
        </div>

        {messagesQuery.isPending ? (
          <LoadingPanel label="Loading messages" />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={messages.length === 0 ? "No callback messages yet" : "No messages in this view"}
            description={
              messages.length === 0
                ? "When a caller asks for a follow-up, the receptionist saves their name, number, and reason here."
                : "Try another filter or search term."
            }
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {visible.map((message) => (
              <li key={message.id} className="px-5 py-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={
                        message.status === "new"
                          ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700"
                          : "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500"
                      }
                    >
                      <MessageSquare className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900">{message.name}</p>
                        <MessageStatusBadge status={message.status} />
                        <Badge
                          tone={
                            message.department === "admin"
                              ? "amber"
                              : message.department === "handover"
                                ? "blue"
                                : message.department === "supplier"
                                  ? "brand"
                                  : "slate"
                          }
                        >
                          {MESSAGE_ROUTE_LABELS[message.department]}
                        </Badge>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <a
                          href={`tel:${message.phone}`}
                          className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-brand-700"
                        >
                          <Phone className="h-3 w-3" />
                          {formatPhone(message.phone)}
                        </a>
                        <span>{formatDateTime(message.createdAt, tenant.timezone)}</span>
                        <span>{relativeTime(message.createdAt)}</span>
                        {message.reference ? (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                            Ref {message.reference}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {message.callId ? (
                      <Link
                        to={`/calls/${message.callId}`}
                        className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        View call
                      </Link>
                    ) : null}
                    {canManage ? (
                      message.status === "new" ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={
                            statusMutation.isPending && statusMutation.variables?.id === message.id
                          }
                          onClick={() =>
                            statusMutation.mutate({ id: message.id, status: "handled" })
                          }
                        >
                          <Check className="h-3.5 w-3.5" />
                          Mark handled
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={
                            statusMutation.isPending && statusMutation.variables?.id === message.id
                          }
                          onClick={() => statusMutation.mutate({ id: message.id, status: "new" })}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reopen
                        </Button>
                      )
                    ) : null}
                  </div>
                </div>
                <p className="mt-3 rounded-lg border border-slate-100 bg-slate-50/70 px-4 py-3 text-sm leading-relaxed text-slate-700">
                  {message.message}
                </p>
                {canManage ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">Route to</span>
                    <Select
                      aria-label={`Route message from ${message.name}`}
                      className="h-9 w-auto min-w-[160px] text-xs"
                      value={message.department}
                      disabled={
                        statusMutation.isPending && statusMutation.variables?.id === message.id
                      }
                      onChange={(event) =>
                        statusMutation.mutate({
                          id: message.id,
                          department: event.target.value as MessageRoute,
                        })
                      }
                    >
                      {MESSAGE_ROUTES.map((route) => (
                        <option key={route} value={route}>
                          {MESSAGE_ROUTE_LABELS[route]}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
