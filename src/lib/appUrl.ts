/**
 * The app's public base URL. Set NEXT_PUBLIC_APP_URL (e.g.
 * https://lodgebook.app) and every absolute link — auth redirects, email
 * links — follows it, so a domain move is one env edit. Unset, we fall back to
 * the origin the request came in on (the pre-Lodgebook behavior).
 */
export function appUrl(fallbackOrigin?: string | null): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const base = configured || fallbackOrigin || "http://localhost:3000";
  return base.replace(/\/+$/, "");
}
