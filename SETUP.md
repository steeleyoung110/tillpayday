# Lodgebook — production setup checklist

Everything the app's code is already wired for, but that needs an account
owner (you, Steele) to configure. Each item is independent; the app degrades
gracefully without it.

## 1. Recap + nudge emails (Resend)

- Create a free account at https://resend.com → API Keys → create key.
- Vercel → tillpayday → Settings → Environment Variables → add
  `RESEND_API_KEY` (Production). Optionally `RESEND_FROM` once you verify a
  domain; until then the shared `onboarding@resend.dev` sender is used.
- Without the key, every email is logged to the server console instead —
  nothing breaks, nothing sends.

## 2. Daily nudge cron

- The cron schedule is already in `vercel.json` (daily 13:00 UTC → /api/nudges).
- Vercel → Settings → Environment Variables → add:
  - `CRON_SECRET` — any long random string; Vercel automatically sends it as
    the Authorization header on cron invocations.
  - `SUPABASE_SERVICE_ROLE_KEY` — Supabase dashboard → Project Settings →
    API keys. **Server-side secret. Never expose it to the browser or commit
    it.**
- Until both are set, /api/nudges answers 503 "unconfigured" and does nothing.

## 3. Push notifications (VAPID)

- Keys are already generated and working locally (see `.env.local`). For
  production, copy these three into Vercel → Environment Variables:
  - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
  - `VAPID_PRIVATE_KEY` (server secret — never expose)
  - `VAPID_SUBJECT` (a mailto: contact)
- Users opt in per device at Settings → Notifications (needs the installed
  PWA / production site; there's a "send a test" button to prove the pipe).
- The daily cron (/api/nudges) pushes before it emails.

## 4. Claude features: honest recap + Statement Drop

- The Budget page's "Your honest recap" card sends your aggregate numbers to
  Claude and returns a no-fluff plain-English recap. It needs an Anthropic
  API key: https://platform.claude.com → API keys.
- Vercel → Environment Variables → add `ANTHROPIC_API_KEY` (server secret).
- Cost is per use, typically a few cents per recap. Without the key, the
  card and the /api/recap route stay hidden/disabled.
- The same key powers **Statement Drop** (Settings → Your data): upload a
  PDF card statement or paycheck stub and Claude extracts the transactions,
  pre-sorted into buckets, with a review step before anything saves.
  Statements pass through Anthropic's API under its 30-day retention terms.

## 4b. Google sign-in — CURRENTLY HIDDEN

The button is switched off in `src/lib/features.ts`
(`GOOGLE_SIGN_IN_ENABLED = false`), because without the steps below it led
testers into a flow that couldn't complete. Everything behind it — the server
action, the `/auth/callback` route, the `/legal-accept` step — is still in
place. **Do these steps first, then flip that constant to `true`.**

- Google Cloud Console → create OAuth 2.0 Client ID (web application).
  - Authorized redirect URI: `https://wjmqerdbojuudlxggtwm.supabase.co/auth/v1/callback`
- Supabase dashboard → Authentication → Providers → Google → paste client ID
  + secret, enable.
- The legal acknowledgment is already handled: OAuth signups get routed
  through `/legal-accept` exactly once (email signups tick the box at sign-up).

## 5. Legal contact email

- `src/app/legal/page.tsx` still contains the literal “[contact email]”
  placeholder. Replace it with a real address (e.g. a dedicated
  tillpayday@… inbox) before sharing the app beyond coworkers.

## 6. Supabase auth hardening

- Supabase dashboard → Authentication → Settings:
  - Enable **leaked password protection** (checks candidates against
    HaveIBeenPwned).
  - Consider lowering OTP/session lifetimes to taste.

## 7. Nice-to-haves already wired

- CSV export: `/api/export?table=…` (Settings page has download chips).
- CSV import: Settings → Your data → Import spending from a CSV.
- PWA install: Settings → “Put it on your phone.”

## Lodgebook members & invites (Phase 13B)

Sign-up is invite-only: the database refuses any new account without a live
invite. You add people on **People** (owner only); they get Supabase's
confirmation email, click it, choose a password on `/welcome`, and land in
their portal. Four Supabase dashboard settings make that smooth:

1. **Email delivery — required to invite anyone outside your Supabase team.**
   Supabase's built-in sender only delivers to your own team's addresses and
   a handful per hour. Authentication → Emails → SMTP Settings → connect a
   provider (Resend's free plan works: host `smtp.resend.com`, port 465,
   user `resend`, password = a Resend API key; sender e.g.
   `Lodgebook <noreply@your-domain>` once the domain is verified in Resend).
2. **Redirect URLs** — Authentication → URL Configuration → add
   `https://tillpayday.vercel.app/welcome` (and the new domain's `/welcome`
   when it moves; also set Site URL to the new domain). Without it, links
   fall back to the site root and the app forwards them to /welcome anyway —
   this just skips a hop.
3. **Email wording** — Authentication → Emails → Templates → "Confirm
   signup". Suggested:
   - Subject: `You're invited to Lodgebook`
   - Body: `<h2>You're invited to Lodgebook</h2><p>Steele has added you to
     Lodgebook. Tap below to finish setting up your account and choose a
     password.</p><p><a href="{{ .ConfirmationURL }}">Set up my account</a></p>`
   "Reset password" can say: `Tap below to choose a new Lodgebook password.`
4. **Leaked-password protection** — Authentication → Providers → Email →
   turn on "Prevent use of leaked passwords" (flagged by Supabase's security
   advisor).

Creating users by hand in the Supabase dashboard is refused by the same
gate (no invite code) — use People instead.

Test accounts for the RLS suites are seeded by
`supabase/seed/rls_role_users.sql` (tenant/board/committee, association
`rls-probe`) and hidden on the People page.
