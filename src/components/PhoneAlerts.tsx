"use client";

import { useEffect, useState } from "react";
import { sendTestAlert, subscribeDevice, unsubscribeDevice } from "@/app/pushActions";
import { alertsAvailability, urlBase64ToBytes } from "@/lib/push";

type State = "checking" | "install-first" | "unsupported" | "blocked" | "off" | "on";

/** Some browsers report Notification.permission stale; the Permissions API is the better source when present. */
async function notificationPermission(): Promise<NotificationPermission> {
  try {
    const q = await navigator.permissions?.query({ name: "notifications" as PermissionName });
    if (q) return q.state === "prompt" ? "default" : q.state;
  } catch {
    // Not supported here: fall back below.
  }
  return Notification.permission;
}

/**
 * "Phone alerts" card: turn alerts on for this device, send a test, or turn
 * them off. Alerts are per device — your phone and your laptop each need it.
 */
export function PhoneAlerts({ publicKey, ready, what }: { publicKey: string; ready: boolean; what: string }) {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const nav = navigator as Navigator & { standalone?: boolean };
      const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
      const supported = "serviceWorker" in nav && "PushManager" in window && "Notification" in window;
      const avail = alertsAvailability({ ios, standalone, supported });
      let next: State = avail === "ok" ? "off" : avail;
      if (next === "off") {
        if ((await notificationPermission()) === "denied") next = "blocked";
        else {
          const reg = await nav.serviceWorker.getRegistration();
          const sub = await reg?.pushManager.getSubscription();
          if (sub) next = "on";
        }
      }
      if (live) setState(next);
    })().catch(() => live && setState("unsupported"));
    return () => {
      live = false;
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    setNote(null);
    try {
      const asked = await Notification.requestPermission();
      const permission = asked === "granted" ? asked : await notificationPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return;
      }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) }));
      const res = await subscribeDevice(JSON.parse(JSON.stringify(sub)));
      if (!res.ok) {
        await sub.unsubscribe().catch(() => {});
        setNote({ tone: "error", text: res.error });
        return;
      }
      setState("on");
      setNote({ tone: "ok", text: "Alerts are on for this device." });
    } catch {
      setNote({ tone: "error", text: "This device couldn't turn alerts on. Try again, or try another browser." });
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setNote(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        const res = await unsubscribeDevice(sub.endpoint);
        if (!res.ok) {
          setNote({ tone: "error", text: res.error });
          return;
        }
        await sub.unsubscribe().catch(() => {});
      }
      setState("off");
      setNote({ tone: "ok", text: "Alerts are off for this device." });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setNote(null);
    const res = await sendTestAlert().catch(() => ({ ok: false as const, error: "That didn't send. Try again." }));
    setBusy(false);
    setNote(res.ok ? { tone: "ok", text: "Sent. It should pop up in a few seconds." } : { tone: "error", text: res.error });
  }

  const btn = "rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-50";
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5" aria-labelledby="phone-alerts-h">
      <div className="flex items-center justify-between gap-3">
        <h2 id="phone-alerts-h" className="text-sm font-semibold text-white">🔔 Phone alerts</h2>
        {state === "on" && <span className="rounded-full bg-emerald-500/15 px-2 text-xs font-semibold leading-5 text-emerald-300">On</span>}
      </div>
      <p className="mt-1 text-sm text-slate-400">{what}</p>

      {!ready ? (
        <p className="mt-3 text-sm text-slate-400">Alerts are being set up. Check back soon.</p>
      ) : state === "checking" ? (
        <p className="mt-3 text-sm text-slate-500">Checking this device…</p>
      ) : state === "install-first" ? (
        <p className="mt-3 rounded-lg bg-slate-800 p-3 text-sm text-slate-200">
          On iPhone, add Lodgebook to your Home Screen first: in Safari tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Open it from that icon and come back here.
        </p>
      ) : state === "unsupported" ? (
        <p className="mt-3 text-sm text-slate-400">This browser can&apos;t show alerts. Try Chrome, Edge or Safari.</p>
      ) : state === "blocked" ? (
        <p className="mt-3 text-sm text-amber-300">
          Alerts are blocked for this site. Allow notifications for Lodgebook in your browser or phone settings, then reload this page.
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {state === "off" ? (
            <button type="button" onClick={turnOn} disabled={busy} className={`${btn} bg-emerald-500 text-slate-950 hover:bg-emerald-400`}>
              {busy ? "Turning on…" : "Turn on alerts"}
            </button>
          ) : (
            <>
              <button type="button" onClick={test} disabled={busy} className={`${btn} bg-emerald-500 text-slate-950 hover:bg-emerald-400`}>
                {busy ? "Sending…" : "Send a test alert"}
              </button>
              <button type="button" onClick={turnOff} disabled={busy} className={`${btn} border border-slate-600 text-slate-200 hover:border-slate-400`}>
                Turn off
              </button>
            </>
          )}
        </div>
      )}
      {note && (
        <p role="status" className={`mt-3 text-sm ${note.tone === "ok" ? "text-emerald-300" : "text-red-300"}`}>
          {note.text}
        </p>
      )}
    </section>
  );
}
