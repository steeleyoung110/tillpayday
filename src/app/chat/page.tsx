import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { ChannelList } from "@/components/chat/ChannelList";
import { ChatRoom } from "@/components/chat/ChatRoom";
import { ownerChannels, recentMessages } from "@/lib/chatData";
import { createClient } from "@/lib/supabase/server";

/**
 * The owner's messages: a group chat per association (board + committee of
 * one org, e.g. the Innovation Hub) and a private thread with each member.
 */
export default async function ChatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (isOwner !== true) redirect("/");

  const sp = await searchParams;
  const want = typeof sp.c === "string" ? sp.c : null;
  const items = await ownerChannels(supabase);
  const current = items.find((i) => i.key === want) ?? null;
  const messages = current ? await recentMessages(supabase, current.channel) : [];
  const unread = items.reduce((n, i) => n + i.unread, 0);

  return (
    <AppShell active="chat">
      <div className="mx-auto flex max-w-5xl flex-col px-4 py-6 md:px-6">
        <div className={current ? "hidden md:block" : ""}>
          <h1 className="text-2xl font-bold text-white">Messages</h1>
          <p className="mt-1 text-sm text-slate-400">{unread ? `${unread} unread` : "All caught up"}</p>
        </div>

        <div className="mt-5 grid gap-6 md:grid-cols-[17rem_1fr]">
          <div className={current ? "hidden md:block" : ""}>
            {items.length ? (
              <ChannelList items={items} active={current?.key ?? null} base="/chat" />
            ) : (
              <p className="rounded-2xl border border-dashed border-slate-700 p-5 text-sm text-slate-400">
                Nobody to message yet. Invite people on the <Link href="/people" className="font-semibold text-emerald-300 underline">People</Link> page — give board and committee members the same association (for example <code>innovation-hub</code>) and they share a group chat.
              </p>
            )}
          </div>

          {current ? (
            <section className="flex h-[calc(100dvh-11rem)] min-h-[24rem] flex-col rounded-2xl border border-slate-800 bg-slate-900/40 px-3 pt-3 md:h-[calc(100dvh-12rem)]">
              <header className="flex items-center gap-3 border-b border-slate-800 pb-3">
                <Link href="/chat" className="rounded-lg px-2 py-1 text-slate-300 md:hidden" aria-label="Back to conversations">←</Link>
                <div className="min-w-0">
                  <h2 className="truncate font-bold text-white">{current.title}</h2>
                  <p className="truncate text-xs text-slate-400">{current.channel.kind === "org" ? `${current.subtitle} · board & committee see this` : `${current.subtitle} · only the two of you`}</p>
                </div>
              </header>
              <ChatRoom key={current.key} channelKey={current.key} me={user.id} initial={messages} placeholder={`Message ${current.title}`} readOnly={current.readOnly} isOwner />
            </section>
          ) : (
            <p className="hidden self-start rounded-2xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400 md:block">Pick a conversation.</p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
