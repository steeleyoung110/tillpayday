import Link from "next/link";
import { LegalFooter } from "@/components/LegalFooter";

export default function PrivacyPage() {
  return (
    <main className="flex min-h-screen flex-col bg-slate-950">
      <div className="mx-auto w-full max-w-3xl flex-1 px-6 pt-10">
        <Link href="/legal" className="text-sm text-slate-400 transition hover:text-slate-300">
          ← About &amp; Legal
        </Link>
        <h1 className="mt-4 text-3xl font-black text-white">Privacy Policy</h1>
        <p className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6 text-slate-400">
          Coming soon. The short version today: Lodgebook holds only what you
          enter or upload, each account&apos;s records are private to that
          account, and you can edit or delete them at any time. We don&apos;t
          sell your information or show you ads. More in{" "}
          <Link href="/legal" className="text-emerald-300 hover:text-emerald-200">
            About &amp; Legal
          </Link>
          .
        </p>
      </div>
      <LegalFooter />
    </main>
  );
}
