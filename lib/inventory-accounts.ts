export const inventoryAccounts = {
  snp: "Shapes and Pieces",
  elina: "Elina Luxe Ltd.",
} as const;
export type InventoryAccount = keyof typeof inventoryAccounts;
export function inventoryAccount(value: unknown): InventoryAccount {
  if (value !== "snp" && value !== "elina")
    throw Error("Choose a valid business account.");
  return value;
}
export function inventoryOrderNumber(
  number: number,
  account: InventoryAccount,
) {
  return `${account === "snp" ? "SNP" : "EL"}#${String(number).padStart(5, "0")}`;
}
