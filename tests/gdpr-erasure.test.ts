import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { deleteCustomerByAdmin, eraseCustomer, requestErasure } from "../lib/gdpr-erasure.ts";
import type { PoolClient } from "pg";

function adapter(pg: PGlite) {
  return { query: async (sql: string, params?: unknown[]) => {
    const result = await pg.query(sql, params);
    return { ...result, rowCount: result.rows.length || result.affectedRows };
  } } as unknown as Pick<PoolClient, "query">;
}

test("erasure removes linked and matching legacy customer data while keeping only an anonymous completion record", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(await readFile(new URL("../lib/schema.sql", import.meta.url), "utf8"));
    const db = adapter(pg);
    const customerId = randomUUID();
    const otherId = randomUUID();
    await pg.query("INSERT INTO customers(id,name,email,password_hash,email_verified) VALUES($1,'Delete Me','delete@example.com','hash',true),($2,'Keep Me','keep@example.com','hash',true)", [customerId,otherId]);
    const linkedId = randomUUID();
    const legacyId = randomUUID();
    const keepId = randomUUID();
    for (const [id, owner, email, date, slot] of [
      [linkedId,customerId,"delete@example.com","2026-10-26","slot-1"],
      [legacyId,null,"delete@example.com","2026-10-28","slot-1"],
      [keepId,otherId,"keep@example.com","2026-10-26","slot-2"],
    ]) {
      await pg.query("INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,customer_id,royal_mail_tracking) VALUES($1,$2,$3,'Name',$4,$5,$6,'Europe/London',$7,'AB123456789GB')", [id,randomUUID(),id,email,date,slot,owner]);
      await pg.query("INSERT INTO notifications(booking_id,channel) VALUES($1,'email')", [id]);
    }
    await pg.query("INSERT INTO urgent_requests(id,request_id,reference,customer_id,reason,status,booking_id) VALUES($1,$2,'URG-ERASE',$3,'Need to dispatch urgently','approved',$4)", [randomUUID(),randomUUID(),customerId,linkedId]);
    await pg.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES('session',$1,now()+interval '1 day')", [customerId]);
    await pg.query("INSERT INTO customer_tokens(token_hash,customer_id,purpose,expires_at) VALUES('reset',$1,'reset',now()+interval '1 day')", [customerId]);
    await pg.query("BEGIN");
    const request = await requestErasure(db,customerId);
    assert.equal((await requestErasure(db,customerId)).id,request.id);
    await pg.query("COMMIT");
    await pg.query("BEGIN");
    const result = await eraseCustomer(db,request.id);
    await pg.query("COMMIT");
    assert.equal(result.bookingCount,2);
    assert.equal(result.email,"delete@example.com");
    for (const table of ["customers","bookings","notifications","urgent_requests","customer_sessions","customer_tokens"]) {
      const column = table === "customers" ? "email" : table === "bookings" ? "email" : null;
      const rows = column ? (await pg.query(`SELECT 1 FROM ${table} WHERE ${column}='delete@example.com'`)).rows : (await pg.query(`SELECT 1 FROM ${table} WHERE ${table === "notifications" ? "booking_id" : "customer_id"}=$1`,[table === "notifications" ? linkedId : customerId])).rows;
      assert.equal(rows.length,0,`${table} retained customer data`);
    }
    assert.equal((await pg.query("SELECT 1 FROM bookings WHERE id=$1",[keepId])).rows.length,1);
    assert.deepEqual((await pg.query("SELECT status,customer_id,completed_at IS NOT NULL AS done FROM gdpr_erasure_requests WHERE id=$1",[request.id])).rows[0],{status:"completed",customer_id:null,done:true});
    await assert.rejects(eraseCustomer(db,request.id),/no longer pending/);
  } finally { await pg.close(); }
});

