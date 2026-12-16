import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  BookOpenText,
  Check,
  Clock3,
  FileText,
  Loader2,
  Sparkles,
  UtensilsCrossed,
  Wand2,
} from "lucide-react";
import {
  COMMON_TIMEZONES,
  KNOWLEDGE_MAX_CHARACTERS,
  SERVICE_MODE_LABELS,
  can,
  describeBusinessHours,
  formatMoney,
  type Agent,
  type KnowledgeAnalysis,
  type KnowledgeMenuDraft,
  type ServiceMode,
  type Tenant,
  type Vertical,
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
  Toggle,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

const serviceModes: ServiceMode[] = ["appointments", "reservations", "orders", "hybrid"];

interface ApplyForm {
  businessName: string;
  vertical: Vertical;
  timezone: string;
  serviceMode: ServiceMode;
  phone: string;
  website: string;
  address: string;
  description: string;
  greeting: string;
  afterHoursMessage: string;
  persona: string;
}

function formFromAnalysis(analysis: KnowledgeAnalysis, tenant: Tenant): ApplyForm {
  return {
    businessName: analysis.profile.businessName ?? tenant.name,
    vertical: analysis.profile.vertical ?? tenant.vertical,
    timezone: analysis.profile.timezone ?? tenant.timezone,
    serviceMode: analysis.profile.serviceMode ?? tenant.serviceMode,
    phone: analysis.profile.phone ?? "",
    website: analysis.profile.website ?? "",
    address: analysis.profile.address ?? "",
    description: analysis.profile.description ?? tenant.description,
    greeting: analysis.profile.greeting ?? "",
    afterHoursMessage: analysis.profile.afterHoursMessage ?? "",
    persona: analysis.profile.persona ?? "",
  };
}

export function KnowledgePage() {
  const { api, me, refreshMe } = useAuth();
  const tenant = me?.tenant;
  const canManage = me?.profile ? can(me.profile.role, "tenant:manage") : false;

  const [analysis, setAnalysis] = useState<KnowledgeAnalysis | null>(null);
  const [form, setForm] = useState<ApplyForm | null>(null);
  const [menuItems, setMenuItems] = useState<KnowledgeMenuDraft[]>([]);
  const [replaceMenu, setReplaceMenu] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);

  const applyMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.post<{ tenant: Tenant; agent: Agent }>("/knowledge/apply", payload),
    onSuccess: async (result) => {
      setApplyError(null);
      setNotice(
        `Applied to ${result.tenant.name}. The receptionist will use the new answers on the next call.`,
      );
      setAnalysis(null);
      setForm(null);
      setMenuItems([]);
      setReplaceMenu(false);
      await refreshMe();
    },
    onError: (cause) => {
      setNotice(null);
      setApplyError(
        cause instanceof ApiError ? cause.message : "The knowledge base could not be applied.",
      );
    },
  });

  if (!tenant) return null;

  const activeTenant = tenant;
  const missing = analysis?.profile.missingFields ?? [];
  const timezoneOptions = form
    ? (COMMON_TIMEZONES as readonly string[]).includes(form.timezone)
      ? COMMON_TIMEZONES
      : [form.timezone, ...COMMON_TIMEZONES]
    : COMMON_TIMEZONES;

  async function analyzeFile(event: { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    setAnalyzing(true);
    setAnalyzeError(null);
    setNotice(null);
    try {
      const result = await api.upload<KnowledgeAnalysis>("/knowledge/analyze", file);
      setAnalysis(result);
      setForm(formFromAnalysis(result, activeTenant));
      setMenuItems(result.profile.menuItems);
      setReplaceMenu(false);
    } catch (cause) {
      setAnalyzeError(
        cause instanceof ApiError
          ? cause.message
          : "That document could not be read. Upload a .txt, .md, .csv, or .docx file.",
      );
    } finally {
      setAnalyzing(false);
      input.value = "";
    }
  }

  function submit() {
    if (!analysis || !form) return;
    setApplyError(null);
    setNotice(null);
    applyMutation.mutate({
      businessName: form.businessName,
      vertical: form.vertical,
      timezone: form.timezone,
      serviceMode: form.serviceMode,
      phone: form.phone.trim() ? form.phone.trim() : null,
      website: form.website.trim() || null,
      address: form.address.trim() || null,
      description: form.description,
      ...(form.greeting.trim() ? { greeting: form.greeting } : {}),
      ...(form.afterHoursMessage.trim() ? { afterHoursMessage: form.afterHoursMessage } : {}),
      ...(form.persona.trim() ? { persona: form.persona } : {}),
      ...(analysis.profile.businessHours ? { businessHours: analysis.profile.businessHours } : {}),
      ...(menuItems.length > 0 ? { menuItems, replaceMenu } : {}),
      knowledgeBase: analysis.text,
      documentName: analysis.documentName,
    });
  }

  function updateQuantity(index: number, value: string) {
    setMenuItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              availableQuantity: value.trim() ? Number.parseInt(value, 10) || 0 : null,
            }
          : item,
      ),
    );
  }

  return (
    <div>
      <PageHeader
        title="Knowledge setup"
        description="Upload the receptionist's knowledge base and let Gemini pre-fill the workspace. Missing required fields stay editable before anything is saved."
        actions={
          <Badge tone={tenant.knowledgeDocumentName ? "green" : "amber"}>
            {tenant.knowledgeDocumentName ? "Knowledge base active" : "No document yet"}
          </Badge>
        }
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      <Card>
        <CardHeader
          title="Upload a document"
          description="A receptionist script, FAQ, menu, or operations guide in .txt, .md, .csv, or .docx format. Maximum 12,000 characters."
          action={
            <span className="rounded-lg bg-brand-50 p-2 text-brand-700">
              <Sparkles className="h-4 w-4" />
            </span>
          }
        />
        <div className="space-y-4 px-5 py-5">
          {tenant.knowledgeDocumentName ? (
            <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
              <BookOpenText className="mt-0.5 h-4 w-4 text-slate-500" />
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Current: {tenant.knowledgeDocumentName}
                </p>
                <p className="text-xs text-slate-500">
                  {(tenant.knowledgeBaseText?.length ?? 0).toLocaleString()} characters in use on
                  calls.
                </p>
              </div>
            </div>
          ) : null}

          <label
            htmlFor="knowledge-upload"
            className="focus-ring flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-8 text-center transition hover:border-brand-400 hover:bg-brand-50/40"
          >
            {analyzing ? (
              <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
            ) : (
              <FileText className="h-6 w-6 text-slate-400" />
            )}
            <span className="text-sm font-medium text-slate-700">
              {analyzing ? "Reading and analyzing..." : "Choose a new document"}
            </span>
            <span className="text-xs text-slate-500">
              Nothing changes until you review the result and press Apply.
            </span>
            <input
              id="knowledge-upload"
              type="file"
              accept=".txt,.md,.markdown,.csv,.docx"
              className="sr-only"
              disabled={analyzing || !canManage}
              onChange={(event) => void analyzeFile(event)}
            />
          </label>

          {analyzeError ? <ErrorPanel message={analyzeError} /> : null}
          {!canManage ? (
            <p className="text-xs text-slate-500">
              Staff accounts can review this page, but only workspace admins can upload or apply a
              knowledge base.
            </p>
          ) : null}
        </div>
      </Card>

      {analysis && form ? (
        <div className="mt-6 space-y-6">
          <Card>
            <CardHeader
              title="Review what we found"
              description={`${analysis.documentName} · ${analysis.characterCount.toLocaleString()} characters · ${
                analysis.source === "gemini" ? "Gemini extraction" : "document scan"
              }`}
              action={<Badge tone="brand">Draft, not saved</Badge>}
            />
            <div className="space-y-5 px-5 py-5">
              {missing.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  These fields were not found in the document. Fill them in before applying:{" "}
                  <span className="font-medium">
                    {missing
                      .map((field) =>
                        field === "menuItems"
                          ? "menu items"
                          : field.replace(/([A-Z])/g, " $1").toLowerCase(),
                      )
                      .join(", ")}
                  </span>
                  .
                </div>
              ) : null}

              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Business name" htmlFor="kb-name">
                  <Input
                    id="kb-name"
                    value={form.businessName}
                    onChange={(event) => setForm({ ...form, businessName: event.target.value })}
                  />
                </Field>
                <Field label="Business type" htmlFor="kb-vertical">
                  <Select
                    id="kb-vertical"
                    value={form.vertical}
                    onChange={(event) =>
                      setForm({ ...form, vertical: event.target.value as Vertical })
                    }
                  >
                    <option value="clinic">Clinic</option>
                    <option value="restaurant">Restaurant or food business</option>
                  </Select>
                </Field>
                <Field label="Timezone" htmlFor="kb-timezone">
                  <Select
                    id="kb-timezone"
                    value={form.timezone}
                    onChange={(event) => setForm({ ...form, timezone: event.target.value })}
                  >
                    {timezoneOptions.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone.replaceAll("_", " ")}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="How calls are handled" htmlFor="kb-mode">
                  <Select
                    id="kb-mode"
                    value={form.serviceMode}
                    onChange={(event) =>
                      setForm({
                        ...form,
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
                <Field label="Contact number" htmlFor="kb-phone">
                  <Input
                    id="kb-phone"
                    placeholder="+919980916929"
                    value={form.phone}
                    onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  />
                </Field>
                <Field label="Website" htmlFor="kb-website">
                  <Input
                    id="kb-website"
                    value={form.website}
                    onChange={(event) => setForm({ ...form, website: event.target.value })}
                  />
                </Field>
                <Field label="Address" htmlFor="kb-address" className="sm:col-span-2">
                  <Input
                    id="kb-address"
                    value={form.address}
                    onChange={(event) => setForm({ ...form, address: event.target.value })}
                  />
                </Field>
                <Field label="Description" htmlFor="kb-description" className="sm:col-span-2">
                  <Textarea
                    id="kb-description"
                    rows={3}
                    maxLength={1000}
                    value={form.description}
                    onChange={(event) => setForm({ ...form, description: event.target.value })}
                  />
                </Field>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Receptionist script"
              description="Extracted from the document. Edit anything that should change on calls."
              action={
                <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
                  <Wand2 className="h-4 w-4" />
                </span>
              }
            />
            <div className="space-y-5 px-5 py-5">
              <Field label="Opening greeting" htmlFor="kb-greeting">
                <Textarea
                  id="kb-greeting"
                  rows={2}
                  maxLength={400}
                  value={form.greeting}
                  onChange={(event) => setForm({ ...form, greeting: event.target.value })}
                />
              </Field>
              <Field label="After-hours message" htmlFor="kb-after-hours">
                <Textarea
                  id="kb-after-hours"
                  rows={2}
                  maxLength={400}
                  value={form.afterHoursMessage}
                  onChange={(event) => setForm({ ...form, afterHoursMessage: event.target.value })}
                />
              </Field>
              <Field
                label="Personality and rules"
                htmlFor="kb-persona"
                hint="Tone, escalation rules, privacy limits, and what the agent must never do."
              >
                <Textarea
                  id="kb-persona"
                  rows={6}
                  maxLength={1600}
                  value={form.persona}
                  onChange={(event) => setForm({ ...form, persona: event.target.value })}
                />
              </Field>
              {analysis.profile.businessHours ? (
                <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Hours detected: {describeBusinessHours(analysis.profile.businessHours)}. You can
                    fine-tune hours later on the Receptionist page.
                  </span>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No opening hours were detected. Set them on the Receptionist page after applying.
                </p>
              )}
            </div>
          </Card>

          {menuItems.length > 0 ? (
            <Card>
              <CardHeader
                title="Menu and stock"
                description="Dishes found in the document. Set the quantity available today; leave blank to keep existing stock."
                action={
                  <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
                    <UtensilsCrossed className="h-4 w-4" />
                  </span>
                }
              />
              <div className="divide-y divide-slate-100">
                {menuItems.map((item, index) => (
                  <div
                    key={`${item.name}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        {item.category} ·{" "}
                        {formatMoney(item.priceCents, tenant.currency) ?? "Price on request"}
                        {item.unit ? ` · per ${item.unit}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={`Available quantity for ${item.name}`}
                        type="number"
                        min={0}
                        max={100000}
                        className="w-28"
                        placeholder="Keep stock"
                        value={item.availableQuantity === null ? "" : item.availableQuantity}
                        onChange={(event) => updateQuantity(index, event.target.value)}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setMenuItems((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-100 px-5 py-4">
                <Toggle
                  checked={replaceMenu}
                  onChange={setReplaceMenu}
                  label="Replace the existing menu"
                  description="When on, dishes missing from the new document are hidden. When off, existing dishes stay and matching names are updated."
                />
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Knowledge text"
              description="Stored word for word and shared with the receptionist on calls. Review or trim anything private before saving."
            />
            <div className="px-5 py-5">
              <Textarea
                aria-label="Knowledge base text"
                rows={8}
                maxLength={KNOWLEDGE_MAX_CHARACTERS}
                value={analysis.text}
                onChange={(event) => setAnalysis({ ...analysis, text: event.target.value })}
              />
              <p className="mt-2 text-xs text-slate-500">
                {analysis.text.length.toLocaleString()} of{" "}
                {KNOWLEDGE_MAX_CHARACTERS.toLocaleString()} characters.
              </p>
            </div>
          </Card>

          {applyError ? <ErrorPanel message={applyError} /> : null}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button
              variant="secondary"
              onClick={() => {
                setAnalysis(null);
                setForm(null);
                setMenuItems([]);
              }}
            >
              Discard changes
            </Button>
            <Button onClick={submit} loading={applyMutation.isPending}>
              <Check className="h-4 w-4" />
              Apply to workspace
            </Button>
          </div>
        </div>
      ) : tenant.knowledgeBaseText ? (
        <Card className="mt-6">
          <CardHeader
            title="Current knowledge"
            description={tenant.knowledgeDocumentName ?? "Stored knowledge base text"}
          />
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap px-5 py-5 font-sans text-sm leading-relaxed text-slate-600">
            {tenant.knowledgeBaseText.slice(0, 6000)}
            {tenant.knowledgeBaseText.length > 6000 ? "\n\n..." : ""}
          </pre>
        </Card>
      ) : null}
    </div>
  );
}
