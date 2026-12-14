"use client";

/**
 * One conversation: messages, live updates, and the composer. Live updates
 * come over Supabase Realtime (RLS applies there too, so nobody receives a
 * message they couldn't read); if the live connection isn't up, it polls.
 * Render with key={channelKey} so switching conversations starts fresh.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { deleteMessage, fetchSince, markRead, sendMessage } from "@/app/chatActions";
import { showToast } from "@/components/InstantAction";
import { MediaGallery } from "@/components/media/MediaGallery";
import { AttachButton, PickedPreview, useMediaPicker } from "@/components/media/MediaPicker";
import { chatFolder, describeAttachments, readAttachments } from "@/lib/media";
import { MESSAGE_MAX, channelColumns, mergeMessages, parseChannel, timeLabel, toViews, type ChatMessage } from "@/lib/chat";
import { createClient } from "@/lib/supabase/client";

const ROLE_TAG: Record<ChatMessage["author_role"], string> = { owner: "Owner", board: "Board", committee: "Committee", tenant: "Tenant" };
const POLL_MS = 8000;

export function ChatRoom({
  channelKey,
  me,
  initial,
  placeholder,
  readOnly = false,
}: {
  channelKey: string;
  me: string;
  initial: ChatMessage[];
  placeholder: string;
  /** Show the history only (a former member's thread). */
  readOnly?: boolean;
}) {
  const media = useMediaPicker();
  const [messages, setMessages] = useState(initial);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [pending, start] = useTransition();
  const bottom = useRef<HTMLDivElement>(null);
  const latest = useRef<string | null>(initial.at(-1)?.created_at ?? null);

  const add = useCallback((incoming: ChatMessage[]) => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const next = mergeMessages(prev, incoming);
      latest.current = next.at(-1)?.created_at ?? latest.current;
      return next;
    });
  }, []);

  // Live updates.
  useEffect(() => {
    const channel = parseChannel(channelKey);
    if (!channel) return;
    const cols = channelColumns(channel);
    const filter = cols.org ? `org=eq.${cols.org}` : `dm_member=eq.${cols.dm_member}`;
    const supabase = createClient();
    let cancelled = false;
    let sub: ReturnType<typeof supabase.channel> | null = null;
    // Join as the signed-in person, not anonymously: Realtime checks RLS
    // with this token, so without it every message would be filtered out.
    void supabase.auth.getSession().then(async ({ data }) => {
      if (cancelled || !data.session) return;
      await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return;
      sub = supabase
        .channel(`chat-${channelKey}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter }, (p) => add([p.new as ChatMessage]))
        .on("postgres_changes", { event: "DELETE", schema: "public", table: "chat_messages" }, (p) => {
          const id = (p.old as { id?: string }).id;
          if (id) setMessages((prev) => prev.filter((m) => m.id !== id));
        })
        .subscribe((status) => setLive(status === "SUBSCRIBED"));
    });
    return () => {
      cancelled = true;
      setLive(false);
      if (sub) void supabase.removeChannel(sub);
    };
  }, [channelKey, add]);

  // Fallback polling while the live connection is down (and a slow safety net when it's up).
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void fetchSince(channelKey, latest.current).then(add);
    }, live ? POLL_MS * 4 : POLL_MS);
    return () => clearInterval(t);
  }, [channelKey, live, add]);

  // Keep the newest in view and mark the conversation read.
  const count = messages.length;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
    if (document.visibilityState === "visible") void markRead(channelKey);
  }, [count, channelKey]);

  const send = () => {
    const body = draft.trim();
    if ((!body && !media.picked.length) || pending) return;
    const channel = parseChannel(channelKey);
    if (!channel) return;
    setError(null);
    start(async () => {
      let attachments: Awaited<ReturnType<typeof media.upload>> = [];
      if (media.picked.length) {
        attachments = await media.upload(chatFolder(channel, me));
        if (!attachments) return;
      }
      const res = await sendMessage(channelKey, body, attachments);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDraft("");
      media.clear();
      add([res.message]);
      showToast(res.message.body ? "Message sent" : `Sent ${describeAttachments(attachments)}`, () => {
        void deleteMessage(res.message.id).then((ok) => {
          if (ok) {
            setMessages((prev) => prev.filter((m) => m.id !== res.message.id));
            setDraft(res.message.body);
          }
        });
      });
    });
  };

  const views = toViews(messages, new Date());

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-1 overflow-y-auto px-1 py-3" aria-live="polite" aria-label="Messages">
        {views.length === 0 && (
          <p className="mx-auto mt-10 max-w-xs text-center text-sm text-slate-400">No messages yet. Say hello below.</p>
        )}
        {views.map((m) => {
          const mine = m.author_id === me;
          return (
            <div key={m.id}>
              {m.dayLabel && (
                <p className="my-3 text-center text-xs font-semibold uppercase tracking-wide text-slate-500">{m.dayLabel}</p>
              )}
              <div className={`flex flex-col ${mine ? "items-end" : "items-start"} ${m.showAuthor ? "mt-3" : ""}`}>
                {m.showAuthor && (
                  <p className="mb-1 px-1 text-xs text-slate-400">
                    {mine ? `You · ${timeLabel(m.created_at)}` : `${m.author_name} · ${ROLE_TAG[m.author_role]} · ${timeLabel(m.created_at)}`}
                  </p>
                )}
                {readAttachments(m.attachments).length > 0 && (
                  <div className="mb-1 w-full">
                    <MediaGallery items={readAttachments(m.attachments)} align={mine ? "end" : "start"} />
                  </div>
                )}
                {m.body && (
                  <p
                    className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[15px] leading-snug ${
                      mine ? "rounded-br-md bg-emerald-600 text-white" : m.author_role === "owner" ? "rounded-bl-md bg-gold-400/15 text-cream ring-1 ring-gold-400/30" : "rounded-bl-md bg-slate-800 text-slate-100"
                    }`}
                  >
                    {m.body}
                  </p>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>

      {readOnly ? (
        <p className="border-t border-slate-800 pt-3 text-center text-sm text-slate-400">This person is no longer a member. You can read the history but not reply.</p>
      ) : (
      <form
        className="sticky bottom-0 border-t border-slate-800 bg-slate-950 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {error && <p className="mb-2 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="mb-2">
          <PickedPreview state={media} />
        </div>
        <div className="flex items-end gap-2">
          <AttachButton state={media} disabled={pending} />
          <label className="sr-only" htmlFor="chat-draft">Message</label>
          <textarea
            id="chat-draft"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            maxLength={MESSAGE_MAX}
            placeholder={placeholder}
            className="max-h-40 min-h-[44px] flex-1 resize-none rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-[15px] text-white outline-none placeholder:text-slate-500 focus:border-emerald-400"
          />
          <button
            type="submit"
            disabled={pending || (!draft.trim() && !media.picked.length)}
            className="min-h-[44px] rounded-xl bg-emerald-500 px-4 font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {pending ? (media.progress ? "⏳" : "…") : "Send"}
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-500">{live ? "● Live" : "Updating every few seconds"}{" · Enter to send, Shift+Enter for a new line"}</p>
      </form>
      )}
    </div>
  );
}
