"use client";

import * as React from "react";

export interface LiveCartItem {
  dish_id: string;
  dish_name: string;
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  eligible: boolean;
  issues?: string[];
}

export interface LiveCartState {
  id: string;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine?: string;
    is_open?: boolean;
  } | null;
  items: LiveCartItem[];
  item_count: number;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  estimated_eta_minutes: number | null;
  budget_inr: number | null;
  remaining_budget_inr: number | null;
  requires_high_value_confirmation: boolean;
  checkout_eligible: boolean;
  violations: Array<{ code: string; message: string; dish_id?: string }>;
}

export function useLiveCart() {
  const [cart, setCart] = React.useState<LiveCartState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { cache: "no-store" });
      if (res.status === 401) {
        window.location.replace("/login");
        return null;
      }
      if (!res.ok) throw new Error("Could not load cart");
      const json = (await res.json()) as { cart?: LiveCartState };
      if (json.cart) {
        setCart(json.cart);
        setError(null);
        return json.cart;
      }
      return null;
    } catch {
      setError("Couldn't refresh your cart.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    fetch("/api/cart", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          window.location.replace("/login");
          return;
        }
        if (!res.ok) throw new Error("Could not load cart");
        const json = (await res.json()) as { cart?: LiveCartState };
        if (active && json.cart) {
          setCart(json.cart);
          setError(null);
        }
      })
      .catch(() => {
        if (active) setError("Couldn't refresh your cart.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return {
    cart,
    setCart,
    loading,
    error,
    refresh,
  };
}
