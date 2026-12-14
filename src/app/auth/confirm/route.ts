import { type EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Handles the link in Supabase's confirmation emails (sign-up, magic link,
 * password recovery). Verifies the token, then sends the user to the app.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  if (token_hash && type) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash });
    if (!error) {
      // Invite set-up and password resets both end with choosing a password.
      const toWelcome = type === "signup" || type === "invite" || type === "recovery" || type === "email";
      return NextResponse.redirect(new URL(toWelcome ? "/welcome" : "/", request.url));
    }
  }

  return NextResponse.redirect(
    new URL("/login?error=Could+not+verify+email+link", request.url),
  );
}
