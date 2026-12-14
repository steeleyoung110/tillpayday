import Link from "next/link";
import { LegalFooter } from "@/components/LegalFooter";

/** About & Legal — rewritten for Lodgebook (phase 13A). Public page. */
export default function AboutLegalPage() {
  return (
    <main className="min-h-screen bg-slate-950 pb-8">
      <div className="mx-auto max-w-3xl px-6 pt-10">
        <Link href="/" className="text-sm text-slate-400 transition hover:text-slate-300">
          ← Back to Lodgebook
        </Link>
        <h1 className="mt-4 text-3xl font-black text-white">About Lodgebook</h1>

        <div className="mt-8 space-y-6 text-slate-300">
          <section>
            <h2 className="font-bold text-white">What Lodgebook is.</h2>
            <p className="mt-1 leading-relaxed">
              Lodgebook is a record-keeping tool for rental property. It keeps
              the information you enter — properties, units, leases, rent
              received, expenses, mortgages and loans, bookings, and tasks —
              in one place, and adds it up into yearly totals, reports, and
              spreadsheets you can hand to your accountant. It can also show a
              view-only summary of investment accounts.
            </p>
          </section>
          <section>
            <h2 className="font-bold text-white">What Lodgebook is not.</h2>
            <p className="mt-1 leading-relaxed">
              Lodgebook is not a bank, a payment processor, a broker, a
              property manager, an accountant, or a lawyer. Nothing in it is
              financial, investment, tax, accounting, or legal advice, and
              nothing in it is a recommendation to buy, sell, rent, borrow,
              invest, or take any other action. Decisions are yours. For
              advice about your situation, talk to a qualified professional
              such as a licensed accountant, tax preparer, financial advisor,
              or attorney.
            </p>
          </section>
          <section>
            <h2 className="font-bold text-white">Numbers are estimates, not guarantees.</h2>
            <p className="mt-1 leading-relaxed">
              Totals, reports, tax packs, Schedule E line hints, loan interest
              and principal splits, balances owed, and investment figures are
              calculated from the information you entered, using simplified
              assumptions. They can be incomplete or wrong, and they
              don&apos;t replace your own records, your lender&apos;s and
              broker&apos;s statements, or a professional&apos;s review.
              Market prices and dividend figures may be delayed or inaccurate,
              and past results never guarantee future ones.
            </p>
          </section>
          <section>
            <h2 className="font-bold text-white">Your money never moves through Lodgebook.</h2>
            <p className="mt-1 leading-relaxed">
              Lodgebook does not hold funds, move money, process rent or other
              payments, or place trades. Where it shows investment data, it
              only reads it — it cannot buy or sell anything. Everything else
              in it is information typed in or uploaded by you, and you can
              edit or delete it at any time.
            </p>
          </section>
          <section>
            <h2 className="font-bold text-white">Your information stays yours.</h2>
            <p className="mt-1 leading-relaxed">
              Each account&apos;s records are private to that account,
              enforced by the database itself, not just by what the screens
              show. Documents you upload are stored privately and opened
              through short-lived links.
            </p>
          </section>
          <section>
            <h2 className="font-bold text-white">No guarantees.</h2>
            <p className="mt-1 leading-relaxed">
              Lodgebook is provided as-is. We work to keep it accurate and
              available, but we don&apos;t guarantee it is error-free or
              always reachable, and we aren&apos;t responsible for decisions
              made based on it. Keep your own copies of important records.
              Using Lodgebook means you understand it is a record-keeping
              tool, not professional guidance.
            </p>
          </section>
          <section>
            <h2 className="font-bold text-white">Questions?</h2>
            <p className="mt-1 leading-relaxed">
              Email{" "}
              <a href="mailto:steele.young110@gmail.com" className="text-emerald-300 hover:text-emerald-200">
                steele.young110@gmail.com
              </a>
              .
            </p>
          </section>
        </div>
      </div>
      <LegalFooter />
    </main>
  );
}
