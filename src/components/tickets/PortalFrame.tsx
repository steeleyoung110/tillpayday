import Link from "next/link";
import { signOut } from "@/app/actions";
import { LegalFooter } from "@/components/LegalFooter";
import { Wordmark } from "@/components/Wordmark";

/** The portal's own minimal chrome: brand, sign out, nothing of the owner's. */
export function PortalFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col bg-slate-950">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <Link href="/portal" aria-label="Portal home">
          <Wordmark className="text-lg" />
        </Link>
        <form action={signOut}>
          <button type="submit" className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-300 transition hover:border-slate-500">
            Sign out
          </button>
        </form>
      </header>
      <div className="mx-auto w-full max-w-md flex-1 px-4 pb-10 pt-6">{children}</div>
      <LegalFooter />
    </main>
  );
}
