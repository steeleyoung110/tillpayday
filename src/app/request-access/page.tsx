import Link from "next/link";
import { requestAccess } from "@/app/peopleActions";
import { LegalFooter } from "@/components/LegalFooter";
import { Wordmark } from "@/components/Wordmark";

const INPUT =
  "w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white outline-none focus:border-emerald-400";

/** Sign-up is invite-only; this is how someone asks for an invite. */
export default async function RequestAccessPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { sent, error } = await searchParams;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-3xl">
            <Wordmark />
          </h1>
          <p className="mt-2 text-sm text-slate-400">Lodgebook is invite-only. Ask for access below.</p>
        </div>

        {sent ? (
          <div role="status" className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6 text-sm text-emerald-200">
            Thanks — your request is in. If it&apos;s approved you&apos;ll get an email to set up your account.
          </div>
        ) : (
          <form action={requestAccess} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6">
            {error && (
              <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>
            )}
            <div>
              <label htmlFor="ra-name" className="mb-1 block text-sm text-slate-300">Name</label>
              <input id="ra-name" name="name" type="text" autoComplete="name" maxLength={80} className={INPUT} />
            </div>
            <div>
              <label htmlFor="ra-email" className="mb-1 block text-sm text-slate-300">Email</label>
              <input id="ra-email" name="email" type="email" required autoComplete="email" className={INPUT} />
            </div>
            <div>
              <label htmlFor="ra-note" className="mb-1 block text-sm text-slate-300">
                Who are you? <span className="text-slate-400">(optional)</span>
              </label>
              <textarea id="ra-note" name="note" rows={3} maxLength={500}
                placeholder="e.g. Tenant in unit 2B, or Eastern Inn board member" className={INPUT} />
            </div>
            <button type="submit" className="w-full rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-slate-950 transition hover:bg-emerald-400">
              Request access
            </button>
          </form>
        )}

        <p className="mt-4 text-center text-sm text-slate-400">
          <Link href="/login" className="text-emerald-300 hover:text-emerald-200">Back to sign in</Link>
        </p>
      </div>
      <LegalFooter />
    </main>
  );
}
