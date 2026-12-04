import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { CustomerDB } from "../lib/customer-store.ts";
import { createCustomerSession, customerFromSession } from "../lib/customer-store.ts";
import { normalCustomerPhone } from "../lib/customer-phone.ts";
import { createAdminCustomer, searchInventoryCustomers } from "../lib/admin-customer-create.ts";
import { adminCustomerDetails, verifyAdminCustomer } from "../lib/admin-customers.ts";
import { saveInventoryOrder, inventoryDetail } from "../lib/inventory-store.ts";
import { deleteCustomerByAdmin, sendAccountDeletionConfirmation } from "../lib/gdpr-erasure.ts";
import { bookAdminDispatch } from "../lib/admin-dispatch.ts";

async function fixture() {
  const pg = new PGlite();
  await pg.exec(await readFile(new URL("../lib/schema.sql", import.meta.url), "utf8"));
  const db = { query: async (sql: string, params?: unknown[]) => {
    const result = await pg.query(sql, params); return { ...result, rowCount: result.affectedRows };
  }} as unknown as CustomerDB;
  async function tx<T>(fn: (db: CustomerDB) => Promise<T>) {
    await pg.exec("BEGIN");
    try { const result = await fn(db); await pg.exec("COMMIT"); return result; }
    catch (error) { await pg.exec("ROLLBACK"); throw error; }
  }
  return { pg, db, tx };
}
test("phone validation normalises UK national and international formats without accepting malformed contacts", () => {
  for (const value of [undefined, null, "", "  "]) assert.equal(normalCustomerPhone(value), null);
  for (const value of ["07700 900123", "+44 7700 900123", "0044 (7700) 900-123"]) assert.equal(normalCustomerPhone(value), "+447700900123");
  assert.equal(normalCustomerPhone("+91 98765 43210"), "+919876543210");
  for (const value of [123, {}, [], "call me", "123", "7700900123", "+012345678", "+44abc7700900123", "0".repeat(51), "+1234567890123456"]) assert.throws(() => normalCustomerPhone(value), /valid phone/);
});
test("phone-only customers are shared and link to both inventory accounts without granting access or sending notifications", async () => {
  const f = await fixture(); try {
    const customer = await createAdminCustomer(f.db, { name: "Phone Customer", phone: "07700 900123" });
    assert.equal(customer.email, null); assert.equal(customer.phone, "+447700900123"); assert.equal(customer.email_verified, false);
    assert.equal((await adminCustomerDetails(f.db, customer.id))?.phone, customer.phone);
    for (const account of ["snp", "elina"]) {
      for (const query of ["Phone Customer", "7700900123", "07700 900123", "+44 7700 900123"]) {
        const matches = await searchInventoryCustomers(f.db, query, account);
        assert.equal(matches[0]?.id, customer.id, query);
      }
      const saved = await f.tx(db => saveInventoryOrder(db, {
        account, requestId: randomUUID(), customerId: customer.id, customerName: "Untrusted override",
        date: "2026-12-04", vatEnabled: false, paymentStatus: "paid", deliveryStatus: "unfulfilled",
        items: [{ description: "Necklace", quantity: "1", cost: "3", selling: "10" }],
      }));
      const order = await inventoryDetail(f.db, saved!.id, account as "snp" | "elina");
      assert.equal(order?.customer_id, customer.id); assert.equal(order?.customer_name, "Phone Customer");
      assert.equal(order?.sales_pence, 1400);
    }
    const session = await createCustomerSession(f.db, customer.id);
    assert.equal(await customerFromSession(f.db, session), null);
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM notifications")).rows[0].n, 0);
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM customer_tokens")).rows[0].n, 0);
  } finally { await f.pg.close(); }
});
test("contact validation and duplicate checks preserve existing customers without merging different identities", async () => {
  const f = await fixture(); try {
    const original = await createAdminCustomer(f.db, { name: "Original Contact", email: " ORIGINAL@example.com ", phone: "+44 7700 900123" });
    assert.equal(original.email, "original@example.com");
    for (const input of [
      { name: "Duplicate Phone", phone: "07700 900123" },
      { name: "Other Email", email: "other@example.com", phone: "0044 7700 900123" },
      { name: "Duplicate Email", email: "original@example.com", phone: "+447700900124" },
    ]) await assert.rejects(createAdminCustomer(f.db, input), /already exists/);
    for (const input of [
      { name: "No Contact" }, { name: "No Contact", email: " ", phone: " " },
      { name: "Bad Phone", phone: "not a number" }, { name: "Bad Email", email: "invalid", phone: "+447700900125" },
      { name: "Bad Email", email: 42 }, { name: "Bad Phone", email: "good@example.com", phone: 42 },
    ]) await assert.rejects(createAdminCustomer(f.db, input), /Enter /);
    const stored = (await f.db.query("SELECT name,email,phone FROM customers")).rows;
    assert.deepEqual(stored, [{ name: "Original Contact", email: "original@example.com", phone: "+447700900123" }]);
    const second = await createAdminCustomer(f.db, { name: "Second Phone", email: "", phone: "+447700900124" });
    assert.equal(second.email, null);
    await assert.rejects(f.db.query("INSERT INTO customers(id,name,email,password_hash) VALUES($1,'Invalid',NULL,'hash')", [randomUUID()]), { code: "23514" });
    await assert.rejects(f.db.query("UPDATE customers SET email_verified=true WHERE id=$1", [second.id]), { code: "23514" });
  } finally { await f.pg.close(); }
});
test("phone-only contacts cannot be email-verified or booked into email-dependent dispatch", async () => {
  const f = await fixture(); try {
    const customer = await createAdminCustomer(f.db, { name: "Phone Contact", phone: "+447700900123" });
    await assert.rejects(f.tx(db => verifyAdminCustomer(db, customer.id)), /email address/);
    await assert.rejects(f.tx(db => bookAdminDispatch(db, { customerId: customer.id, requestId: randomUUID(), date: "2026-12-04" })), /email address/);
    assert.equal((await adminCustomerDetails(f.db, customer.id))?.email_verified, false);
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM bookings")).rows[0].n, 0);
  } finally { await f.pg.close(); }
});
test("deleting a phone-only contact removes contact data and skips email confirmation", async () => {
  const f = await fixture(); try {
    const customer = await createAdminCustomer(f.db, { name: "Phone Contact", phone: "+447700900123" });
    const result = await f.tx(db => deleteCustomerByAdmin(db, customer.id));
    assert.equal(result.email, null);
    assert.equal(await adminCustomerDetails(f.db, customer.id), undefined);
    assert.equal((await searchInventoryCustomers(f.db, "7700900123", "snp")).length, 0);
    assert.equal(await sendAccountDeletionConfirmation(result.email, result.name, randomUUID()), "not_configured");
  } finally { await f.pg.close(); }
});