test("admin deletion removes an account and closes any pending erasure request", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(await readFile(new URL("../lib/schema.sql", import.meta.url), "utf8"));
    const db = adapter(pg);
    const customerId = randomUUID();
    const otherId = randomUUID();
    const bookingId = randomUUID();
    await pg.query("INSERT INTO customers(id,name,email,password_hash,email_verified) VALUES($1,'Delete Me','delete@example.com','hash',true),($2,'Keep Me','keep@example.com','hash',true)", [customerId,otherId]);
    await pg.query("INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,customer_id) VALUES($1,$2,'ADMIN-DELETE','Delete Me','delete@example.com','2026-10-30','slot-1','Europe/London',$3)", [bookingId,randomUUID(),customerId]);
    await pg.query("INSERT INTO notifications(booking_id,channel) VALUES($1,'email')", [bookingId]);
    await pg.query("INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES('admin-delete-session',$1,now()+interval '1 day')", [customerId]);
    const request = await requestErasure(db,customerId);
    await pg.query("BEGIN");
    const result = await deleteCustomerByAdmin(db,customerId);
    await pg.query("COMMIT");
    assert.equal(result.bookingCount,1);
    assert.equal((await pg.query("SELECT 1 FROM customers WHERE id=$1",[customerId])).rows.length,0);
    assert.equal((await pg.query("SELECT 1 FROM bookings WHERE id=$1",[bookingId])).rows.length,0);
    assert.equal((await pg.query("SELECT 1 FROM notifications WHERE booking_id=$1",[bookingId])).rows.length,0);
    assert.equal((await pg.query("SELECT 1 FROM customer_sessions WHERE customer_id=$1",[customerId])).rows.length,0);
    assert.deepEqual((await pg.query("SELECT status,customer_id,completed_at IS NOT NULL AS done FROM gdpr_erasure_requests WHERE id=$1",[request.id])).rows[0],{status:"completed",customer_id:null,done:true});
    assert.equal((await pg.query("SELECT 1 FROM customers WHERE id=$1",[otherId])).rows.length,1);
    await assert.rejects(deleteCustomerByAdmin(db,customerId),/not found/);
    await assert.rejects(deleteCustomerByAdmin(db,"bad-id"),/Invalid customer account/);
  } finally { await pg.close(); }
});

test("deletion confirmation handles provider rejection and uncertain delivery without retrying or exposing credentials", async () => {
  const { sendAccountDeletionConfirmation } = await import("../lib/gdpr-erasure.ts");
  const before = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM, fetch: globalThis.fetch };
  try {
    process.env.RESEND_API_KEY = ""; process.env.EMAIL_FROM = "";
    globalThis.fetch = async () => { throw Error("No call expected"); };
    assert.equal(await sendAccountDeletionConfirmation("test@example.com", "Customer", "operation"), "not_configured");
    process.env.RESEND_API_KEY = "test-provider-key"; process.env.EMAIL_FROM = "test@example.com";
    for (const [status, expected] of [[200, "sent"], [400, "failed"], [429, "failed"], [500, "unknown"]] as const) {
      let calls = 0;
      globalThis.fetch = async (url, options) => {
        calls++; assert.equal(url, "https://api.resend.com/emails");
        assert.equal((options?.headers as Record<string,string>)["Idempotency-Key"], "account-deletion-operation");
        assert.deepEqual(JSON.parse(String(options?.body)).to, ["test@example.com"]);
        return new Response(null, { status });
      };
      assert.equal(await sendAccountDeletionConfirmation("test@example.com", "Customer", "operation"), expected); assert.equal(calls, 1);
    }
    globalThis.fetch = async () => { throw Error("Network acknowledgement lost"); };
    assert.equal(await sendAccountDeletionConfirmation("test@example.com", "Customer", "operation"), "unknown");
  } finally {
    globalThis.fetch = before.fetch;
    for (const [key, value] of [["RESEND_API_KEY", before.key], ["EMAIL_FROM", before.from]]) {
      if (value === undefined) delete process.env[key!]; else process.env[key!] = value;
    }
  }
});
