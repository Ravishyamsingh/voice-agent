import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Check,
  Clock,
  FileText,
  Loader2,
  MessageSquarePlus,
  Phone,
  Sparkles,
  Stethoscope,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  COMMON_TIMEZONES,
  CURRENCY_OPTIONS,
  SERVICE_MODE_LABELS,
  defaultServiceMode,
  type KnowledgeAnalysis,
  type MeResponse,
  type ServiceMode,
  type Vertical,
} from "@rapida/shared";
import { Logo } from "../components/Logo";
import { Button, Card, Field, Input, Select, Textarea } from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

const verticalOptions: Array<{
  value: Vertical;
  title: string;
  description: string;
  icon: typeof Stethoscope;
}> = [
  {
    value: "clinic",
    title: "Clinic",
    description: "Book patient appointments and take messages for the care team.",
    icon: Stethoscope,
  },
  {
    value: "restaurant",
    title: "Restaurant",
    description: "Check the live menu, take orders, and book reservations.",
    icon: UtensilsCrossed,
  },
];

function defaultTimezone(): string {
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (COMMON_TIMEZONES as readonly string[]).includes(browser) ? browser : "America/New_York";
}

function currencyForTimezone(timezone: string): string {
  if (timezone === "Asia/Kolkata") return "INR";
  if (timezone === "Asia/Dubai") return "AED";
  if (timezone === "Asia/Singapore") return "SGD";
  if (timezone === "Europe/London" || timezone === "Europe/Dublin") return "GBP";
  if (timezone.startsWith("America/Toronto") || timezone.startsWith("America/Vancouver")) {
    return "CAD";
  }
  if (
    timezone === "Europe/Paris" ||
    timezone === "Europe/Berlin" ||
    timezone === "Europe/Madrid" ||
    timezone === "Europe/Rome" ||
    timezone === "Europe/Amsterdam" ||
    timezone === "Europe/Lisbon" ||
    timezone === "Europe/Warsaw"
  ) {
    return "EUR";
  }
  if (timezone.startsWith("Australia/")) return "AUD";
  return "USD";
}

const serviceModes: ServiceMode[] = ["appointments", "reservations", "orders", "hybrid"];

const missingFieldLabels: Record<string, string> = {
  businessName: "Business name",
  vertical: "Business type",
  timezone: "Timezone",
  description: "Description",
  greeting: "Opening greeting",
  businessHours: "Business hours",
  phone: "Contact number",
  menuItems: "Menu items",
};

