import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Lock, Mail, ShieldCheck, UserRound, Users } from "lucide-react";
import type { UserProfile } from "@rapida/shared";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorPanel,
  Field,
  Input,
  LoadingPanel,
  PageHeader,
  SuccessNote,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { initials, relativeTime, roleLabel } from "../lib/format";

function roleTone(role: UserProfile["role"]) {
  if (role === "platform_admin") return "blue" as const;
  return "brand" as const;
}

export function TeamPage() {
  const { api, me, refreshMe } = useAuth();
  const tenant = me?.tenant;
  const profile = me?.profile;

  const [name, setName] = useState(profile?.name ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const teamQuery = useQuery({
    queryKey: ["team", tenant?.id],
    enabled: Boolean(tenant),
    queryFn: () => api.get<{ items: UserProfile[] }>("/tenants/team"),
  });

  const saveMutation = useMutation({
    mutationFn: (nextName: string) =>
      api.patch<{ profile: UserProfile }>("/auth/me", { name: nextName }),
    onSuccess: async (result) => {
      setError(null);
      setNotice(`Your profile now shows ${result.profile.name}.`);
      await refreshMe();
    },
    onError: (cause) => {
      setNotice(null);
      setError(cause instanceof ApiError ? cause.message : "Your profile could not be saved.");
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    saveMutation.mutate(name.trim());
  }

  if (!tenant || !profile) return null;

  const members = teamQuery.data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Team"
        description="People who can sign in to this workspace. The Super Admin creates user accounts."
      />

      {notice ? (
        <div className="mb-5">
          <SuccessNote message={notice} />
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Workspace members"
            description={`${members.length} ${members.length === 1 ? "member" : "members"} with workspace user access`}
            action={
              <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
                <Users className="h-4 w-4" />
              </span>
            }
          />
          {teamQuery.isPending ? (
            <LoadingPanel label="Loading the team" />
          ) : teamQuery.isError ? (
            <div className="p-5">
              <ErrorPanel
                message={
                  teamQuery.error instanceof Error
                    ? teamQuery.error.message
                    : "The team could not be loaded"
                }
                onRetry={() => void teamQuery.refetch()}
              />
            </div>
          ) : members.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No members yet"
              description="Accounts appear here after the workspace owner signs in for the first time."
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {members.map((member) => (
                <li
                  key={member.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
                      {initials(member.name)}
                    </span>
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {member.name}
                        {member.id === profile.id ? (
                          <span className="ml-2 text-xs font-normal text-slate-500">You</span>
                        ) : null}
                      </p>
                      <p className="flex items-center gap-1 text-xs text-slate-500">
                        <Mail className="h-3 w-3" />
                        {member.email}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500">
                      Seen {relativeTime(member.lastSeenAt)}
                    </span>
                    <Badge tone={roleTone(member.role)}>{roleLabel(member.role)}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Your profile"
              description="The name callers hear and teammates see."
              action={
                <span className="rounded-lg bg-slate-100 p-2 text-slate-500">
                  <UserRound className="h-4 w-4" />
                </span>
              }
            />
            <form className="space-y-4 px-5 py-5" onSubmit={(event) => void submit(event)}>
              {error ? <ErrorPanel message={error} /> : null}
              <Field label="Display name" htmlFor="profile-name">
                <Input
                  id="profile-name"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
              <Field label="Email" htmlFor="profile-email">
                <Input id="profile-email" disabled value={profile.email} />
              </Field>
              <div className="flex items-center justify-between">
                <Badge tone={roleTone(profile.role)}>{roleLabel(profile.role)}</Badge>
                <Button type="submit" loading={saveMutation.isPending}>
                  Save profile
                </Button>
              </div>
            </form>
          </Card>

          <div className="rounded-xl border border-slate-200 bg-slate-100/60 p-5">
            <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <ShieldCheck className="h-4 w-4 text-slate-500" />
              Roles and access
            </p>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li>
                <span className="font-medium text-slate-800">User</span> is the regular workspace
                account role. It can manage workspace settings, menu, bookings, orders, and team
                details.
              </li>
              <li>
                <span className="font-medium text-slate-800">Super admin</span> manages client
                accounts and workspaces from the admin console.
              </li>
            </ul>
            <p className="mt-4 flex items-start gap-2 text-xs text-slate-500">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Users cannot change their own role. A new account is created by the Super Admin.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
