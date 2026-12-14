import Link from "next/link";
import type { ChannelItem } from "@/lib/chatData";
import { ago } from "@/lib/tickets";

/** Conversations, groups first; unread ones carry a gold count. */
export function ChannelList({ items, active, base }: { items: ChannelItem[]; active: string | null; base: string }) {
  const now = new Date();
  const groups = items.filter((i) => i.channel.kind === "org");
  const dms = items.filter((i) => i.channel.kind === "dm");
  const section = (title: string, list: ChannelItem[]) =>
    list.length > 0 && (
      <div>
        <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</h2>
        <ul className="space-y-1">
          {list.map((i) => (
            <li key={i.key}>
              <Link
                href={`${base}?c=${encodeURIComponent(i.key)}`}
                aria-current={active === i.key ? "page" : undefined}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${active === i.key ? "bg-gold-400/15" : "hover:bg-slate-800/60"}`}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-sm" aria-hidden>
                  {i.channel.kind === "org" ? "👥" : i.title.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${i.unread ? "font-bold text-white" : "font-semibold text-slate-200"}`}>{i.title}</span>
                  <span className="block truncate text-xs text-slate-400">{i.lastAt ? `${i.subtitle} · ${ago(i.lastAt, now)}` : i.subtitle}</span>
                </span>
                {i.unread > 0 && (
                  <span className="rounded-full bg-gold-400 px-2 text-xs font-bold leading-5 text-slate-950" aria-label={`${i.unread} unread`}>
                    {i.unread > 99 ? "99+" : i.unread}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <nav aria-label="Conversations" className="space-y-5">
      {section("Groups", groups)}
      {section("Direct messages", dms)}
    </nav>
  );
}
