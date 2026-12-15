/**
 * Overwatch: one ranked list of everything that needs the owner's eyes,
 * gathered from every corner of Lodgebook — messages, requests, the ops
 * board, rent, and leases. Pure: the page loads the data, this decides what
 * matters and in what order.
 */
import { CATEGORY_LABELS, deadlineState, prettyDate, whenLabel, type Deadline } from "@/lib/deadlines";
import { diffDays } from "@/lib/ops/board";

export type AlertTone = "red" | "amber" | "gold" | "teal";
export type AlertKind = "message" | "repair" | "request" | "task" | "rent" | "lease" | "deadline";

export interface Alert {
  id: string;
  kind: AlertKind;
  tone: AlertTone;
  title: string;
  detail: string;
  href: string;
  /** For ordering within a tone: newer/older-overdue first. */
  at: string;
}

export interface ChatInput {
  key: string;
  title: string;
  group: boolean;
  unread: number;
  lastAt: string | null;
}
export interface TicketInput {
  id: string;
  title: string;
  category: string;
  urgency: string;
  status: string;
  author_name: string;
  last_activity_at: string;
  /** Has news the owner hasn't opened. */
  unread: boolean;
}
export interface TaskInput {
  id: string;
  title: string;
  due_date: string | null;
  done_at: string | null;
  where: string;
  sectionId: string;
}
export interface RentInput {
  leaseId: string;
  propertyId: string;
  property: string;
  tenant: string | null;
  owed: number;
  label: string;
}
export interface LeaseEndInput {
  id: string;
  propertyId: string;
  property: string;
  tenant: string | null;
  end: string;
  daysLeft: number;
}

export interface OverwatchInput {
  today: string;
  chats: ChatInput[];
  tickets: TicketInput[];
  tasks: TaskInput[];
  rent: RentInput[];
  leaseEnds: LeaseEndInput[];
  /** Your own tracked deadlines (insurance, licenses, inspections…). */
  deadlines?: Pick<Deadline, "id" | "title" | "category" | "due_date" | "done_at" | "remind_days">[];
  /** Tasks due within this many days count as "due soon". */
  soonDays?: number;
  /** Leases ending within this many days get an alert. */
  leaseWindow?: number;
}

