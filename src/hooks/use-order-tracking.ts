"use client";

import * as React from "react";
import type { OrderTrackingDTO } from "@/lib/commerce/order-types";

/**
 * Authenticated live order-tracking hook backed by SSE `GET /api/orders/[orderId]/stream`.
 * Closes automatically on DELIVERED, CANCELLED, or unmount; reconnects cleanly
 * when the serverless-bounded stream window ends.
 */
export function useOrderTracking(
  orderId: string | null | undefined,
  enabled = true,
) {
  const [tracking, setTracking] = React.useState<OrderTrackingDTO | null>(null);
  const [connected, setConnected] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!orderId || !enabled) return;

    let cancelled = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let terminal = false;

    const connect = () => {
      if (cancelled || terminal) return;
      source?.close();
      const es = new EventSource(`/api/orders/${orderId}/stream`);
      source = es;

      es.onopen = () => {
        if (!cancelled) {
          setConnected(true);
          setError(null);
        }
      };

      es.addEventListener("status", (evt) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((evt as MessageEvent<string>).data) as OrderTrackingDTO;
          setTracking(data);
          setError(null);
          if (data.status === "DELIVERED" || data.status === "CANCELLED") {
            terminal = true;
            es.close();
            setConnected(false);
          }
        } catch {}
      });

      es.addEventListener("done", () => {
        terminal = true;
        es.close();
        if (!cancelled) setConnected(false);
      });

      es.addEventListener("reconnect", () => {
        es.close();
        if (!cancelled && !terminal) {
          reconnectTimer = setTimeout(connect, 1000);
        }
      });

      es.onerror = () => {
        es.close();
        if (!cancelled && !terminal) {
          setConnected(false);
          setError("Reconnecting live tracking…");
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      source?.close();
    };
  }, [orderId, enabled]);

  return { tracking, connected, error };
}
