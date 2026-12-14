"use client";

import { useActionState, useState } from "react";
import { addMember, type AddMemberState } from "@/app/peopleActions";
import { ROLE_LABELS, INVITABLE_ROLES, type InvitableRole } from "@/lib/roles";

export interface LeaseOption {
  id: string;
  label: string;
  tenantEmail: string | null;
  tenantName: string | null;
}

const INPUT =
  "w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white outline-none focus:border-emerald-400";

/**
 * Add a member: email, role, and the role's scope. Board/committee need an
 * association; a tenant can be tied to one of the owner's leases (picking a
 * lease fills in the tenant's email from the tenant record when it's blank).
 */
export function AddMemberForm({
  leases,
  orgs,
  prefill,
}: {
  leases: LeaseOption[];
  orgs: string[];
  prefill: { email?: string; name?: string; requestId?: string };
}) {
  const [state, action, pending] = useActionState<AddMemberState, FormData>(addMember, {});
  const [role, setRole] = useState<InvitableRole>("tenant");
  const [email, setEmail] = useState(prefill.email ?? "");
  const [name, setName] = useState(prefill.name ?? "");

  return (
    <form
      action={action}
      className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-5"
      key={state.ok ? state.message : "form"}
    >
      <h2 className="text-sm font-semibold text-white">Add a member</h2>
      {prefill.requestId && <input type="hidden" name="request_id" value={prefill.requestId} />}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="am-email" className="mb-1 block text-sm text-slate-300">Email</label>
          <input id="am-email" name="email" type="email" required autoComplete="off" value={email}
            onChange={(e) => setEmail(e.target.value)} className={INPUT} />
        </div>
        <div>
          <label htmlFor="am-name" className="mb-1 block text-sm text-slate-300">
            Name <span className="text-slate-400">(optional)</span>
          </label>
          <input id="am-name" name="name" type="text" autoComplete="off" value={name}
            onChange={(e) => setName(e.target.value)} className={INPUT} />
        </div>
      </div>

      <fieldset>
        <legend className="mb-1 text-sm text-slate-300">Role</legend>
        <div className="flex flex-wrap gap-2">
          {INVITABLE_ROLES.map((r) => (
            <label key={r}
              className={`cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                role === r ? "border-emerald-400 bg-emerald-500/15 text-emerald-200" : "border-slate-700 text-slate-300 hover:border-slate-500"
              }`}>
              <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />
              {ROLE_LABELS[r]}
            </label>
          ))}
        </div>
      </fieldset>

      {role === "tenant" ? (
        <div>
          <label htmlFor="am-lease" className="mb-1 block text-sm text-slate-300">
            Lease <span className="text-slate-400">(optional)</span>
          </label>
          <select id="am-lease" name="lease_id" className={INPUT} defaultValue=""
            onChange={(e) => {
              const l = leases.find((x) => x.id === e.target.value);
              if (l?.tenantEmail && !email) setEmail(l.tenantEmail);
              if (l?.tenantName && !name) setName(l.tenantName);
            }}>
            <option value="">Not tied to a lease</option>
            {leases.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
        </div>
      ) : (
        <div>
          <label htmlFor="am-org" className="mb-1 block text-sm text-slate-300">Association</label>
          <input id="am-org" name="org" type="text" required list="am-orgs" placeholder="e.g. eastern-inn"
            autoComplete="off" className={INPUT} />
          <datalist id="am-orgs">
            {orgs.map((o) => <option key={o} value={o} />)}
          </datalist>
          <p className="mt-1 text-xs text-slate-400">Board and committee members see their association&apos;s items only.</p>
        </div>
      )}

      {state.error && (
        <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{state.error}</p>
      )}
      {state.ok && (
        <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-300">{state.message}</p>
      )}

      <button type="submit" disabled={pending}
        className="w-full rounded-lg bg-emerald-500 px-4 py-2.5 font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60 sm:w-auto">
        {pending ? "Adding…" : "Add member & send setup email"}
      </button>
    </form>
  );
}
