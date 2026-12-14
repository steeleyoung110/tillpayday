import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { isUnreadForOwner } from "@/lib/tickets";

/**
 * How many requests have news for the owner. Cached per request so the nav
 * badge and the dashboard card share one query. Any failure (tables not
 * migrated yet, offline) reads as zero rather than breaking the page.
 */
export const ownerInboxCount = cache(async (): Promise<number> => {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return 0;
    const { data, error } = await supabase
      .from("tickets")
      .select("last_activity_at, last_activity_by, owner_seen_at")
      .neq("last_activity_by", user.id)
      .limit(500);
    if (error || !data) return 0;
    return data.filter((t) => isUnreadForOwner(t, user.id)).length;
  } catch {
    return 0;
  }
});
