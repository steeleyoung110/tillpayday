"use client";

/**
 * Shows attached photos and videos. Links are short-lived signed URLs made
 * with the viewer's own session, so storage rules decide what they can open.
 */
import { useEffect, useState } from "react";
import { MEDIA_BUCKET, describeAttachments, type Attachment } from "@/lib/media";
import { createClient } from "@/lib/supabase/client";

const TTL = 60 * 60;
const cache = new Map<string, { url: string; until: number }>();

async function signAll(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const need = paths.filter((p) => {
    const c = cache.get(p);
    if (c && c.until > now) {
      out[p] = c.url;
      return false;
    }
    return true;
  });
  if (need.length) {
    const { data } = await createClient().storage.from(MEDIA_BUCKET).createSignedUrls(need, TTL);
    for (const d of data ?? []) {
      if (d.signedUrl && d.path) {
        cache.set(d.path, { url: d.signedUrl, until: now + (TTL - 120) * 1000 });
        out[d.path] = d.signedUrl;
      }
    }
  }
  return out;
}

export function MediaGallery({ items, align = "start" }: { items: Attachment[]; align?: "start" | "end" }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = items.map((i) => i.path).join("|");
  useEffect(() => {
    if (!key) return;
    let live = true;
    void signAll(key.split("|")).then((u) => live && setUrls(u));
    return () => {
      live = false;
    };
  }, [key]);
  if (!items.length) return null;
  const one = items.length === 1;
  return (
    <ul className={`flex max-w-[85%] flex-wrap gap-1.5 ${align === "end" ? "ml-auto justify-end" : ""}`} aria-label={describeAttachments(items)}>
      {items.map((a) => {
        const url = urls[a.path];
        const box = one ? "max-h-72 w-64 max-w-full" : "h-28 w-28";
        return (
          <li key={a.path} className={`overflow-hidden rounded-xl border border-slate-700 bg-slate-900 ${box}`}>
            {!url ? (
              <div className={`flex items-center justify-center text-xs text-slate-500 ${one ? "h-40" : "h-full"}`}>{a.kind === "video" ? "Video…" : "Photo…"}</div>
            ) : a.kind === "video" ? (
              <video src={url} controls playsInline preload="metadata" className={`block w-full ${one ? "max-h-72" : "h-full object-cover"}`} aria-label={a.name || "Video"} />
            ) : (
              <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${a.name || "photo"} full size`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={a.name || "Photo"} loading="lazy" className={`block w-full ${one ? "max-h-72 object-contain" : "h-full object-cover"}`} />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