export function OnboardingPage() {
  const { me, api, refreshMe, signOut } = useAuth();
  const navigate = useNavigate();
  const [businessName, setBusinessName] = useState("");
  const [vertical, setVertical] = useState<Vertical>("clinic");
  const [timezone, setTimezone] = useState(defaultTimezone);
  const [currency, setCurrency] = useState(() => currencyForTimezone(defaultTimezone()));
  const [serviceMode, setServiceMode] = useState<ServiceMode>("appointments");
  const [phone, setPhone] = useState("");
  const [website, setWebsite] = useState("");
  const [address, setAddress] = useState("");
  const [description, setDescription] = useState("");
  const [analysis, setAnalysis] = useState<KnowledgeAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function chooseVertical(next: Vertical) {
    setVertical(next);
    setServiceMode(defaultServiceMode(next));
  }

  function chooseTimezone(next: string) {
    setTimezone(next);
    setCurrency(currencyForTimezone(next));
  }

  function applyAnalysis(result: KnowledgeAnalysis) {
    const profile = result.profile;
    if (profile.businessName) setBusinessName(profile.businessName);
    if (profile.vertical) {
      setVertical(profile.vertical);
      setServiceMode(profile.serviceMode ?? defaultServiceMode(profile.vertical));
    }
    if (profile.timezone) {
      setTimezone(profile.timezone);
      setCurrency(currencyForTimezone(profile.timezone));
    }
    if (profile.phone) setPhone(profile.phone);
    if (profile.website) setWebsite(profile.website);
    if (profile.address) setAddress(profile.address);
    if (profile.description) setDescription(profile.description);
    setAnalysis(result);
  }

  async function analyzeFile(event: { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const result = await api.upload<KnowledgeAnalysis>("/onboarding/analyze", file);
      applyAnalysis(result);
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    const profile = analysis?.profile;
    try {
      await api.post<MeResponse>("/onboarding", {
        businessName,
        vertical,
        timezone,
        currency,
        serviceMode,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(website.trim() ? { website: website.trim() } : {}),
        ...(address.trim() ? { address: address.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(profile?.greeting ? { greeting: profile.greeting } : {}),
        ...(profile?.afterHoursMessage ? { afterHoursMessage: profile.afterHoursMessage } : {}),
        ...(profile?.persona ? { persona: profile.persona } : {}),
        ...(profile?.businessHours ? { businessHours: profile.businessHours } : {}),
        ...(profile?.menuItems.length
          ? {
              menuItems: profile.menuItems.map((item) => ({
                ...item,
                availableQuantity: item.availableQuantity ?? 0,
              })),
            }
          : {}),
        ...(analysis
          ? {
              knowledgeBase: analysis.text,
              knowledgeDocumentName: analysis.documentName,
            }
          : {}),
      });
      await refreshMe();
      navigate("/dashboard", { replace: true });
    } catch (cause) {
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
        setError("The workspace could not be created. Try again.");
      }
      setSubmitting(false);
    }
  }

  const timezoneOptions = (COMMON_TIMEZONES as readonly string[]).includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];
  const missingRequired = analysis
    ? analysis.profile.missingFields.filter((field) =>
        ["businessName", "vertical", "timezone"].includes(field),
      )
    : [];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Logo />
          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-slate-500 sm:block">{me?.profile?.email}</span>
            <button
              type="button"
              onClick={() => void signOut()}
              className="text-sm font-medium text-slate-500 hover:text-slate-800"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 lg:py-16">
        <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-700">
              Workspace setup
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">
              Tell us about your front desk
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500">
              Upload your knowledge base and the receptionist fills in the details it can find.
              Anything missing stays as a manual field for you to complete.
            </p>

            <form className="mt-8 space-y-6" onSubmit={(event) => void submit(event)}>
              <Card className="space-y-5 p-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Sparkles className="h-4 w-4 text-brand-600" />
                      Knowledge base document
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      A .txt, .md, .csv, or Word (.docx) file up to 12,000 characters. We use it to
                      fill the profile, greeting, hours, and menu automatically.
                    </p>
                  </div>
                  {analysis ? (
                    <button
                      type="button"
                      onClick={() => setAnalysis(null)}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      <X className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  ) : null}
                </div>

                <label
                  htmlFor="knowledge-file"
                  className="focus-ring flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-8 text-center transition hover:border-brand-400 hover:bg-brand-50/40"
                >
                  {analyzing ? (
                    <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
                  ) : (
                    <FileText className="h-6 w-6 text-slate-400" />
                  )}
                  <span className="text-sm font-medium text-slate-700">
                    {analyzing ? "Reading your document..." : "Choose a document"}
                  </span>
                  <span className="text-xs text-slate-500">
                    Good examples: receptionist script, menu, FAQ, opening hours.
                  </span>
                  <input
                    id="knowledge-file"
                    type="file"
                    accept=".txt,.md,.markdown,.csv,.docx"
                    className="sr-only"
                    disabled={analyzing}
                    onChange={(event) => void analyzeFile(event)}
                  />
                </label>

                {analyzeError ? (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                    {analyzeError}
                  </div>
                ) : null}

                {analysis ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                    <p className="flex items-center gap-2 text-sm font-medium text-emerald-900">
                      <Check className="h-4 w-4" />
                      {analysis.documentName}
                    </p>
                    <p className="mt-1 text-xs text-emerald-800">
                      {analysis.source === "gemini"
                        ? "Gemini read the document and pre-filled the workspace."
                        : "The document was scanned and pre-filled where possible."}{" "}
                      {analysis.characterCount.toLocaleString()} characters.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <span className="rounded-full bg-white px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                        {analysis.profile.menuItems.length} menu items found
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                        {analysis.profile.businessHours ? "Opening hours found" : "Hours not found"}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                        {analysis.profile.greeting ? "Greeting found" : "Greeting not found"}
                      </span>
                    </div>
                    {missingRequired.length > 0 ? (
                      <p className="mt-3 text-xs font-medium text-amber-800">
                        Complete the highlighted fields below before saving.
                      </p>
                    ) : null}
                    {analysis.profile.missingFields.length > 0 ? (
                      <p className="mt-2 text-xs text-emerald-800">
                        Still optional:{" "}
                        {analysis.profile.missingFields
                          .map((field) => missingFieldLabels[field] ?? field)
                          .join(", ")}
                        .
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </Card>

              <Card className="p-6">
                <p className="text-sm font-semibold text-slate-900">
                  What kind of business is this?
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {verticalOptions.map((option) => {
                    const selected = vertical === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => chooseVertical(option.value)}
                        className={
                          selected
                            ? "focus-ring relative rounded-xl border-2 border-brand-600 bg-brand-50/60 p-4 text-left"
                            : "focus-ring relative rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-slate-300"
                        }
                      >
                        {selected ? (
                          <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-white">
                            <Check className="h-3 w-3" />
                          </span>
                        ) : null}
                        <option.icon
                          className={selected ? "h-6 w-6 text-brand-700" : "h-6 w-6 text-slate-400"}
                        />
                        <p className="mt-3 text-sm font-semibold text-slate-900">{option.title}</p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-500">
                          {option.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
                {fieldErrors.vertical ? (
                  <p className="mt-2 text-xs font-medium text-rose-600">{fieldErrors.vertical}</p>
                ) : null}
              </Card>

              <Card className="space-y-5 p-6">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Business details</p>
                  <p className="mt-1 text-sm text-slate-500">
                    The receptionist introduces the business by this name.
                  </p>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field
                    label="Business name"
                    htmlFor="businessName"
                    error={fieldErrors.businessName}
                    className="sm:col-span-2"
                  >
                    <Input
                      id="businessName"
                      required
                      minLength={2}
                      maxLength={80}
                      placeholder="Riverside Dental"
                      value={businessName}
                      onChange={(event) => setBusinessName(event.target.value)}
                    />
                  </Field>

                  <Field
                    label="Timezone"
                    htmlFor="timezone"
                    hint="Used for business hours and every booking."
                    error={fieldErrors.timezone}
                  >
                    <Select
                      id="timezone"
                      value={timezone}
                      onChange={(event) => chooseTimezone(event.target.value)}
                    >
                      {timezoneOptions.map((zone) => (
                        <option key={zone} value={zone}>
                          {zone.replaceAll("_", " ")}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <Field label="Currency" htmlFor="currency" hint="Used for menu prices.">
                    <Select
                      id="currency"
                      value={currency}
                      onChange={(event) => setCurrency(event.target.value)}
                    >
                      {CURRENCY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <Field label="How calls are handled" htmlFor="serviceMode">
                    <Select
                      id="serviceMode"
                      value={serviceMode}
                      onChange={(event) => setServiceMode(event.target.value as ServiceMode)}
                    >
                      {serviceModes.map((mode) => (
                        <option key={mode} value={mode}>
                          {SERVICE_MODE_LABELS[mode]}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <Field
                    label="Contact number"
                    htmlFor="phone"
                    hint="Optional. E.164, such as +919980916929."
                    error={fieldErrors.phone}
                  >
                    <Input
                      id="phone"
                      placeholder="+919980916929"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                    />
                  </Field>

                  <Field label="Website" htmlFor="website" error={fieldErrors.website}>
                    <Input
                      id="website"
                      placeholder="https://example.com"
                      value={website}
                      onChange={(event) => setWebsite(event.target.value)}
                    />
                  </Field>

                  <Field label="Address" htmlFor="address" error={fieldErrors.address}>
                    <Input
                      id="address"
                      placeholder="Street, city, country"
                      value={address}
                      onChange={(event) => setAddress(event.target.value)}
                    />
                  </Field>

                  <Field
                    label="What the business does"
                    htmlFor="description"
                    error={fieldErrors.description}
                    className="sm:col-span-2"
                  >
                    <Textarea
                      id="description"
                      rows={3}
                      maxLength={1000}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                    />
                  </Field>
                </div>
              </Card>

              {error ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {error}
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-4">
                <p className="text-xs text-slate-500">
                  By continuing you create a new {vertical === "clinic" ? "clinic" : "restaurant"}{" "}
                  workspace.
                </p>
                <Button type="submit" loading={submitting}>
                  Create workspace
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </div>

          <aside className="space-y-4">
            <Card className="p-5">
              <p className="text-sm font-semibold text-slate-900">What happens next</p>
              <ol className="mt-4 space-y-4">
                {[
                  {
                    icon: Clock,
                    title: "Set your hours",
                    detail: "The agent answers with the right greeting day or night.",
                  },
                  {
                    icon: Phone,
                    title: "Connect a number",
                    detail: "Your Rapida admin assigns a Twilio number to the workspace.",
                  },
                  {
                    icon: MessageSquarePlus,
                    title: "Go live",
                    detail: "Calls, orders, bookings, and messages appear on your dashboard.",
                  },
                ].map((step, index) => (
                  <li key={step.title} className="flex gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                      {index + 1}
                    </span>
                    <div>
                      <p className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
                        <step.icon className="h-3.5 w-3.5 text-slate-400" />
                        {step.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Card>

            <div className="rounded-xl border border-slate-200 bg-slate-100/60 p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Privacy by default
              </p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                The receptionist never asks for a UPI PIN, OTP, password, or full bank or card
                number. Callbacks are requested, never promised at a guessed time.
              </p>
            </div>
          </aside>
        </div>
      </main>

      <footer className="mx-auto max-w-6xl px-5 pb-8 sm:px-8">
        <p className="text-xs text-slate-400">
          Rapida Frontdesk runs on AWS serverless infrastructure.
        </p>
      </footer>
    </div>
  );
}
