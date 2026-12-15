import { describe, expect, it } from "vitest";
import { alertsAvailability, deliver, pushPayload, safePath, urlBase64ToBytes, type PushRow } from "./push";
import { isPublicPath, redirectFor } from "./roles";

const row = (endpoint: string, title = "Hi"): PushRow => ({
  user_id: "u1",
  endpoint,
  p256dh: "k",
  auth: "a",
  title,
  body: "body",
  url: "/chat?c=dm:x",
  tag: "chat:dm:x",
});

describe("push payload", () => {
  it("only links inside the app", () => {
    expect(safePath("/tickets/1")).toBe("/tickets/1");
    expect(safePath("https://evil.example")).toBe("/");
    expect(safePath("//evil.example")).toBe("/");
    expect(safePath("/\\evil.example")).toBe("/");
    expect(safePath(null)).toBe("/");
  });

  it("carries title, body, link and tag", () => {
    expect(JSON.parse(pushPayload(row("e")))).toEqual({ title: "Hi", body: "body", url: "/chat?c=dm:x", tag: "chat:dm:x" });
    expect(JSON.parse(pushPayload({ title: "", body: "", url: "x", tag: null }))).toEqual({ title: "Lodgebook", body: "", url: "/" });
  });
});

describe("deliver", () => {
  it("sends everything, drops gone devices once, keeps going past failures", async () => {
    const sent: string[] = [];
    const dropped: string[] = [];
    const rows = [row("ok1"), row("gone"), row("gone", "again"), row("flaky"), row("ok2")];
    const report = await deliver(
      rows,
      async (r) => {
        if (r.endpoint === "gone") throw Object.assign(new Error("gone"), { statusCode: 410 });
        if (r.endpoint === "flaky") throw Object.assign(new Error("busy"), { statusCode: 503 });
        sent.push(r.endpoint);
      },
      async (e) => {
        dropped.push(e);
      },
      2,
    );
    expect(sent).toEqual(["ok1", "ok2"]);
    expect(dropped).toEqual(["gone"]);
    // The second alert to the gone device is skipped, not retried.
    expect(report).toEqual({ sent: 2, failed: 2, dropped: 1 });
  });

  it("does nothing with an empty queue", async () => {
    expect(await deliver([], async () => {}, async () => {})).toEqual({ sent: 0, failed: 0, dropped: 0 });
  });
});

describe("alerts switch", () => {
  it("asks iPhone users to add to Home Screen first", () => {
    expect(alertsAvailability({ ios: true, standalone: false, supported: false })).toBe("install-first");
    expect(alertsAvailability({ ios: true, standalone: true, supported: true })).toBe("ok");
    expect(alertsAvailability({ ios: false, standalone: false, supported: true })).toBe("ok");
    expect(alertsAvailability({ ios: false, standalone: false, supported: false })).toBe("unsupported");
  });

  it("decodes the VAPID key", () => {
    expect(Array.from(urlBase64ToBytes("AQID_-8"))).toEqual([1, 2, 3, 255, 239]);
  });
});

describe("daily run route", () => {
  it("is reachable without a login (it checks its own secret) and nothing else under /api is", () => {
    expect(isPublicPath("/api/push/cron")).toBe(true);
    expect(redirectFor("tenant", "/api/push/cron")).toBeNull();
    expect(isPublicPath("/api/push/cron/x")).toBe(false);
    expect(isPublicPath("/api/other")).toBe(false);
  });
});
