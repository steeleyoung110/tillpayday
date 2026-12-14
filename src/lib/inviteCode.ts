/** Invite codes — server only (Node crypto). Rules for using them: roles.ts. */
import { createHash, randomBytes } from "node:crypto";

/** 24 random bytes → 32 URL-safe characters. Shown to the owner once. */
export function newInviteCode(): string {
  return randomBytes(24).toString("base64url");
}

/** Must match the database: encode(sha256(convert_to(code, 'UTF8')), 'hex'). */
export function hashInviteCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}
