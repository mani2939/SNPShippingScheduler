export type InventoryItemInput = {
  description: string;
  quantity: string;
  cost: string;
  selling: string;
};
export type InventoryItem = {
  description: string;
  quantity: number;
  cost_pence: number;
  selling_pence: number;
  vat_pence: number;
};
export type InventoryTotals = {
  sales_pence: number;
  cogs_pence: number;
  vat_pence: number;
  profit_pence: number;
  item_count: number;
};
export const paymentStatuses = { paid: "Paid", unpaid: "Unpaid" } as const;
export const deliveryStatuses = {
  unfulfilled: "Unfulfilled",
  packing: "Packing",
  in_transit: "Dispatched",
  delivered: "Delivered",
  cancelled: "Cancelled",
} as const;
export function inventoryMoney(pence: number) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
  }).format(pence / 100);
}
export function moneyInput(value: unknown, label: string) {
  if (typeof value !== "string" || !/^\d{1,6}(\.\d{1,2})?$/.test(value))
    throw Error(`Enter a valid ${label} with up to two decimal places.`);
  const [pounds, pence = ""] = value.split(".");
  return Number(pounds) * 100 + Number(pence.padEnd(2, "0"));
}
// Selling prices already include the standard 20% VAT: VAT is one sixth
// of each quantity-adjusted line total, rounded to the nearest penny.
export function automaticInventoryVAT(
  sellingPence: number,
  quantity: number,
  enabled: boolean,
) {
  return enabled ? Math.round((sellingPence * quantity) / 6) : 0;
}
export const inventoryShippingPence = 400;
export function inventoryTotals(items: InventoryItem[], shippingPence = 0, vatEnabled = false): InventoryTotals {
  const sums = items.reduce(
    (total, item) => ({
      sales_pence: total.sales_pence + item.selling_pence * item.quantity,
      cogs_pence: total.cogs_pence + item.cost_pence * item.quantity,
      vat_pence: total.vat_pence + item.vat_pence,
      item_count: total.item_count + item.quantity,
    }),
    { sales_pence: 0, cogs_pence: 0, vat_pence: 0, item_count: 0 },
  );
  sums.sales_pence += shippingPence;
  sums.vat_pence += automaticInventoryVAT(shippingPence, 1, vatEnabled);
  return {
    ...sums,
    profit_pence: sums.sales_pence - sums.vat_pence - sums.cogs_pence,
  };
}
export function validateInventoryItems(
  value: unknown,
  vatEnabled: boolean,
): InventoryItem[] {
  if (!Array.isArray(value) || !value.length || value.length > 100)
    throw Error("Enter between 1 and 100 item rows.");
  const items = value.map((raw) => {
    if (
      !raw ||
      typeof raw !== "object" ||
      typeof raw.description !== "string" ||
      !raw.description.trim() ||
      raw.description.trim().length > 500 ||
      /[\u0000-\u001f\u007f]/.test(raw.description)
    )
      throw Error("Enter an item description of 1–500 characters.");
    if (
      typeof raw.quantity !== "string" ||
      !/^[1-9]\d{0,3}$/.test(raw.quantity)
    )
      throw Error("Enter a quantity from 1 to 9999 for each item.");
    const item = {
      description: raw.description.trim(),
      quantity: Number(raw.quantity),
      cost_pence: moneyInput(raw.cost, "cost price"),
      selling_pence: moneyInput(raw.selling, "selling price"),
      vat_pence: 0,
    };
    item.vat_pence = automaticInventoryVAT(
      item.selling_pence,
      item.quantity,
      vatEnabled,
    );
    return item;
  });
  const totals = inventoryTotals(items);
  if (totals.sales_pence + inventoryShippingPence > 9999999999 || totals.cogs_pence > 9999999999)
    throw Error("Enter an order total below £100,000,000.");
  return items;
}
