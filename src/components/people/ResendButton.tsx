"use client";

import { useTransition } from "react";
import { resendSetupEmail } from "@/app/peopleActions";
import { showToast } from "@/components/InstantAction";

/** Re-sends the setup email and says honestly whether it went. */
export function ResendButton({ email }: { email: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await resendSetupEmail(email);
          showToast(r.message);
        })
      }
      className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 disabled:opacity-60"
    >
      {pending ? "Sending…" : "Resend email"}
    </button>
  );
}
