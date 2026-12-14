"use client";

/**
 * Pick photos or videos, preview them, and upload them straight from the
 * browser into the private media bucket (big videos never pass through our
 * server). Storage rules decide whether the upload is allowed.
 */
import { useEffect, useRef, useState } from "react";
import { MEDIA_ACCEPT, MEDIA_BUCKET, checkFiles, mediaPath, mediaType, type Attachment } from "@/lib/media";
import { createClient } from "@/lib/supabase/client";

export interface Picked {
  id: string;
  file: File;
  url: string;
}

export function useMediaPicker() {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const add = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const problem = checkFiles(files, picked.length);
    setError(problem);
    if (problem) return;
    const next = files.map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { id: crypto.randomUUID(), file, url };
    });
    setPicked((p) => [...p, ...next]);
  };
  const remove = (id: string) => setPicked((p) => p.filter((x) => x.id !== id));
  const clear = () => {
    setPicked([]);
    setError(null);
  };

  /** Upload everything into `folder`. Returns the attachments, or null (with `error` set). */
  const upload = async (folder: string): Promise<Attachment[] | null> => {
    const supabase = createClient();
    const done: Attachment[] = [];
    for (const [i, p] of picked.entries()) {
      setProgress(picked.length > 1 ? `Uploading ${i + 1} of ${picked.length}…` : "Uploading…");
      const path = mediaPath(folder, p.id, p.file.type);
      const { error: err } = await supabase.storage.from(MEDIA_BUCKET).upload(path, p.file, { contentType: p.file.type, upsert: false });
      if (err) {
        // Leave nothing half-sent behind.
        if (done.length) await supabase.storage.from(MEDIA_BUCKET).remove(done.map((d) => d.path));
        setProgress(null);
        setError(`"${p.file.name}" didn't upload: ${err.message}`);
        return null;
      }
      done.push({ path, kind: mediaType(p.file.type)!.kind, name: p.file.name.slice(0, 120), size: p.file.size, mime: p.file.type });
    }
    setProgress(null);
    return done;
  };

  return { picked, error, setError, progress, add, remove, clear, upload };
}

export type MediaPickerState = ReturnType<typeof useMediaPicker>;

/** The 📎 button. */
export function AttachButton({ state, disabled, label = "Add photos or videos" }: { state: MediaPickerState; disabled?: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={MEDIA_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          state.add(e.target.files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        aria-label={label}
        title={label}
        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-lg transition hover:border-slate-500 disabled:opacity-50"
      >
        📎
      </button>
    </>
  );
}

/** Thumbnails of what's about to be sent, each removable, plus any problem. */
export function PickedPreview({ state }: { state: MediaPickerState }) {
  if (!state.picked.length && !state.error && !state.progress) return null;
  return (
    <div className="space-y-2">
      {state.picked.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Attached">
          {state.picked.map((p) => (
            <li key={p.id} className="relative h-16 w-16 overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
              {p.file.type.startsWith("video/") ? (
                <video src={p.url} muted playsInline className="h-full w-full object-cover" aria-label={p.file.name} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.url} alt={p.file.name} className="h-full w-full object-cover" />
              )}
              {p.file.type.startsWith("video/") && <span className="absolute bottom-0.5 left-1 text-xs" aria-hidden>▶</span>}
              <button
                type="button"
                onClick={() => state.remove(p.id)}
                aria-label={`Remove ${p.file.name}`}
                className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-950/80 text-xs text-white"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.progress && <p className="text-xs text-slate-300" aria-live="polite">{state.progress}</p>}
      {state.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
    </div>
  );
}
