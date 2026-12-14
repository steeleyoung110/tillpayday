import Link from "next/link";
import { ChannelList } from "@/components/chat/ChannelList";
import { ChatRoom } from "@/components/chat/ChatRoom";
import { PortalFrame } from "@/components/tickets/PortalFrame";
import { memberChannels, recentMessages } from "@/lib/chatData";
import { portalSession } from "@/lib/portalSession";

/** Portal messages: your association's group chat (board/committee) and your private thread with the owner. */
export default async function PortalChatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, user, role, org } = await portalSession();
  const sp = await searchParams;
  const want = typeof sp.c === "string" ? sp.c : null;
  const items = await memberChannels(supabase, user.id, role, org);
  // One conversation (tenants) opens straight away.
  const current = items.find((i) => i.key === want) ?? (items.length === 1 ? items[0] : null);
  const messages = current ? await recentMessages(supabase, current.channel) : [];

  return (
    <PortalFrame>
      {current ? (
        <section className="flex h-[calc(100dvh-9rem)] min-h-[24rem] flex-col">
          <header className="flex items-center gap-3 border-b border-slate-800 pb-3">
            <Link href={items.length > 1 ? "/portal/chat" : "/portal"} className="rounded-lg px-2 py-1 text-slate-300" aria-label="Back">←</Link>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-white">{current.title}</h1>
              <p className="truncate text-xs text-slate-400">{current.channel.kind === "org" ? "Everyone in your association, and the owner" : "Private between you and the owner"}</p>
            </div>
          </header>
          <ChatRoom key={current.key} channelKey={current.key} me={user.id} initial={messages} placeholder={current.channel.kind === "org" ? `Message ${current.title}` : "Message the owner"} />
        </section>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <Link href="/portal" className="rounded-lg px-2 py-1 text-slate-300" aria-label="Back to portal">←</Link>
            <h1 className="text-2xl font-bold text-white">Messages</h1>
          </div>
          <ChannelList items={items} active={null} base="/portal/chat" />
        </div>
      )}
    </PortalFrame>
  );
}
