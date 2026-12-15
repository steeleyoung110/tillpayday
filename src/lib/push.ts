/**
 * Phone alerts (web push) — the parts that don't touch the network.
 *
 * Who gets an alert is decided in the database (migration 0053); the server
 * only drains the queue and hands each alert to the browser's push service.
 */

/** One queued alert for one device, as push_claim() returns it. */
export type PushRow = {
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  title: string;
  body: string;
  url: string;
  tag: string | null;
};

export type PushPayload = { title: string; body: string; url: string; tag?: string };

/** Only ever open a page of this app: a same-site path, never another site. */
export function safePath(url: string | null | undefined): string {
  const u = (url ?? "").trim();
  return u.startsWith("/") && !u.startsWith("//") && !u.startsWith("/\\") ? u : "/";
}

export function pushPayload(row: Pick<PushRow, "title" | "body" | "url" | "tag">): string {
  const p: PushPayload = { title: row.title || "Lodgebook", body: row.body ?? "", url: safePath(row.url) };
  if (row.tag) p.tag = row.tag;
  return JSON.stringify(p);
}

/** The push service says this device is gone for good (unsubscribed, app removed). */
export function isGoneStatus(status: number | undefined): boolean {
  return status === 404 || status === 410;
}

export type Sender = (row: PushRow, payload: string) => Promise<void>;
export type DeliveryReport = { sent: number; failed: number; dropped: number };

/**
 * Send each alert. A device the push service reports as gone is dropped once
 * (even if several alerts were headed to it); other failures are counted and
 * skipped — one bad phone never blocks everyone else's alerts.
 */
export async function deliver(
  rows: PushRow[],
  send: Sender,
  drop: (endpoint: string) => Promise<void>,
  batch = 10,
): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, failed: 0, dropped: 0 };
  const gone = new Set<string>();
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch).filter((r) => !gone.has(r.endpoint));
    const results = await Promise.allSettled(chunk.map((r) => send(r, pushPayload(r))));
    for (let j = 0; j < results.length; j++) {
      const res = results[j];
      if (res.status === "fulfilled") {
        report.sent++;
        continue;
      }
      report.failed++;
      const status = (res.reason as { statusCode?: number } | undefined)?.statusCode;
      const endpoint = chunk[j].endpoint;
      if (isGoneStatus(status) && !gone.has(endpoint)) {
        gone.add(endpoint);
        await drop(endpoint).catch(() => {});
        report.dropped++;
      }
    }
  }
  return report;
}

/** VAPID public key (URL-safe base64) → bytes, for pushManager.subscribe. */
export function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type DeviceInfo = { ios: boolean; standalone: boolean; supported: boolean };

/**
 * What the alerts switch should say on this device. iPhones only allow alerts
 * from an app added to the Home Screen, so there the first step is installing.
 */
export function alertsAvailability(d: DeviceInfo): "ok" | "install-first" | "unsupported" {
  if (d.ios && !d.standalone) return "install-first";
  return d.supported ? "ok" : "unsupported";
}
