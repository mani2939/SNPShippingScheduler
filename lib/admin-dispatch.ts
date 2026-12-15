import { randomUUID } from "node:crypto";
import type { CustomerDB } from "./customer-store.ts";
import { dispatchClosed, dispatchClosure, nextAvailableSlot, validDate, type Settings } from "./schedule.ts";
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

// Authenticated admin route only; caller must provide a transaction.
// Do not enqueue notifications: these are deliberately silent admin bookings.
export async function bookAdminDispatch(db: CustomerDB, input: Record<string, unknown>) {
  if (!uuid(input.customerId)) throw Error("Choose an existing customer.");
  if (!uuid(input.requestId)) throw Error("Invalid dispatch request. Refresh and try again.");
  if (typeof input.date !== "string" || !validDate(input.date)) throw Error("Enter a valid dispatch date.");
  if (dispatchClosed(input.date)) throw Error(dispatchClosure.message);
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["admin-dispatch:" + input.requestId]);
  const customer = (await db.query("SELECT id,name,email FROM customers WHERE id=$1 FOR UPDATE", [input.customerId])).rows[0];
  if (!customer) throw Error("Choose an existing customer.");
  if (!customer.email) throw Error("Enter an email address for this customer before booking dispatch.");
  const existing = (await db.query("SELECT * FROM bookings WHERE request_id=$1", [input.requestId])).rows[0];
  if (existing) {
    if (!existing.admin_override || existing.customer_id !== customer.id || existing.dispatch_date !== input.date)
      throw Error("This dispatch request changed. Start a new booking.");
    if (existing.status === "cancelled") throw Error("This dispatch was cancelled. Start a new booking.");
    return existing;
  }
  const settings = (await db.query("SELECT value FROM settings WHERE id=1")).rows[0].value as Settings;
  // Shared with customer bookings, urgent approvals and closed-place operations.
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [input.date]);
  const occupied = (await db.query("SELECT slot FROM bookings WHERE dispatch_date=$1 AND status<>'cancelled' UNION SELECT slot FROM blocked_slots WHERE dispatch_date=$1", [input.date])).rows;
  let slot = nextAvailableSlot(settings, occupied);
  if (!slot) {
    const used = new Set(occupied.map((row: { slot: string }) => row.slot));
    let extra = 1;
    while (used.has(`admin-${extra}`)) extra++;
    slot = `admin-${extra}`;
  }
  return (await db.query(
    `INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,customer_id,admin_override)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true) RETURNING *`,
    [randomUUID(),input.requestId,"SNP-"+randomUUID().slice(0,8).toUpperCase(),customer.name,customer.email,input.date,slot,settings.timezone,customer.id],
  )).rows[0];
}
