import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { CustomerDB } from "../lib/customer-store.ts";
import { bookAdminDispatch } from "../lib/admin-dispatch.ts";
import { bookingSlotLabel } from "../lib/schedule.ts";

async function fixture() {
  const pg = new PGlite();
  await pg.exec(await readFile(new URL("../lib/schema.sql", import.meta.url), "utf8"));
  const db = { query: async (sql: string, values?: unknown[]) => {
    const result = await pg.query(sql, values); return { ...result, rowCount: result.rows.length };
  } } as unknown as CustomerDB;
  const customer = randomUUID();
  await db.query("INSERT INTO customers(id,name,email,password_hash) VALUES($1,'Admin customer','admin-customer@example.com','hash')", [customer]);
  const input = (date = "2026-12-05") => ({ customerId: customer, date, requestId: randomUUID() });
  async function book(value: Record<string, unknown>) {
    await pg.exec("BEGIN");
    try { const result = await bookAdminDispatch(db, value); await pg.exec("COMMIT"); return result; }
    catch(e) { await pg.exec("ROLLBACK"); throw e; }
  }
  return { pg, db, customer, input, book };
}

test("admin books unverified customers on any valid date despite active bookings and pending requests", async () => {
  const f = await fixture(); try {
    // Deliberately combine restrictions that normally reject customer booking.
    await f.db.query("INSERT INTO urgent_requests(id,request_id,reference,customer_id,reason) VALUES($1,$2,$3,$4,'Please send this urgently')", [randomUUID(),randomUUID(),randomUUID(),f.customer]);
    await f.db.query("INSERT INTO gdpr_erasure_requests(id,customer_id) VALUES($1,$2)", [randomUUID(),f.customer]);
    for (const date of ["2020-01-01", "2026-12-01", "2026-12-05", "2035-12-31"]) {
      const booking = await f.book(f.input(date));
      assert.equal(booking.dispatch_date,date);
      assert.equal(booking.name,"Admin customer"); assert.equal(booking.email,"admin-customer@example.com");
      assert.equal(booking.status,"confirmed"); assert.equal(booking.admin_override,true); assert.equal(booking.urgent,false);
    }
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM notifications")).rows[0].n,0);
    assert.equal((await f.db.query("SELECT status FROM urgent_requests")).rows[0].status,"pending");
    assert.equal((await f.db.query("SELECT status FROM gdpr_erasure_requests")).rows[0].status,"pending");
    assert.equal((await f.db.query("SELECT email_verified FROM customers")).rows[0].email_verified,false);
    // The public path's database guard still rejects another ordinary booking.
    await assert.rejects(f.db.query("INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,customer_id) VALUES($1,$2,$3,'Normal','normal@example.com','2026-12-08','slot-1','Europe/London',$4)", [randomUUID(),randomUUID(),randomUUID(),f.customer]),/active booking or urgent request/);
  } finally { await f.pg.close(); }
});

test("full and closed dates get distinct admin places without modifying reservations or public capacity", async () => {
  const f = await fixture(); try {
    const date="2026-12-07";
    const first=await f.book(f.input(date)); assert.equal(first.slot,"slot-1");
    await f.db.query("INSERT INTO blocked_slots(dispatch_date,slot) VALUES($1,'slot-2'),($1,'slot-3')",[date]);
    const second=await f.book(f.input(date)), third=await f.book(f.input(date));
    assert.equal(second.slot,"admin-1"); assert.equal(third.slot,"admin-2");
    assert.equal(bookingSlotLabel(second.slot),"Admin extra place 1");
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM blocked_slots")).rows[0].n,2);
    assert.equal((await f.db.query("SELECT value FROM settings")).rows[0].value.slots.length,3);
    assert.equal((await f.db.query("SELECT status FROM bookings WHERE id=$1",[first.id])).rows[0].status,"confirmed");
    await assert.rejects(f.db.query("INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone) VALUES($1,$2,$3,'Normal','n@example.com',$4,'admin-3','Europe/London')",[randomUUID(),randomUUID(),randomUUID(),date]),/bookings_slot_check/);
    await assert.rejects(f.db.query("INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,admin_override) VALUES($1,$2,$3,'Admin','a@example.com',$4,'admin-1','Europe/London',true)",[randomUUID(),randomUUID(),randomUUID(),date]),/one_booking_per_slot/);
    await assert.rejects(f.db.query("INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone) VALUES($1,$2,$3,'Normal','n@example.com','2026-12-06','slot-1','Europe/London')",[randomUUID(),randomUUID(),randomUUID()]),/bookings_dispatch_day_check/);
  } finally { await f.pg.close(); }
});

test("admin booking retries are idempotent and invalid or changed requests cannot create reservations", async () => {
  const f = await fixture(); try {
    const input=f.input(), first=await f.book(input), retry=await f.book(input);
    assert.equal(first.id,retry.id);
    await assert.rejects(f.book({...input,date:"2026-12-06"}),/request changed/);
    for (const value of [ {...f.input(),date:"2026-02-30"}, {...f.input(),date:"nonsense"}, {...f.input(),customerId:randomUUID()}, {...f.input(),requestId:"invalid"} ])
      await assert.rejects(f.book(value),/^(Error: )?(Enter |Choose |Invalid )/);
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM bookings")).rows[0].n,1);
    await f.db.query("UPDATE bookings SET status='cancelled' WHERE id=$1",[first.id]);
    await assert.rejects(f.book(input),/was cancelled/);
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM notifications")).rows[0].n,0);
  } finally { await f.pg.close(); }
});

test("holiday closure also blocks manual admin dispatches without creating bookings", async () => {
 const f=await fixture();try {
  for(const date of ["2026-12-21","2026-12-22","2026-12-25","2027-01-03"])await assert.rejects(f.book(f.input(date)),/Dispatch is closed/);
  assert.equal((await f.db.query("SELECT * FROM bookings")).rows.length,0);
  assert.equal((await f.book(f.input("2027-01-04"))).dispatch_date,"2027-01-04");
 }finally{await f.pg.close();}
});
