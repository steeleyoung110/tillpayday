"use client";

/**
 * Where setup and password-reset emails land. The link signs the person in
 * one of two ways, depending on how Supabase's email template is set up:
 *  - via /auth/confirm (token_hash), which sets the session cookie and sends
 *    them here, or
 *  - straight here with the session in the URL fragment (#access_token=…),
 *    which only the browser can read — so this page adopts it.
 * Then they pick a password (and their name) and go to their home screen.
 */
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Wordmark } from "@/components/Wordmark";

type Phase = "loading" | "ready" | "no-session" | "saving" | "done";

const INPUT =
  "w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white outline-none focus:border-emerald-400";

export default function WelcomePage() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const linkError = hash.get("error_description");
      if (linkError) {
        setError(linkError.replace(/\+/g, " "));
      }
      const access_token = hash.get("access_token");
      const refresh_token = hash.get("refresh_token");
      if (access_token && refresh_token) {
        const { error: e } = await supabase.auth.setSession({ access_token, refresh_token });
        if (e) setError(e.message);
        // Don't leave tokens sitting in the address bar or history.
        window.history.replaceState(null, "", "/welcome");
      }
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        setPhase("no-session");
        return;
      }
      setEmail(data.user.email ?? "");
      setName((data.user.user_metadata?.full_name as string | undefined) ?? "");
      setPhase("ready");
    })();
  }, []);

  async function save(form: FormData) {
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm) return setError("Those passwords don't match.");
    setError(null);
    setPhase("saving");
    const supabase = createClient();
    const fullName = String(form.get("name") ?? "").trim().slice(0, 80);
    const { error: e } = await supabase.auth.updateUser({
      password,
      data: fullName ? { full_name: fullName } : undefined,
    });
    if (e) {
      setError(e.message);
      setPhase("ready");
      return;
    }
    setPhase("done");
    // The proxy sends each role to its own home from "/".
    window.location.replace("/");
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-3xl">
            <Wordmark />
          </h1>
          <p className="mt-2 text-sm text-slate-400">Set up your account</p>
        </div>

        {error && (
          <p role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
            {error}
          </p>
        )}

        {phase === "loading" && <p className="text-center text-sm text-slate-400">Signing you in…</p>}

        {phase === "no-session" && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-300">
            <p>This link has expired or was already used.</p>
            <p className="mt-2">
              Ask whoever invited you to resend it, or{" "}
              <a href="/login?forgot=1" className="text-emerald-300 hover:text-emerald-200">
                get a new password link
              </a>
              .
            </p>
          </div>
        )}

        {(phase === "ready" || phase === "saving" || phase === "done") && (
          <form action={save} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <p className="text-sm text-slate-300">{`Signed in as ${email}`}</p>
            <div>
              <label htmlFor="w-name" className="mb-1 block text-sm text-slate-300">Your name</label>
              <input id="w-name" name="name" type="text" autoComplete="name" defaultValue={name} className={INPUT} />
            </div>
            <div>
              <label htmlFor="w-pw" className="mb-1 block text-sm text-slate-300">Choose a password</label>
              <input id="w-pw" name="password" type="password" required minLength={8} autoComplete="new-password" className={INPUT} />
            </div>
            <div>
              <label htmlFor="w-pw2" className="mb-1 block text-sm text-slate-300">Type it again</label>
              <input id="w-pw2" name="confirm" type="password" required minLength={8} autoComplete="new-password" className={INPUT} />
            </div>
            <button type="submit" disabled={phase !== "ready"}
              className="w-full rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60">
              {phase === "ready" ? "Save and continue" : "Saving…"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
