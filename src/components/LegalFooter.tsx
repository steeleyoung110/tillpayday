import Link from "next/link";

/**
 * Site footer (phase 11): About & Legal links on every screen, plus the
 * one-line disclaimer wherever estimated figures show.
 */
export function LegalFooter({ disclaimer = false }: { disclaimer?: boolean }) {
  return (
    <footer className="mx-auto mt-10 max-w-screen-2xl px-6 pb-6 text-center text-xs text-slate-400">
      {disclaimer && (
        <p className="mb-2">
          Estimates from the records you enter — not tax, legal, or financial
          advice.
        </p>
      )}
      <p className="space-x-3">
        <Link href="/legal" className="transition hover:text-slate-400">
          About &amp; Legal
        </Link>
        <span>·</span>
        <Link href="/legal/terms" className="transition hover:text-slate-400">
          Terms of Service
        </Link>
        <span>·</span>
        <Link href="/legal/privacy" className="transition hover:text-slate-400">
          Privacy Policy
        </Link>
      </p>
    </footer>
  );
}
