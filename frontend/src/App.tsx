import { useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { AppShell } from "./components/AppShell";
import { Button, Card } from "./components/ui";
import { useAuth } from "./lib/auth";
import { LoginPage } from "./pages/LoginPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { DashboardPage } from "./pages/DashboardPage";
import { CallsPage } from "./pages/CallsPage";
import { CallDetailPage } from "./pages/CallDetailPage";
import { BookingsPage } from "./pages/BookingsPage";
import { MessagesPage } from "./pages/MessagesPage";
import { AgentPage } from "./pages/AgentPage";
import { MenuPage } from "./pages/MenuPage";
import { OrdersPage } from "./pages/OrdersPage";
import { ProvidersPage } from "./pages/ProvidersPage";
import { KnowledgePage } from "./pages/KnowledgePage";
import { PhoneNumbersPage } from "./pages/PhoneNumbersPage";
import { TeamPage } from "./pages/TeamPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AdminPage } from "./pages/AdminPage";
import { NotFoundPage } from "./pages/NotFoundPage";

function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="flex items-center gap-3 text-sm text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-brand-600" aria-hidden="true" />
        Loading your workspace
      </div>
    </div>
  );
}

function SessionRecovery() {
  const { sessionError, refreshMe, signOut } = useAuth();
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    setRetrying(true);
    try {
      await refreshMe();
    } catch {
      // The error panel remains visible with the latest message.
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-lg font-semibold text-slate-900">We could not open your account</h1>
        <p className="mt-2 text-sm text-slate-600">
          {sessionError ?? "The API did not respond. Confirm that the backend is running."}
        </p>
        <div className="mt-6 flex gap-2">
          <Button onClick={() => void retry()} loading={retrying}>
            Try again
          </Button>
          <Button variant="secondary" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </Card>
    </div>
  );
}

function RequireAuth() {
  const { token, status, sessionError } = useAuth();
  const location = useLocation();

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (status === "checking") return <FullPageLoader />;
  if (sessionError) return <SessionRecovery />;
  return <Outlet />;
}

function RequireWorkspace() {
  const { me, status } = useAuth();

  if (status === "checking") return <FullPageLoader />;
  if (!me) return <Navigate to="/onboarding" replace />;
  if (me.needsOnboarding) return <Navigate to="/onboarding" replace />;
  if (me.profile?.role === "platform_admin") return <Navigate to="/admin" replace />;
  if (!me.tenant) return <Navigate to="/onboarding" replace />;
  return <Outlet />;
}

function RequirePlatformAdmin() {
  const { me, status } = useAuth();

  if (status === "checking") return <FullPageLoader />;
  if (me?.profile?.role !== "platform_admin") return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

function OnboardingGate() {
  const { me, status } = useAuth();

  if (status === "checking") return <FullPageLoader />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.profile?.role === "platform_admin") return <Navigate to="/admin" replace />;
  if (!me.needsOnboarding) return <Navigate to="/dashboard" replace />;
  return <OnboardingPage />;
}

function RootRedirect() {
  const { me, status } = useAuth();

  if (status === "checking") return <FullPageLoader />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.profile?.role === "platform_admin") return <Navigate to="/admin" replace />;
  if (me.needsOnboarding || !me.tenant) return <Navigate to="/onboarding" replace />;
  return <Navigate to="/dashboard" replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route element={<RequireAuth />}>
        <Route path="/onboarding" element={<OnboardingGate />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<RootRedirect />} />

          <Route element={<RequireWorkspace />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/calls" element={<CallsPage />} />
            <Route path="/calls/:id" element={<CallDetailPage />} />
            <Route path="/bookings" element={<BookingsPage />} />
            <Route path="/orders" element={<OrdersPage />} />
            <Route path="/messages" element={<MessagesPage />} />
            <Route path="/menu" element={<MenuPage />} />
            <Route path="/providers" element={<ProvidersPage />} />
            <Route path="/agent" element={<AgentPage />} />
            <Route path="/knowledge" element={<KnowledgePage />} />
            <Route path="/phone-numbers" element={<PhoneNumbersPage />} />
            <Route path="/team" element={<TeamPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          <Route element={<RequirePlatformAdmin />}>
            <Route path="/admin" element={<AdminPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
