import Link from "next/link";
import { NavLink } from "@/components/NavLink";
import { Wordmark } from "@/components/Wordmark";

/**
 * App navigation frame: Dashboard (all properties combined), Board (tasks
 * and rent at a glance), Properties (one at a time), Stocks (brokerage
 * accounts, kept apart from the property money), Settings. Sidebar on
 * desktop, bottom tab bar on mobile.
 */

export type NavKey = "dashboard" | "board" | "requests" | "properties" | "stocks" | "people" | "settings";

const ITEMS: { key: NavKey; href: string; label: string; icon: string }[] = [
  { key: "dashboard", href: "/", label: "Dashboard", icon: "📊" },
  { key: "board", href: "/board", label: "Board", icon: "📋" },
  { key: "requests", href: "/tickets", label: "Requests", icon: "📨" },
  { key: "properties", href: "/properties", label: "Properties", icon: "🏠" },
  { key: "stocks", href: "/stocks", label: "Stocks", icon: "📈" },
  { key: "people", href: "/people", label: "People", icon: "👥" },
  { key: "settings", href: "/settings", label: "Settings", icon: "⚙️" },
];

/**
 * The frame itself, usable from client components too (error screens).
 * Pages use OwnerAwareShell's AppShell, which adds People for the owner.
 */
export function AppShellFrame({
  active,
  showPeople = false,
  inboxCount = 0,
  children,
}: {
  active: NavKey;
  /** Owner-only items: Requests and People. */
  showPeople?: boolean;
  /** Unread requests, shown as a badge on Requests. */
  inboxCount?: number;
  children: React.ReactNode;
}) {
  const items = ITEMS.filter((i) => (i.key !== "people" && i.key !== "requests") || showPeople);
  // Seven tabs don't fit a phone: People lives under Settings there.
  const mobileItems = items.filter((i) => i.key !== "people");
  const badge = (key: NavKey, cls: string) =>
    key === "requests" && inboxCount > 0 ? (
      <span className={`rounded-full bg-red-500 px-1.5 text-[10px] font-bold leading-4 text-white ${cls}`} aria-label={`${inboxCount} unread`}>
        {inboxCount > 99 ? "99+" : inboxCount}
      </span>
    ) : null;
  return (
    <div className="min-h-screen bg-slate-950">
      {/* Hidden until focused: lets keyboard users jump the nav. */}
      <a href="#main" className="skip-link">
        Skip to your numbers
      </a>
      {/* Desktop sidebar */}
      <aside
        aria-label="Main navigation"
        className="fixed inset-y-0 left-0 z-40 hidden w-52 flex-col border-r border-slate-800 bg-slate-900/60 p-4 md:flex"
      >
        <Link href="/" className="px-2 text-xl">
          <Wordmark />
        </Link>
        <nav className="mt-8 flex flex-col gap-1">
          {items.map((item) => (
            <NavLink
              key={item.key}
              href={item.href}
              active={active === item.key}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                active === item.key
                  ? "bg-gold-400/15 text-gold-300"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <span aria-hidden>{item.icon}</span>
              {item.label}
              {badge(item.key, "ml-auto")}
            </NavLink>
          ))}
        </nav>
      </aside>

      {/* Mobile top brand strip */}
      <header className="border-b border-slate-800 py-3 text-center md:hidden">
        <Link href="/" className="text-lg">
          <Wordmark />
        </Link>
      </header>

      {/* Content */}
      <main id="main" className="pb-24 md:pb-10 md:pl-52">
        {children}
      </main>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Main navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-800 bg-slate-900/95 backdrop-blur md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {mobileItems.map((item) => (
          <NavLink
            key={item.key}
            href={item.href}
            active={active === item.key}
            className={`relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-semibold transition ${
              active === item.key ? "text-gold-300" : "text-slate-400"
            }`}
          >
            <span className="text-lg" aria-hidden>
              {item.icon}
            </span>
            {badge(item.key, "absolute left-1/2 top-1 ml-2")}
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
