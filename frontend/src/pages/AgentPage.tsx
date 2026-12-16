import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Clock, Lock, PhoneForwarded, Sparkles, Volume2 } from "lucide-react";
import {
  LANGUAGE_OPTIONS,
  VOICE_OPTIONS,
  WEEKDAYS,
  can,
  type Agent,
  type BusinessHours,
  type Weekday,
} from "@rapida/shared";
import {
  Button,
  Card,
  CardHeader,
  ErrorPanel,
  Field,
  Input,
  LoadingPanel,
  PageHeader,
  Select,
  SuccessNote,
  Textarea,
  Toggle,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

interface AgentFormState {
  name: string;
  greeting: string;
  persona: string;
  voice: string;
  language: string;
  transferNumber: string;
  afterHoursMessage: string;
  enabled: boolean;
  businessHours: BusinessHours;
}

function formStateFromAgent(agent: Agent): AgentFormState {
  return {
    name: agent.name,
    greeting: agent.greeting,
    persona: agent.persona,
    voice: agent.voice,
    language: agent.language,
    transferNumber: agent.transferNumber ?? "",
    afterHoursMessage: agent.afterHoursMessage,
    enabled: agent.enabled,
    businessHours: structuredClone(agent.businessHours),
  };
}

function AgentForm({ agent, canManage }: { agent: Agent; canManage: boolean }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AgentFormState>(() => formStateFromAgent(agent));
  const [notice, setNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.patch<{ agent: Agent }>(`/agents/${agent.id}`, payload),
    onSuccess: () => {
      setSaveError(null);
      setFieldErrors({});
      setNotice("Receptionist settings saved. New calls will use them immediately.");
      void queryClient.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (error) => {
      setNotice(null);
      if (error instanceof ApiError) {
        setSaveError(error.message);
        const details = error.details as { fields?: Record<string, string[] | string> } | undefined;
        if (details?.fields) {
          const mapped: Record<string, string> = {};
          for (const [key, value] of Object.entries(details.fields)) {
            mapped[key] = Array.isArray(value) ? (value[0] ?? "") : value;
          }
          setFieldErrors(mapped);
        }
      } else {
        setSaveError("The settings could not be saved.");
      }
    },
  });

  function updateDay(day: Weekday, patch: Partial<BusinessHours[Weekday]>) {
    setForm((current) => ({
      ...current,
      businessHours: {
        ...current.businessHours,
        [day]: { ...current.businessHours[day], ...patch },
      },
    }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setSaveError(null);
    setFieldErrors({});
    saveMutation.mutate({
      name: form.name,
      greeting: form.greeting,
      persona: form.persona,
      voice: form.voice,
      language: form.language,
      transferNumber: form.transferNumber.trim() || null,
      afterHoursMessage: form.afterHoursMessage,
      enabled: form.enabled,
      businessHours: form.businessHours,
    });
  }

  return (
    <form id="agent-form" className="space-y-6" onSubmit={(event) => void submit(event)}>
      {notice ? <SuccessNote message={notice} /> : null}
      {saveError ? <ErrorPanel message={saveError} /> : null}
      {!canManage ? (
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-100/70 px-5 py-4 text-sm text-slate-600">
          <Lock className="h-4 w-4 shrink-0" />
          Staff accounts can review the receptionist setup but only workspace admins can change it.
        </div>
      ) : null}

      <Card>
        <CardHeader
          title="Receptionist status"
          description="Turn the agent on or off for every call to your numbers."
          action={
            <span
              className={
                form.enabled
                  ? "inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200"
                  : "inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200"
              }
            >
              <span
                className={
                  form.enabled
                    ? "h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500"
                    : "h-1.5 w-1.5 rounded-full bg-slate-400"
                }
              />
              {form.enabled ? "Answering calls" : "Paused"}
            </span>
          }
        />
        <div className="space-y-5 px-5 py-5">
          <Toggle
            checked={form.enabled}
            onChange={(enabled) => setForm({ ...form, enabled })}
            label="Answer incoming calls"
            description="When paused, callers hear a short unavailable message instead of the agent."
            disabled={!canManage}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Receptionist name" htmlFor="agent-name" error={fieldErrors.name}>
              <Input
                id="agent-name"
                required
                minLength={2}
                maxLength={60}
                disabled={!canManage}
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-2.5">
              <p className="text-xs font-medium text-slate-500">Agent ID</p>
              <p className="truncate font-mono text-xs text-slate-700">{agent.id}</p>
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Voice and language"
          description="How the receptionist sounds on the phone."
          action={
            <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
              <Volume2 className="h-4 w-4" />
            </span>
          }
        />
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          <Field label="Voice" htmlFor="agent-voice" error={fieldErrors.voice}>
            <Select
              id="agent-voice"
              disabled={!canManage}
              value={form.voice}
              onChange={(event) => setForm({ ...form, voice: event.target.value })}
            >
              {VOICE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Language" htmlFor="agent-language" error={fieldErrors.language}>
            <Select
              id="agent-language"
              disabled={!canManage}
              value={form.language}
              onChange={(event) => setForm({ ...form, language: event.target.value })}
            >
              {LANGUAGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Script and personality"
          description="The agent follows this guidance while staying within its booking tools."
          action={
            <span className="rounded-lg bg-brand-50 p-2 text-brand-700">
              <Sparkles className="h-4 w-4" />
            </span>
          }
        />
        <div className="space-y-5 px-5 py-5">
          <Field
            label="Opening greeting"
            htmlFor="agent-greeting"
            hint="Spoken at the start of every call during business hours."
            error={fieldErrors.greeting}
          >
            <Textarea
              id="agent-greeting"
              rows={3}
              required
              minLength={10}
              maxLength={400}
              disabled={!canManage}
              value={form.greeting}
              onChange={(event) => setForm({ ...form, greeting: event.target.value })}
            />
          </Field>
          <Field
            label="After-hours message"
            htmlFor="agent-after-hours"
            hint="Spoken when the call arrives outside your business hours. The agent can still book."
            error={fieldErrors.afterHoursMessage}
          >
            <Textarea
              id="agent-after-hours"
              rows={3}
              required
              minLength={10}
              maxLength={400}
              disabled={!canManage}
              value={form.afterHoursMessage}
              onChange={(event) => setForm({ ...form, afterHoursMessage: event.target.value })}
            />
          </Field>
          <Field
            label="Personality and rules"
            htmlFor="agent-persona"
            hint="Include safety rules, tone, and what the agent should never say."
            error={fieldErrors.persona}
          >
            <Textarea
              id="agent-persona"
              rows={7}
              required
              minLength={10}
              maxLength={1600}
              disabled={!canManage}
              value={form.persona}
              onChange={(event) => setForm({ ...form, persona: event.target.value })}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Human transfer"
          description="Optional. The agent can hand the caller to your team when needed."
          action={
            <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
              <PhoneForwarded className="h-4 w-4" />
            </span>
          }
        />
        <div className="px-5 py-5">
          <Field
            label="Transfer number"
            htmlFor="agent-transfer"
            hint="Leave blank to keep every call with the agent. Use E.164 format, such as +14155550123."
            error={fieldErrors.transferNumber}
          >
            <Input
              id="agent-transfer"
              placeholder="+14155550123"
              disabled={!canManage}
              value={form.transferNumber}
              onChange={(event) => setForm({ ...form, transferNumber: event.target.value })}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Business hours"
          description={`Times are in the workspace timezone. The agent uses these to choose the greeting and booking rules.`}
          action={
            <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
              <Clock className="h-4 w-4" />
            </span>
          }
        />
        <div className="divide-y divide-slate-100">
          {WEEKDAYS.map((day) => {
            const schedule = form.businessHours[day];
            return (
              <div key={day} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:flex-nowrap">
                <label className="flex w-40 items-center gap-2.5 text-sm font-medium capitalize text-slate-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                    checked={!schedule.closed}
                    disabled={!canManage}
                    onChange={(event) => updateDay(day, { closed: !event.target.checked })}
                  />
                  {day}
                </label>
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <Input
                    type="time"
                    aria-label={`${day} opening time`}
                    className="w-32"
                    disabled={!canManage || schedule.closed}
                    value={schedule.open}
                    onChange={(event) => updateDay(day, { open: event.target.value })}
                  />
                  <span className="text-xs text-slate-400">to</span>
                  <Input
                    type="time"
                    aria-label={`${day} closing time`}
                    className="w-32"
                    disabled={!canManage || schedule.closed}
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
        {fieldErrors.businessHours ? (
          <p className="border-t border-rose-100 bg-rose-50 px-5 py-2 text-xs font-medium text-rose-600">
            {fieldErrors.businessHours}
          </p>
        ) : null}
        {canManage ? (
          <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50/60 px-5 py-3">
            <Button type="submit" loading={saveMutation.isPending}>
              Save receptionist
            </Button>
          </div>
        ) : null}
      </Card>
    </form>
  );
}

export function AgentPage() {
  const { api, me } = useAuth();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "agent:manage") : false;

  const agentsQuery = useQuery({
    queryKey: ["agents", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: Agent[] }>("/agents"),
  });

  if (!tenant) return null;

  const agent = agentsQuery.data?.items[0];

  return (
    <div>
      <PageHeader
        title="Receptionist"
        description="Tune how your AI receptionist sounds, greets callers, and handles the day."
      />

      {agentsQuery.isError ? (
        <ErrorPanel
          message={
            agentsQuery.error instanceof Error
              ? agentsQuery.error.message
              : "The receptionist could not be loaded"
          }
          onRetry={() => void agentsQuery.refetch()}
        />
      ) : null}

      {agentsQuery.isPending ? (
        <Card>
          <LoadingPanel label="Loading the receptionist" />
        </Card>
      ) : agent ? (
        <AgentForm key={agent.id} agent={agent} canManage={canManage} />
      ) : (
        <Card className="flex flex-col items-center px-6 py-14 text-center">
          <span className="rounded-full bg-slate-100 p-3 text-slate-500">
            <Bot className="h-6 w-6" />
          </span>
          <h2 className="mt-4 text-sm font-semibold text-slate-900">
            No receptionist is configured
          </h2>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            Create the default receptionist from the workspace setup flow, then return here to
            customize it.
          </p>
        </Card>
      )}
    </div>
  );
}