const TONE_RANK: Record<AlertTone, number> = { red: 0, amber: 1, gold: 2, teal: 3 };
const OPEN = new Set(["open", "in_progress", "waiting"]);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildAlerts(input: OverwatchInput): Alert[] {
  const { today } = input;
  const soon = input.soonDays ?? 7;
  const window = input.leaseWindow ?? 60;
  const out: Alert[] = [];

  for (const c of input.chats) {
    if (c.unread <= 0) continue;
    out.push({
      id: `chat:${c.key}`,
      kind: "message",
      tone: "gold",
      title: `${plural(c.unread, "new message")} · ${c.title}`,
      detail: c.group ? "Group chat" : "Direct message",
      href: `/chat?c=${encodeURIComponent(c.key)}`,
      at: c.lastAt ?? "",
    });
  }

  for (const t of input.tickets) {
    if (!OPEN.has(t.status)) continue;
    const repair = t.category === "repair";
    const urgent = t.urgency === "urgent";
    // Urgent open repairs stay up until they're handled; everything else shows while it has news.
    if (!t.unread && !(repair && urgent && t.status === "open")) continue;
    out.push({
      id: `ticket:${t.id}`,
      kind: repair ? "repair" : "request",
      tone: urgent ? "red" : repair ? "amber" : "gold",
      title: `${urgent ? "Urgent " : ""}${repair ? (urgent ? "repair" : "Repair") : "Request"}: ${t.title}`,
      detail: t.unread ? `From ${t.author_name} · new activity` : `From ${t.author_name} · still open`,
      href: `/tickets/${t.id}`,
      at: t.last_activity_at,
    });
  }

  const overdue = input.tasks.filter((t) => !t.done_at && t.due_date && t.due_date < today);
  const dueSoon = input.tasks.filter((t) => !t.done_at && t.due_date && t.due_date >= today && diffDays(today, t.due_date) <= soon);
  for (const t of overdue) {
    const late = diffDays(t.due_date!, today);
    out.push({
      id: `task:${t.id}`,
      kind: "task",
      tone: "red",
      title: `Overdue: ${t.title}`,
      detail: `${t.where} · ${late === 1 ? "1 day late" : `${late} days late`}`,
      href: `/board/${t.sectionId}`,
      at: t.due_date!,
    });
  }
  for (const t of dueSoon) {
    const n = diffDays(today, t.due_date!);
    out.push({
      id: `task:${t.id}`,
      kind: "task",
      tone: "amber",
      title: `Due ${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`}: ${t.title}`,
      detail: t.where,
      href: `/board/${t.sectionId}`,
      at: t.due_date!,
    });
  }

  for (const r of input.rent) {
    if (r.owed <= 0.005) continue;
    out.push({
      id: `rent:${r.leaseId}`,
      kind: "rent",
      tone: "red",
      title: `Rent owed: ${money.format(r.owed)} · ${r.property}`,
      detail: `${r.tenant ?? "Tenant"} · ${r.label}`,
      href: `/properties/${r.propertyId}`,
      // Bigger debts first within red: encode as a sortable string.
      at: String(1e12 - Math.round(r.owed * 100)).padStart(14, "0"),
    });
  }

  for (const l of input.leaseEnds) {
    if (l.daysLeft > window) continue;
    out.push({
      id: `lease:${l.id}`,
      kind: "lease",
      tone: l.daysLeft < 0 ? "red" : l.daysLeft <= 30 ? "amber" : "teal",
      title: l.daysLeft < 0 ? `Lease ended ${-l.daysLeft} days ago · ${l.property}` : `Lease ends ${l.daysLeft === 0 ? "today" : `in ${l.daysLeft} days`} · ${l.property}`,
      detail: `${l.tenant ?? "Tenant"} · ends ${l.end}`,
      href: `/properties/${l.propertyId}`,
      at: l.end,
    });
  }

  for (const d of input.deadlines ?? []) {
    const { state, days } = deadlineState(d, today);
    if (state === "done" || state === "later") continue;
    const cat = CATEGORY_LABELS[d.category] ?? CATEGORY_LABELS.other;
    out.push({
      id: `deadline:${d.id}`,
      kind: "deadline",
      tone: state === "overdue" ? "red" : state === "warning" ? "teal" : "amber",
      title: `${state === "overdue" ? "Overdue" : state === "today" ? "Due today" : `${cat.label} due`}: ${d.title}`,
      detail: `${cat.icon} ${whenLabel(days)} · ${prettyDate(d.due_date)}`,
      href: "/deadlines",
      at: d.due_date,
    });
  }

  return out.sort((a, b) => {
    const t = TONE_RANK[a.tone] - TONE_RANK[b.tone];
    if (t) return t;
    // Tasks, leases, deadlines and rent: earliest/biggest first (ascending). Messages and requests: newest first.
    const ascKinds = new Set<AlertKind>(["task", "lease", "rent", "deadline"]);
    const asc = ascKinds.has(a.kind);
    const bAsc = ascKinds.has(b.kind);
    if (asc && bAsc) return a.at.localeCompare(b.at);
    if (!asc && !bAsc) return b.at.localeCompare(a.at);
    return asc ? 1 : -1;
  });
}

export interface Pulse {
  unreadMessages: number;
  openRequests: number;
  openRepairs: number;
  urgentRepairs: number;
  overdueTasks: number;
  dueSoonTasks: number;
  rentOwed: number;
}

export function pulse(input: OverwatchInput): Pulse {
  const soon = input.soonDays ?? 7;
  const open = input.tickets.filter((t) => OPEN.has(t.status));
  const repairs = open.filter((t) => t.category === "repair");
  const live = input.tasks.filter((t) => !t.done_at && t.due_date);
  return {
    unreadMessages: input.chats.reduce((n, c) => n + Math.max(0, c.unread), 0),
    openRequests: open.length,
    openRepairs: repairs.length,
    urgentRepairs: repairs.filter((t) => t.urgency === "urgent").length,
    overdueTasks: live.filter((t) => t.due_date! < input.today).length,
    dueSoonTasks: live.filter((t) => t.due_date! >= input.today && diffDays(input.today, t.due_date!) <= soon).length,
    rentOwed: input.rent.reduce((n, r) => n + Math.max(0, r.owed), 0),
  };
}
