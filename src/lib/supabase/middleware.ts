import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL, isSupabaseConfigured } from "./config";
import { ROLE_HEADER, isPublicPath, isRole, redirectFor, type Role } from "@/lib/roles";

/**
 * Refreshes the Supabase auth session on every request and gates protected
 * routes. Unauthenticated users are sent to /login; the /login and /auth routes
 * stay public. If Supabase keys are not configured yet, we let every request
 * through so the app can show its setup screen instead of redirect-looping.
 */
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  if (!isSupabaseConfigured()) {
    return supabaseResponse;
  }

  const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  // IMPORTANT: getUser() must be called to refresh the token. Do not add code
  // between createServerClient and this call.
  //
  // This can hang or fail when the stored refresh token is stale — a session
  // left open overnight, or one rotated out from under this browser. Left
  // unguarded the request stalls, and with a loading skeleton on every route
  // that stall looks exactly like "still loading" forever. Bound it, and
  // treat any failure as simply signed out.
  let user: Awaited<ReturnType<typeof supabase.auth.getUser>>["data"]["user"] = null;
  let sessionBroken = false;
  try {
    const result = await Promise.race([
      supabase.auth.getUser(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("auth-timeout")), 5000),
      ),
    ]);
    user = result.data.user;
    if (result.error) sessionBroken = true;
  } catch {
    sessionBroken = true;
  }

  const path = request.nextUrl.pathname;
  const isPublic = isPublicPath(path);

  const clearAuthCookies = (res: NextResponse) => {
    for (const c of request.cookies.getAll()) {
      if (c.name.startsWith("sb-") && c.name.includes("-auth-token")) {
        res.cookies.delete(c.name);
      }
    }
  };

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    const redirect = NextResponse.redirect(url);
    // A dead session's cookies would fail the same way on every subsequent
    // request, so clear them on the way out. Otherwise the user bounces
    // between a skeleton and the login page with no way to recover but
    // clearing site data by hand.
    if (sessionBroken) clearAuthCookies(redirect);
    return redirect;
  }

  // Role-aware shell (13B). RLS is the real wall; this keeps portal roles
  // from ever landing on the owner's screens, even as empty shells.
  let role: Role | null = null;
  if (user) {
    const { data: roleRow } = await supabase
      .from("user_roles")
      .select("role, disabled_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (roleRow?.disabled_at) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = `?error=${encodeURIComponent("Your Lodgebook access has been removed.")}`;
      const out = NextResponse.redirect(url);
      clearAuthCookies(out);
      return out;
    }
    role = isRole(roleRow?.role) ? roleRow.role : null;

    const target = redirectFor(role, path);
    if (target && target !== path) {
      const url = request.nextUrl.clone();
      url.pathname = target;
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  // Hand the role to server components on the forwarded request. Always
  // overwrite: whatever the browser sent under this name is discarded.
  request.headers.set(ROLE_HEADER, role ?? "");
  const forwarded = NextResponse.next({ request });
  for (const c of supabaseResponse.cookies.getAll()) forwarded.cookies.set(c);
  return forwarded;
}
