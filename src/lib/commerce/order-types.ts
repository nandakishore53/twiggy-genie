import type { DishVegTypeValue } from "@/lib/config/constants";

export type OrderLifecycleStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface OrderAddressSnapshotDTO {
  id: string | null;
  label: string;
  street: string;
  city: string;
  lat: number;
  lng: number;
  version: number | null;
  approximate_location: boolean;
}

export interface OrderItemDTO {
  dish_id: string;
  dish_name: string;
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
  veg_type: DishVegTypeValue;
  jain_friendly: boolean;
  allergens: string[];
  spice_level: number;
}

export interface OrderPreviewDTO {
  confirmation_id: string;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    distance_km: number;
    travel_minutes: number;
    approximate_location: boolean;
  };
  items: OrderItemDTO[];
  item_count: number;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  estimated_eta_minutes: number;
  delivery_address: OrderAddressSnapshotDTO;
  requires_high_value_confirmation: boolean;
  requires_user_confirmation: true;
  high_value_threshold_inr: number;
  cart_version: number;
}

export interface OrderDTO {
  order_id: string;
  order_number: string;
  status: OrderLifecycleStatus;
  restaurant: {
    id: string;
    name: string;
  };
  items: OrderItemDTO[];
  item_count: number;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  estimated_eta_minutes: number;
  delivery_address: OrderAddressSnapshotDTO;
  placed_at: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
  can_cancel: boolean;
  simulated_refund_status: "SIMULATED_FULL_REFUND" | null;
}

export interface OrderSummaryDTO {
  order_id: string;
  order_number: string;
  status: OrderLifecycleStatus;
  restaurant: {
    id: string;
    name: string;
  };
  item_count: number;
  total_inr: number;
  estimated_eta_minutes: number;
  placed_at: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
  can_cancel: boolean;
}

export interface OrderTimelineStepDTO {
  status: Exclude<OrderLifecycleStatus, "CANCELLED">;
  completed: boolean;
  current: boolean;
  completed_at: string | null;
}

export interface OrderTrackingDTO {
  order_id: string;
  order_number: string;
  status: OrderLifecycleStatus;
  restaurant: {
    id: string;
    name: string;
  };
  placed_at: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
  estimated_eta_minutes: number;
  progress_percent: number;
  can_cancel: boolean;
  timeline: OrderTimelineStepDTO[];
  simulation_note: string;
}

export interface CancelOrderDTO {
  order_id: string;
  order_number: string;
  status: "CANCELLED";
  cancelled_at: string;
  cancel_reason: string | null;
  simulated_refund_status: "SIMULATED_FULL_REFUND";
  simulation_note: string;
}
