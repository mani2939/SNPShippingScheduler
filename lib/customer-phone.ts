// Store one canonical phone number; UK national numbers use +44.
export function normalCustomerPhone(value: unknown): string | null {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return null;
  if (typeof value !== "string" || value.length > 50 || !/^[+\d\s().-]+$/.test(value)) throw Error("Enter a valid phone number, including the country code for non-UK numbers.");
  let phone = value.replace(/[\s().-]/g, "");
  if (phone.startsWith("00")) phone = "+" + phone.slice(2);
  if (/^0[1-9]\d{9}$/.test(phone)) phone = "+44" + phone.slice(1);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw Error("Enter a valid phone number, including the country code for non-UK numbers.");
  return phone;
}
