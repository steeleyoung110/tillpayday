/**
 * Outgoing email. Uses Resend's HTTP API when RESEND_API_KEY is set, otherwise
 * logs the message to the server console (development, previews, or before
 * email is set up) so nothing fails just because email isn't configured.
 * Never throws: an alert that can't be sent must not break the action that
 * triggered it.
 */
export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type SendResult = { status: "sent"; id: string | null } | { status: "logged" } | { status: "failed"; error: string };

export const DEFAULT_FROM = "Lodgebook <onboarding@resend.dev>";

export async function sendEmail(
  msg: OutgoingEmail,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    console.info(`[lodgebook email → console] to=${msg.to} subject=${JSON.stringify(msg.subject)}\n${msg.text}`);
    return { status: "logged" };
  }
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.LODGEBOOK_EMAIL_FROM?.trim() || DEFAULT_FROM,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      console.error(`[lodgebook email] Resend ${res.status}: ${detail}`);
      return { status: "failed", error: `HTTP ${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as { id?: string } | null;
    return { status: "sent", id: data?.id ?? null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[lodgebook email] ${error}`);
    return { status: "failed", error };
  }
}
