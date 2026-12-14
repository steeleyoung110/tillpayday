import Link from "next/link";
import { headers } from "next/headers";
import { ROLE_HEADER } from "@/lib/roles";
import { ownerInboxCount } from "@/lib/ticketInbox";

/** Dashboard nudge for the owner when requests have news. Renders nothing otherwise. */
export async function InboxCard() {
  if ((await headers()).get(ROLE_HEADER) !== "owner") return null;
  const n = await ownerInboxCount();
  if (!n) return null;
  return (
    <Link
      href="/tickets?unread=1&status=all"
      className="flex items-center justify-between gap-3 rounded-2xl border border-gold-400/50 bg-gold-400/10 px-5 py-4 transition hover:border-gold-400"
    >
      <span className="flex items-center gap-3">
        <span className="text-xl" aria-hidden>📨</span>
        <span className="font-semibold text-white">{`${n} ${n === 1 ? "request has" : "requests have"} news for you`}</span>
      </span>
      <span className="text-sm font-semibold text-gold-300">Open inbox →</span>
    </Link>
  );
}
