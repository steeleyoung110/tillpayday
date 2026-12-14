import { headers } from "next/headers";
import { AppShellFrame, type NavKey } from "@/components/AppShell";
import { ROLE_HEADER } from "@/lib/roles";

/**
 * Server pages' shell: shows People only to the owner. The proxy stamps the
 * signed-in role on every request (overwriting anything the browser sent).
 */
export async function AppShell({ active, children }: { active: NavKey; children: React.ReactNode }) {
  const isOwner = (await headers()).get(ROLE_HEADER) === "owner";
  return (
    <AppShellFrame active={active} showPeople={isOwner}>
      {children}
    </AppShellFrame>
  );
}
