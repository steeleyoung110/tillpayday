import Link from "next/link";
import { NewTicketForm } from "@/components/tickets/NewTicketForm";
import { PortalFrame } from "@/components/tickets/PortalFrame";
import { portalSession } from "@/lib/portalSession";
import { categoriesFor } from "@/lib/tickets";

export default async function NewRequestPage() {
  const { role } = await portalSession();
  return (
    <PortalFrame>
      <Link href="/portal" className="text-sm text-slate-400 hover:text-white">← Back</Link>
      <h1 className="mb-5 mt-2 text-2xl font-bold text-white">{role === "tenant" ? "New request" : "Raise an item"}</h1>
      <NewTicketForm categories={categoriesFor(role)} />
    </PortalFrame>
  );
}
