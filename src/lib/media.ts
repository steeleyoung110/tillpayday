/**
 * Photos and videos on requests and in chat. Files go to the private
 * `lodgebook-media` bucket under a path that names what they belong to;
 * storage RLS (0050) reads that path to decide who may see or upload.
 */
import type { Channel } from "@/lib/chat";

export const MEDIA_BUCKET = "lodgebook-media";
export const MEDIA_MAX_BYTES = 50 * 1024 * 1024;
export const MEDIA_MAX_FILES = 10;

const TYPES: Record<string, { kind: Attachment["kind"]; ext: string }> = {
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/png": { kind: "image", ext: "png" },
  "image/webp": { kind: "image", ext: "webp" },
  "image/gif": { kind: "image", ext: "gif" },
  "image/heic": { kind: "image", ext: "heic" },
  "image/heif": { kind: "image", ext: "heif" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/quicktime": { kind: "video", ext: "mov" },
  "video/webm": { kind: "video", ext: "webm" },
};
export const MEDIA_ACCEPT = Object.keys(TYPES).join(",");

export interface Attachment {
  path: string;
  kind: "image" | "video";
  name: string;
  size: number;
  mime: string;
}

export function mediaType(mime: string): { kind: Attachment["kind"]; ext: string } | null {
  return TYPES[mime.toLowerCase()] ?? null;
}

/** Check picked files before uploading. Returns a plain-language problem, or null. */
export function checkFiles(files: { name: string; type: string; size: number }[], already = 0): string | null {
  if (files.length + already > MEDIA_MAX_FILES) return `Up to ${MEDIA_MAX_FILES} photos or videos at a time.`;
  for (const f of files) {
    if (!mediaType(f.type)) return `"${f.name}" isn't a photo or video we can show (use JPG, PNG, HEIC, MP4 or MOV).`;
    if (f.size > MEDIA_MAX_BYTES) return `"${f.name}" is ${Math.ceil(f.size / 1024 / 1024)} MB. The limit is 50 MB per file.`;
    if (f.size === 0) return `"${f.name}" is empty.`;
  }
  return null;
}

/** Folder a file goes in, per what it's attached to (always ends with "/"). */
export function chatFolder(c: Channel, uploader: string): string {
  return c.kind === "org" ? `c/org/${c.org}/${uploader}/` : `c/dm/${c.member}/${uploader}/`;
}
export function ticketFolder(ticketId: string, uploader: string): string {
  return `t/${ticketId}/${uploader}/`;
}

/** A fresh, safe object path (random id + extension from the type, never the user's filename). */
export function mediaPath(folder: string, id: string, mime: string): string {
  const t = mediaType(mime);
  if (!t) throw new Error(`Unsupported type ${mime}`);
  return `${folder}${id.toLowerCase().replace(/[^a-z0-9-]/g, "")}.${t.ext}`;
}

const PATH_RE = /^[a-z0-9/._-]+$/;

/** Validate an attachments list from the client (the database checks again). */
export function parseAttachments(raw: unknown, folder: string): { ok: true; value: Attachment[] } | { ok: false; error: string } {
  if (raw == null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "Attachments must be a list." };
  if (raw.length > MEDIA_MAX_FILES) return { ok: false, error: `Up to ${MEDIA_MAX_FILES} photos or videos at a time.` };
  const out: Attachment[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object") return { ok: false, error: "That attachment doesn't belong here." };
    const { path, kind, name, size, mime } = a as Record<string, unknown>;
    if (typeof path !== "string" || !PATH_RE.test(path) || path.length > 300 || !path.startsWith(folder) || path.includes(".."))
      return { ok: false, error: "That attachment doesn't belong here." };
    if (kind !== "image" && kind !== "video") return { ok: false, error: "That attachment doesn't belong here." };
    out.push({
      path,
      kind,
      name: typeof name === "string" ? name.slice(0, 120) : "",
      size: typeof size === "number" && size >= 0 ? Math.round(size) : 0,
      mime: typeof mime === "string" ? mime.slice(0, 60) : "",
    });
  }
  return { ok: true, value: out };
}

/** Stored attachments read back from a row (tolerant: drops anything malformed). */
export function readAttachments(raw: unknown): Attachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((a): a is Attachment => !!a && typeof a === "object" && typeof a.path === "string" && (a.kind === "image" || a.kind === "video"));
}

/** "2 photos and a video" — for previews, emails and screen readers. */
export function describeAttachments(list: Pick<Attachment, "kind">[]): string {
  const photos = list.filter((a) => a.kind === "image").length;
  const videos = list.length - photos;
  const part = (n: number, one: string, many: string) => (n === 0 ? "" : n === 1 ? `a ${one}` : `${n} ${many}`);
  return [part(photos, "photo", "photos"), part(videos, "video", "videos")].filter(Boolean).join(" and ");
}
