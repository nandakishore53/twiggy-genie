/**
 * Pure formatters producing clear, user-facing assistant responses without ever
 * exposing raw confirmation IDs, approval tokens, JWTs, or database internals.
 */

export function formatOrderPreviewMessage(preview: {
  restaurant: { name: string; city: string };
  items: Array<{ dish_name: string; quantity: number; line_total_inr: number }>;
  total_inr: number;
  estimated_eta_minutes: number;
  delivery_address: { label: string; city: string; approximate_location: boolean };
  requires_high_value_confirmation: boolean;
}): string {
  const lines = preview.items.map(
    (i) => `- ${i.quantity} × ${i.dish_name} (₹${i.line_total_inr})`,
  );
  const addrNote = preview.delivery_address.approximate_location
    ? `Approximate ${preview.delivery_address.city} center (eval fallback)`
    : `${preview.delivery_address.label}, ${preview.delivery_address.city}`;
  const hvWarning = preview.requires_high_value_confirmation
    ? "\n\nNote: This order is above ₹2,000 and will require an additional confirmation step after you confirm."
    : "";

  return [
    `Order preview from ${preview.restaurant.name}:`,
    ...lines,
    `Total: ₹${preview.total_inr} | ETA: ~${preview.estimated_eta_minutes} min | Delivery: ${addrNote}`,
    "Would you like me to place this order? (Reply 'yes' to confirm or 'no' to cancel.)" + hvWarning,
  ].join("\n");
}

export function formatHighValuePrompt(params: {
  totalInr: number;
  thresholdInr: number;
}): string {
  return `This is a high-value order totaling ₹${params.totalInr} (above ₹${params.thresholdInr}). No order has been placed yet. Please reply 'yes' again to give your second and final confirmation, or 'no' to cancel.`;
}

const QTY_WORDS: Record<number, string> = {
  1: "One",
  2: "Two",
  3: "Three",
  4: "Four",
  5: "Five",
};

function pluralizeDishName(name: string, quantity: number): string {
  const clean = name.replace(/\s*\((?:Regular|Special|Combo|Large|Half|Full)\)\s*$/i, "").trim();
  if (quantity === 1) return clean;
  if (/s$/i.test(clean)) return clean;
  return `${clean}s`;
}

export function formatBudgetApprovalPrompt(params: {
  currentBudgetInr: number;
  proposedTotalInr: number;
  exceededByInr: number;
  dishId: string;
  dishName?: string;
  quantity: number;
  strictUnderBudgetInr?: number | null;
  isHinglish?: boolean;
}): string {
  const label = params.dishName
    ? `${QTY_WORDS[params.quantity] ?? params.quantity} ${pluralizeDishName(params.dishName, params.quantity)}`
    : `${params.quantity} × ${params.dishId}`;

  const budgetPhrase =
    params.strictUnderBudgetInr && params.strictUnderBudgetInr > 0
      ? `stay under ₹${params.strictUnderBudgetInr}`
      : `stay within ₹${params.currentBudgetInr}`;

  if (params.isHinglish) {
    const hinglishBudget =
      params.strictUnderBudgetInr && params.strictUnderBudgetInr > 0
        ? `₹${params.strictUnderBudgetInr} ke andar`
        : `₹${params.currentBudgetInr} ke budget mein`;
    return `${label} ka total ₹${params.proposedTotalInr} hoga, jo aapke ${hinglishBudget} rehne ki limit se zyada hai. Aapka permanent profile budget nahi badlega. Is order ke liye budget badhane ke liye 'yes' reply karein, ya current cart rakhne ke liye 'no'.`;
  }

  return `${label} would cost ₹${params.proposedTotalInr}. You asked to ${budgetPhrase}. Would you like to increase your budget for this order? Your permanent profile budget will not change. Reply 'yes' to approve or 'no' to keep your current cart.`;
}

export function formatRestaurantSwitchPrompt(params: {
  currentRestaurantName: string;
  proposedRestaurantName: string;
}): string {
  return `Your cart currently has items from ${params.currentRestaurantName}. Switching to ${params.proposedRestaurantName} will remove those items. Reply 'yes' to switch restaurants, or 'no' to keep your current cart.`;
}

export function formatOrderPlacedMessage(order: {
  order_number: string;
  restaurant: { name: string };
  total_inr: number;
  estimated_eta_minutes: number;
  status: string;
}): string {
  return `Order ${order.order_number} placed from ${order.restaurant.name} for ₹${order.total_inr}. Status: ${order.status}. Estimated delivery: ~${order.estimated_eta_minutes} min.`;
}
