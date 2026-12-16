import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { Button, Card } from "../components/ui";
import { useAuth } from "../lib/auth";

export function NotFoundPage() {
  const { token } = useAuth();

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md p-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
          <Compass className="h-6 w-6" />
        </span>
        <p className="mt-5 text-xs font-semibold uppercase tracking-wider text-brand-700">404</p>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">Page not found</h1>
        <p className="mt-2 text-sm text-slate-500">
          The page you asked for does not exist, or it was moved to another part of the workspace.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Link to={token ? "/" : "/login"}>
            <Button>{token ? "Back to dashboard" : "Sign in"}</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
