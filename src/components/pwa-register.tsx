"use client";

import { useEffect } from "react";

/** Registers the service worker and flushes the offline compose outbox on reconnect (PLAN §12). */
export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const flush = () => {
      window.dispatchEvent(new CustomEvent("mailsuite:online"));
    };
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, []);
  return null;
}
