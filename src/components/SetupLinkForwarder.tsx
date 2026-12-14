"use client";

import { useEffect } from "react";

/**
 * If Supabase's redirect allow-list doesn't include /welcome yet, setup and
 * reset links fall back to the site root — the proxy then lands them here on
 * /login with the session still in the URL fragment. Pass it on to /welcome,
 * which knows what to do with it.
 */
export function SetupLinkForwarder() {
  useEffect(() => {
    const h = window.location.hash;
    if (h.includes("access_token=") || h.includes("error_description=")) {
      window.location.replace(`/welcome${h}`);
    }
  }, []);
  return null;
}
