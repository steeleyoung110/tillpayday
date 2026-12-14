import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { InstantAction } from "@/components/InstantAction";
import { LegalFooter } from "@/components/LegalFooter";
import { AddMemberForm, type LeaseOption } from "@/components/people/AddMemberForm";
import { ResendButton } from "@/components/people/ResendButton";
import {
  dismissRequest,
  removeMember,
  restoreMember,
  undoDismissRequest,
  undoRestoreMember,
} from "@/app/peopleActions";
import {
  ROLE_LABELS,
  STATUS_LABELS,
  describeScope,
  isRole,
  lastActiveLabel,
  memberStatus,
  type MemberStatus,
  type Role,
} from "@/lib/roles";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

interface MemberRow {
  user_id: string;
  email: string;
  full_name: string | null;
  role: string | null;
  org: string | null;
  lease_id: string | null;
  unit_id: string | null;
  disabled_at: string | null;
  joined_at: string;
  confirmed_at: string | null;
  last_sign_in_at: string | null;
}

interface RequestRow {
  id: string;
  email: string;
  name: string | null;
  note: string | null;
  created_at: string;
}

const STATUS_STYLE: Record<MemberStatus, string> = {
  owner: "bg-emerald-500/15 text-emerald-300",
  active: "bg-emerald-500/15 text-emerald-300",
  awaiting_setup: "bg-amber-500/15 text-amber-300",
  removed: "bg-red-500/15 text-red-300",
  personal: "bg-slate-700/60 text-slate-300",
};

/** Owner only (the proxy bounces everyone else, and every read is owner-gated). */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; name?: string; request?: string }>;
}) {
  if (!isSupabaseConfigured()) redirect("/login");
  const prefill = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (isOwner !== true) redirect("/");

  const [{ data: memberData }, { data: requestData }, { data: leaseData }] = await Promise.all([
    supabase.rpc("owner_members"),
    supabase
      .from("access_requests")
      .select("id, email, name, note, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
    supabase
      .from("leases")
      .select("id, status, end_date, units(label, properties(name)), tenants(full_name, email)")
      .order("start_date", { ascending: false }),
  ]);

  const members = (memberData ?? []) as MemberRow[];
  const requests = (requestData ?? []) as RequestRow[];
  const now = new Date();

  type LeaseRow = {
    id: string;
    status: string | null;
    end_date: string | null;
    units: { label: string | null; properties: { name: string | null } | null } | null;
    tenants: { full_name: string | null; email: string | null } | null;
  };
  const today = now.toISOString().slice(0, 10);
  const leases: LeaseOption[] = ((leaseData ?? []) as unknown as LeaseRow[])
    .filter((l) => !l.end_date || l.end_date >= today)
    .map((l) => ({
      id: l.id,
      label: [l.tenants?.full_name, l.units?.properties?.name, l.units?.label].filter(Boolean).join(" · ") || "Lease",
      tenantEmail: l.tenants?.email ?? null,
      tenantName: l.tenants?.full_name ?? null,
    }));
  const orgs = [...new Set(members.map((m) => m.org).filter((o): o is string => !!o && o !== "rls-probe"))].sort();

  // The test-suite probe accounts live in the database too; keep them out of
  // the owner's way but countable.
  const isProbe = (m: MemberRow) => m.email.endsWith("@tillpayday.local");
  const visible = members.filter((m) => !isProbe(m));
  const probeCount = members.length - visible.length;

  return (
    <AppShell active="people">
      <div className="mx-auto max-w-3xl space-y-6 px-4 pt-6 sm:px-6">
        <div>
          <h1 className="text-2xl font-bold text-white">People</h1>
          <p className="mt-1 text-sm text-slate-400">
            Everyone with a Lodgebook account. Board, committee, and tenant members only ever see their own
            portal — never your properties or money.
          </p>
        </div>

        <AddMemberForm
          key={prefill.request ?? "new"}
          leases={leases}
          orgs={orgs}
          prefill={{ email: prefill.email, name: prefill.name, requestId: prefill.request }}
        />

        {requests.length > 0 && (
          <section className="rounded-2xl border border-amber-500/30 bg-slate-900 p-5">
            <h2 className="text-sm font-semibold text-white">{`Asked to join (${requests.length})`}</h2>
            <ul className="mt-3 divide-y divide-slate-800">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">{r.name ?? r.email}</p>
                    {r.name && <p className="truncate text-xs text-slate-400">{r.email}</p>}
                    {r.note && <p className="mt-1 text-xs text-slate-300">{`“${r.note}”`}</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Link
                      href={`/people?email=${encodeURIComponent(r.email)}&name=${encodeURIComponent(r.name ?? "")}&request=${r.id}`}
                      className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                    >
                      Add
                    </Link>
                    <InstantAction
                      action={dismissRequest}
                      undoAction={undoDismissRequest}
                      values={{ id: r.id }}
                      message={`Dismissed ${r.email}`}
                      className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-slate-400"
                    >
                      Dismiss
                    </InstantAction>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <h2 className="text-sm font-semibold text-white">{`Members (${visible.length})`}</h2>
          <ul className="mt-3 divide-y divide-slate-800">
            {visible.map((m) => {
              const role: Role | null = isRole(m.role) ? m.role : null;
              const status = memberStatus({ role, disabled_at: m.disabled_at, confirmed_at: m.confirmed_at });
              const scope = role ? describeScope({ role, org: m.org, lease_id: m.lease_id, unit_id: m.unit_id }) : "";
              const isMe = m.user_id === user.id;
              return (
                <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {m.full_name ?? m.email}
                      {isMe && <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>}
                    </p>
                    {m.full_name && <p className="truncate text-xs text-slate-400">{m.email}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 font-semibold text-slate-200">
                        {role ? ROLE_LABELS[role] : "No role"}
                      </span>
                      {scope && <span className="text-slate-400">{scope}</span>}
                      <span className={`rounded-md px-2 py-0.5 font-semibold ${STATUS_STYLE[status]}`}>
                        {STATUS_LABELS[status]}
                      </span>
                      <span className="text-slate-400">{lastActiveLabel(m.last_sign_in_at, now)}</span>
                    </p>
                  </div>
                  {role && role !== "owner" && (
                    <div className="flex shrink-0 gap-2">
                      {status === "awaiting_setup" && <ResendButton email={m.email} />}
                      {status === "removed" ? (
                        <InstantAction
                          action={restoreMember}
                          undoAction={undoRestoreMember}
                          values={{ user_id: m.user_id }}
                          message={`Access restored for ${m.email}`}
                          undoneMessage="Access removed again"
                          className="rounded-lg border border-emerald-500/50 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:border-emerald-400"
                        >
                          Restore access
                        </InstantAction>
                      ) : (
                        <InstantAction
                          action={removeMember}
                          undoAction={restoreMember}
                          values={{ user_id: m.user_id }}
                          message={`Removed ${m.email}'s access`}
                          undoneMessage="Access restored"
                          className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-semibold text-red-300 transition hover:border-red-400"
                        >
                          Remove access
                        </InstantAction>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {probeCount > 0 && (
            <p className="mt-3 text-xs text-slate-400">
              {`${probeCount} automated test account${probeCount === 1 ? "" : "s"} (@tillpayday.local) hidden.`}
            </p>
          )}
        </section>

        <LegalFooter />
      </div>
    </AppShell>
  );
}
