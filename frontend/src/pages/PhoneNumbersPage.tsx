import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Phone, Plus, Trash2 } from "lucide-react";
import type { Agent, PhoneNumber } from "@rapida/shared";
import { can } from "@rapida/shared";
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
} from "../components/ui";
import { API_ROOT, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime, formatPhone } from "../lib/format";

export function PhoneNumbersPage() {
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "phone:manage") : false;

  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("Reception line");
  const [e164, setE164] = useState("");
  const [agentId, setAgentId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const numbersQuery = useQuery({
    queryKey: ["phone-numbers", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: PhoneNumber[] }>("/phone-numbers"),
  });

  const agentsQuery = useQuery({
    queryKey: ["agents", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: Agent[] }>("/agents"),
  });

  const createMutation = useMutation({
    mutationFn: (payload: { e164: string; label: string; agentId: string }) =>
      api.post<{ item: PhoneNumber }>("/phone-numbers", payload),
    onSuccess: (result) => {
      setAdding(false);
      setE164("");
      setLabel("Reception line");
      setFormError(null);
      setNotice(`${formatPhone(result.item.e164)} is now connected.`);
      void queryClient.invalidateQueries({ queryKey: ["phone-numbers"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (cause) => {
      setFormError(
        cause instanceof ApiError ? cause.message : "The number could not be connected.",
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (number: string) => api.delete(`/phone-numbers/${encodeURIComponent(number)}`),
    onSuccess: (_result, number) => {
      setNotice(`${formatPhone(number)} was released from this workspace.`);
      void queryClient.invalidateQueries({ queryKey: ["phone-numbers"] });
    },
    onError: (cause) => {
      setNotice(cause instanceof ApiError ? cause.message : "The number could not be released.");
    },
  });

  if (!tenant) return null;

  const items = numbersQuery.data?.items ?? [];
  const agents = agentsQuery.data?.items ?? [];
  const webhookOrigin = API_ROOT || (typeof window === "undefined" ? "" : window.location.origin);
  const webhookBase = `${webhookOrigin}/webhooks/twilio`;

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  }

  function openAdd() {
    setAgentId(agents[0]?.id ?? "");
    setFormError(null);
    setAdding(true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    createMutation.mutate({
      e164: e164.trim(),
      label: label.trim(),
      agentId,
    });
  }

  return (
    <div>
      <PageHeader
        title="Phone numbers"
        description="Numbers route incoming calls to your receptionist. Your Rapida admin provisions Twilio numbers and connects them here."
        actions={
          canManage ? (
            <Button onClick={openAdd} disabled={agents.length === 0}>
              <Plus className="h-4 w-4" />
              Connect number
            </Button>
          ) : undefined
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      <Card>
        {numbersQuery.isPending ? (
          <LoadingPanel label="Loading phone numbers" />
        ) : numbersQuery.isError ? (
          <div className="p-5">
            <ErrorPanel
              message={
                numbersQuery.error instanceof Error
                  ? numbersQuery.error.message
                  : "Phone numbers could not be loaded"
              }
              onRetry={() => void numbersQuery.refetch()}
            />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={Phone}
            title="No numbers connected"
            description="Ask your Rapida admin for a Twilio number, then connect it here so the receptionist can answer."
            action={
              canManage && agents.length > 0 ? (
                <Button variant="secondary" onClick={openAdd}>
                  Connect a number
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((item) => {
              const agent = agents.find((entry) => entry.id === item.agentId);
              return (
                <div
                  key={item.e164}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                      <Phone className="h-5 w-5" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {formatPhone(item.e164)}
                      </p>
                      <p className="text-xs text-slate-500">
                        {item.label} · {agent?.name ?? "Receptionist"} · Added{" "}
                        {formatDateTime(item.createdAt, tenant.timezone)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={tenant.status === "active" ? "green" : "amber"}>
                      {tenant.status === "active" ? "Live" : "Paused"}
                    </Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void copy(item.e164)}
                      aria-label={`Copy ${item.e164}`}
                    >
                      {copied === item.e164 ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copied === item.e164 ? "Copied" : "Copy"}
                    </Button>
                    {canManage ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        loading={deleteMutation.isPending && deleteMutation.variables === item.e164}
                        onClick={() => {
                          if (
                            window.confirm(`Release ${formatPhone(item.e164)} from this workspace?`)
                          ) {
                            deleteMutation.mutate(item.e164);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Release
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card className="mt-6">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Twilio webhook settings</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Your Rapida admin sets these on the Twilio number. The voice URL handles the call and
            the status URL records its outcome.
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {[
            { label: "Voice webhook", value: `${webhookBase}/voice` },
            { label: "Status callback", value: `${webhookBase}/status` },
          ].map((row) => (
            <div
              key={row.label}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">{row.label}</p>
                <p className="truncate font-mono text-xs text-slate-700">{row.value}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void copy(row.value)}>
                {copied === row.value ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied === row.value ? "Copied" : "Copy"}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Connect a phone number"
        description="Use the E.164 number from your Twilio console."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" form="phone-form" loading={createMutation.isPending}>
              Connect number
            </Button>
          </>
        }
      >
        <form id="phone-form" className="space-y-4" onSubmit={(event) => void submit(event)}>
          {formError ? <ErrorPanel message={formError} /> : null}
          <Field
            label="Phone number"
            htmlFor="phone-e164"
            hint="E.164 format, such as +14155550123."
          >
            <Input
              id="phone-e164"
              required
              placeholder="+14155550123"
              value={e164}
              onChange={(event) => setE164(event.target.value)}
            />
          </Field>
          <Field label="Label" htmlFor="phone-label">
            <Input
              id="phone-label"
              required
              minLength={2}
              maxLength={60}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
          <Field label="Receptionist" htmlFor="phone-agent">
            <Select
              id="phone-agent"
              required
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </Modal>
    </div>
  );
}
