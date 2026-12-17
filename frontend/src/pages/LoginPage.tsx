import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CalendarCheck, Eye, EyeOff, Headphones, Mail, MessageSquare, ShieldCheck, UtensilsCrossed } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Logo } from "../components/Logo";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import "./LoginPage.css";

function landingPath(role: string | undefined, needsOnboarding: boolean): string {
  if (role === "platform_admin") return "/admin";
  if (needsOnboarding) return "/onboarding";
  return "/dashboard";
}

function GoogleMark() {
  return (
    <svg className="login-provider__icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.51 5.51 0 0 1-2.39 3.62v3h3.87c2.27-2.09 3.56-5.17 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.13 0-5.79-2.11-6.74-4.95H1.26v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.26 14.3A7.22 7.22 0 0 1 4.88 12c0-.8.14-1.58.38-2.3V6.6H1.26A12 12 0 0 0 0 12c0 1.94.46 3.77 1.26 5.4l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.6 4.59 1.8l3.44-3.45C17.94 1.07 15.24 0 12 0A12 12 0 0 0 1.26 6.6l4 3.1C6.21 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

const stories = [
  {
    quote: "Every caller arrives with context, so our team can help instead of starting from zero.",
    label: "Brown Girl Hut workspace",
    initials: "BG",
    tone: "warm",
  },
  {
    quote: "Reservations, orders, and callback requests stay in one calm front-desk workflow.",
    label: "Restaurant operations",
    initials: "RO",
    tone: "cool",
  },
  {
    quote: "The team keeps serving customers even when the front desk is busy.",
    label: "Rapida Frontdesk",
    initials: "RF",
    tone: "violet",
  },
] as const;

export function LoginPage() {
  const {
    token,
    me,
    status,
    authMode,
    signInWithPassword,
    signInWithGoogle,
  } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState<"password" | "google" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (!token || status !== "ready" || !me) return;
    navigate(landingPath(me.profile?.role, me.needsOnboarding), { replace: true });
  }, [token, status, me, navigate]);

  async function useGoogle() {
    setPending("google");
    setError(null);
    try {
      await signInWithGoogle();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Google sign-in failed.");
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
      setError(cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : "Sign-in failed.");
      setPending(null);
    }
  }

  if (token && status === "checking") {
    return (
      <div className="login-loading">
        <div className="login-loading__spinner" aria-hidden="true" />
        Loading your workspace
      </div>
    );
  }

  return (
    <div className="login-page">
      <aside className="login-brand" aria-label="About Rapida Frontdesk">
        <div className="login-brand__top">
          <Logo tone="light" />
        </div>

        <div className="login-brand__hero">
          <p className="login-eyebrow">AI VOICE RECEPTIONIST</p>
          <h1>Never miss another call at the front desk.</h1>
          <p>
            Rapida Frontdesk keeps every call, reservation, order, and customer message moving
            calmly while your team focuses on the people in front of them.
          </p>
        </div>

        <div className="login-stories" aria-label="How teams use Rapida Frontdesk">
          <div className="login-stories__track">
            {[...stories, ...stories].map((story, index) => (
              <figure className="login-story" key={`${story.label}-${index}`}>
                <blockquote>“{story.quote}”</blockquote>
                <figcaption>
                  <span className={`login-story__avatar login-story__avatar--${story.tone}`}>
                    {story.initials}
                  </span>
                  <span>
                    <strong>{story.label}</strong>
                    <small>Rapida Frontdesk</small>
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>

        <div className="login-brand__trust">
          <div className="login-brand__rule">
            <span>Built for teams that answer every call</span>
          </div>
          <div className="login-brand__marks" aria-label="Rapida Frontdesk capabilities">
            <span><Headphones aria-hidden="true" /> Calls</span>
            <span><CalendarCheck aria-hidden="true" /> Bookings</span>
            <span><MessageSquare aria-hidden="true" /> Messages</span>
            <span><UtensilsCrossed aria-hidden="true" /> Orders</span>
          </div>
        </div>

        <p className="login-brand__legal">© 2026 Rapida Frontdesk. All rights reserved.</p>
      </aside>

      <main className="login-auth">
        <section className="login-panel" aria-labelledby="signin-title">
          <div className="login-panel__heading">
            <p className="login-panel__kicker">RAPIDA FRONTDESK</p>
            <h2 id="signin-title">Welcome back!</h2>
            <p>Sign in to manage your business workspace.</p>
          </div>

          {error ? (
            <div className="login-error" role="alert">
              {error}
            </div>
          ) : null}

          <button
            className="login-google"
            type="button"
            onClick={() => void useGoogle()}
            disabled={pending !== null || authMode === "dev"}
          >
            <GoogleMark />
            <span>{pending === "google" ? "Opening Google…" : "Continue with Google"}</span>
          </button>

          <div className="login-divider" role="separator">
            <span>Or use your email and password</span>
          </div>

          <form className="login-form" onSubmit={(event) => void usePassword(event)}>
            <label className="login-field">
              <span>Email</span>
              <span className="login-input-wrap">
                <Mail aria-hidden="true" />
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="Enter your email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </span>
            </label>

            <label className="login-field">
              <span>Password</span>
              <span className="login-input-wrap">
                <ShieldCheck aria-hidden="true" />
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button
                  className="login-password-toggle"
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </button>
              </span>
            </label>

            <button className="login-submit" type="submit" disabled={pending !== null}>
              {pending === "password" ? "Signing in…" : "Sign in"}
              <ArrowRight aria-hidden="true" />
            </button>
          </form>

          <p className="login-security">
            Your calls, bookings, and customer messages stay inside your secure workspace.
          </p>
        </section>

        <nav className="login-footer" aria-label="Legal">
          <a href="#terms">Terms</a>
          <a href="#privacy">Privacy</a>
          <a href="#support">Support</a>
        </nav>
      </main>
    </div>
  );
}
