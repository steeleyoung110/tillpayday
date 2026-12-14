import { headers } from "next/headers";
import { AppShellFrame, type NavKey } from "@/components/AppShell";
import { ROLE_HEADER } from "@/lib/roles";
import { chatUnreadTotal } from "@/lib/chatData";
import { createClient } from "@/lib/supabase/server";
import { ownerInboxCount } from "@/lib/ticketInbox";

/**
 * Server pages' shell: shows Requests (with its unread badge) and People only
 * to the owner. The proxy stamps the signed-in role on every request
 * (overwriting anything the browser sent).
 */
export async function AppShell({ active, children }: { active: NavKey; children: React.ReactNode }) {
  const isOwner = (await headers()).get(ROLE_HEADER) === "owner";
  const [inboxCount, chatCount] = isOwner ? await Promise.all([ownerInboxCount(), createClient().then(chatUnreadTotal)]) : [0, 0];
  return (
    <AppShellFrame active={active} showPeople={isOwner} inboxCount={inboxCount} chatCount={chatCount}>
      {children}
    </AppShellFrame>
  );
}
