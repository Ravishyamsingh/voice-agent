import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CalendarCheck,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Stethoscope,
  UtensilsCrossed,
} from "lucide-react";
import type { Role, Vertical } from "@rapida/shared";
import { Logo } from "../components/Logo";
import { Button, Field, Input } from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

interface DemoAccess {
  label: string;
  detail: string;
  role: Role;
  vertical: Vertical;
  icon: typeof Stethoscope;
}

const DEMO_ACCESS: DemoAccess[] = [
  {
    label: "Clinic user",
    detail: "Bookings, calls, and full clinic settings",
    role: "user",
    vertical: "clinic",
    icon: Stethoscope,
  },
  {
    label: "Restaurant user",
    detail: "Reservations, calls, and full food business settings",
    role: "user",
    vertical: "restaurant",
    icon: UtensilsCrossed,
  },
  {
    label: "Super admin",
    detail: "Manage every workspace on the platform",
    role: "platform_admin",
    vertical: "clinic",
    icon: ShieldCheck,
  },
];

function landingPath(role: Role, needsOnboarding: boolean): string {
  if (role === "platform_admin") return "/admin";
  if (needsOnboarding) return "/onboarding";
  return "/dashboard";
}

export function LoginPage() {
  const { token, me, status, authMode, cognitoConfigured, signInDev, signInWithPassword, signOut } =
    useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (!token || status !== "ready" || !me) return;
    navigate(landingPath(me.profile?.role ?? "user", me.needsOnboarding), {
      replace: true,
    });
  }, [token, status, me, navigate]);

  async function useDemo(access: DemoAccess) {
    setPending(access.label);
    setError(null);
    try {
      await signInDev(access.role, access.vertical);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "The demo sign-in failed.");
      setPending(null);
    }
  }

  async function usePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("password");
    setError(null);
    try {
      await signInWithPassword(email, password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
      setPending(null);
    }
  }

  if (token && status === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          Loading your workspace
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-slate-950 px-12 py-12 lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -right-24 top-10 h-80 w-80 rounded-full bg-brand-600/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-80 w-80 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="relative">
          <Logo tone="light" />
        </div>

        <div className="relative mt-auto max-w-lg pb-10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-300">
            AI voice receptionist
          </p>
          <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight text-white">
            Never miss another call at the front desk.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-400">
            Rapida Frontdesk answers every call, books directly into your day, and takes detailed
            messages when your team is busy with customers.
          </p>

          <div className="mt-10 space-y-4">
            {[
              {
                icon: CalendarCheck,
                title: "Books while you work",
                detail: "Appointments and reservations land on your calendar in real time.",
              },
              {
                icon: MessageSquare,
                title: "Every message has context",
                detail: "Caller name, number, reason, and a full transcript, ready to action.",
              },
              {
                icon: ShieldCheck,
                title: "Built for your team",
                detail: "Owners configure the agent. Staff see exactly what they need.",
              },
            ].map((item) => (
              <div key={item.title} className="flex gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5 text-brand-300 ring-1 ring-inset ring-white/10">
                  <item.icon className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium text-slate-200">{item.title}</p>
                  <p className="text-sm text-slate-500">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-xs text-slate-600">
          Rapida Frontdesk runs on AWS serverless infrastructure.
        </p>
      </section>

      <section className="flex flex-col px-5 py-8 sm:px-10 lg:px-14">
        <div className="lg:hidden">
          <Logo />
        </div>

        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
              Sign in to your workspace
            </h2>
            <p className="mt-1.5 text-sm text-slate-500">
              {authMode === "dev"
                ? "Use a demo role to explore, or sign in with a client account created by the platform admin."
                : "Use the email and password from your Cognito account."}
            </p>
          </div>

          {error ? (
            <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          ) : null}

          {authMode === "dev" ? (
            <div className="mt-7 space-y-2.5">
              {DEMO_ACCESS.map((access) => (
                <button
                  key={access.label}
                  type="button"
                  onClick={() => void useDemo(access)}
                  disabled={pending !== null}
                  className="focus-ring group flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-left shadow-sm transition hover:border-brand-300 hover:bg-brand-50/40 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 transition group-hover:bg-brand-100 group-hover:text-brand-700">
                    {pending === access.label ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <access.icon className="h-5 w-5" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-slate-900">{access.label}</span>
                    <span className="block text-xs text-slate-500">{access.detail}</span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-slate-300 transition group-hover:text-brand-600" />
                </button>
              ))}
            </div>
          ) : null}

          {authMode === "dev" ? (
            <div className="mt-7 flex items-center gap-3">
              <span className="h-px flex-1 bg-slate-200" />
              <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
                Client account
              </span>
              <span className="h-px flex-1 bg-slate-200" />
            </div>
          ) : null}

          <form
            className={authMode === "dev" ? "mt-5 space-y-4" : "mt-7 space-y-4"}
            onSubmit={(event) => void usePassword(event)}
          >
            {authMode === "cognito" && !cognitoConfigured ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                Cognito is selected but not configured. Add the user pool ID and app client ID to
                the frontend environment.
              </div>
            ) : null}
            <Field label="Email" htmlFor="email">
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Button
              type="submit"
              className="w-full"
              loading={pending === "password"}
              disabled={authMode === "cognito" && !cognitoConfigured}
            >
              Sign in
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          {token ? (
            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-6 text-sm font-medium text-slate-500 hover:text-slate-700"
            >
              Use a different account
            </button>
          ) : null}

          <p className="mt-10 text-xs leading-relaxed text-slate-400">
            By signing in you agree to use this workspace only for your business. Call recordings
            and transcripts are handled according to your local regulations.
          </p>
        </div>
      </section>
    </div>
  );
}
