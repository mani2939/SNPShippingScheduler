import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { migrate, readMigrations } from "../scripts/migrations.mjs";
import { spawnSync } from "node:child_process";

const quiet = () => {};
// pg accepts multiple SQL statements without parameters; PGlite uses exec for that.
function client(db) {
  return {
    query: async (sql, params) =>
      params ? db.query(sql, params) : (await db.exec(sql)).at(-1),
  };
}

test("migration installs account schema, preserves existing bookings, and is repeatable", async () => {
  const db = new PGlite();
  try {
    const migrations = await readMigrations();
    // Simulate an installation predating customer accounts.
    await db.exec(migrations[0].sql.split("-- Customer accounts:")[0]);
    await db.query(`INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone)
      VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
      'KEEP','Existing Customer','existing@example.com','2026-09-21','slot-1','Europe/London')`);
    assert.equal(
      await migrate(client(db), migrations, quiet),
      migrations.length,
    );
    assert.equal(await migrate(client(db), migrations, quiet), 0);
    const { rows } = await db.query(
      "SELECT reference, customer_id FROM bookings",
    );
    assert.deepEqual(rows, [{ reference: "KEEP", customer_id: null }]);
    await db.query(
      "SELECT * FROM customers, customer_sessions, customer_tokens",
    );
    assert.equal(
      (await db.query("SELECT * FROM snp_schema_migrations")).rows.length,
      migrations.length,
    );
    await assert.rejects(
      migrate(client(db), [{ ...migrations[0], checksum: "modified" }], quiet),
      /Applied migration changed/,
    );
  } finally {
    await db.close();
  }
});

test("fresh installation and failed migrations roll back together", async () => {
  const db = new PGlite();
  try {
    const migrations = await readMigrations();
    const bad = {
      name: "0007_broken.sql",
      checksum: "broken",
      sql: "CREATE TABLE should_rollback(id int); SELECT * FROM nonexistent_table;",
    };
    await assert.rejects(migrate(client(db), [...migrations, bad], quiet));
    assert.equal(
      (await db.query("SELECT to_regclass('public.customers') AS name")).rows[0]
        .name,
      null,
    );
    assert.equal(
      (
        await db.query(
          "SELECT to_regclass('public.snp_schema_migrations') AS name",
        )
      ).rows[0].name,
      null,
    );
    assert.equal(
      (await db.query("SELECT to_regclass('public.should_rollback') AS name"))
        .rows[0].name,
      null,
    );
    assert.equal(
      await migrate(client(db), migrations, quiet),
      migrations.length,
    );
  } finally {
    await db.close();
  }
});

test("migration command fails closed when SNP_DATABASE_URL is missing", () => {
  const env = { ...process.env };
  delete env.SNP_DATABASE_URL;
  const result = spawnSync(process.execPath, ["scripts/migrate.mjs"], {
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires SNP_DATABASE_URL/);
});

test("weekday rollout opens Tuesday and Thursday while preserving bookings and weekend urgent approvals", async () => {
  const db = new PGlite();
  try {
    const migrations = await readMigrations();
    await migrate(
      client(db),
      migrations.filter((m) => m.name < "0015"),
      quiet,
    );
    let count = 0;
    const insert = (date, slot, urgent = false) => {
      const id = `00000000-0000-4000-8000-${String(++count).padStart(12, "0")}`;
      return db.query(
        `INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,urgent)
        VALUES($1::uuid,$1::uuid,$1::text,'Customer','test@example.com',$2,$3,'Europe/London',$4)`,
        [id, date, slot, urgent],
      );
    };
    await insert("2026-11-23", "slot-1");
    await assert.rejects(insert("2026-11-24", "slot-1"), { code: "23514" });
    await insert("2026-11-28", "slot-1", true);
    assert.equal(
      await migrate(client(db), migrations, quiet),
      migrations.filter((m) => m.name >= "0015").length,
    );
    for (const date of ["2026-11-24", "2026-11-26"]) {
      for (const slot of ["slot-1", "slot-2", "slot-3"])
        await insert(date, slot);
      await assert.rejects(insert(date, "slot-1"), { code: "23505" });
      await assert.rejects(insert(date, "slot-4"), { code: "23514" });
    }
    await assert.rejects(insert("2026-11-29", "slot-1"), { code: "23514" });
    assert.equal(await migrate(client(db), migrations, quiet), 0);
    assert.equal(
      (await db.query("SELECT count(*)::int AS count FROM bookings")).rows[0]
        .count,
      8,
    );
  } finally {
    await db.close();
  }
});

test("business account migration preserves SNP financial records and independent counters", async () => {
  const db = new PGlite();
  try {
    const migrations = (await readMigrations()).filter(m=>m.name<"0021");
    await migrate(
      client(db),
      migrations.filter((m) => m.name < "0018"),
      quiet,
    );
    await db.query(
      `INSERT INTO inventory_orders(id,request_id,request_hash,customer_name,order_date,vat_enabled,payment_status,delivery_status,sales_pence,cogs_pence,vat_pence,item_count)
   VALUES('00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000098',$1,'Existing SNP customer','2026-11-29',true,'paid','delivered',12000,5000,2000,2)`,
      ["a".repeat(64)],
    );
    const before = (
      await db.query(
        "SELECT number,sales_pence,cogs_pence,vat_pence FROM inventory_orders",
      )
    ).rows;
    await migrate(client(db), migrations.filter(m=>m.name<"0021"), quiet);
    assert.deepEqual(
      (
        await db.query(
          "SELECT number,sales_pence,cogs_pence,vat_pence FROM inventory_orders",
        )
      ).rows,
      before,
    );
    assert.equal(
      (await db.query("SELECT account FROM inventory_orders")).rows[0].account,
      "snp",
    );
    const counters = (
      await db.query(
        "SELECT id,next_order_number::int AS next FROM inventory_accounts ORDER BY id",
      )
    ).rows;
    assert.deepEqual(counters, [
      { id: "elina", next: 1 },
      { id: "snp", next: 2 },
    ]);
    assert.equal(await migrate(client(db), migrations, quiet), 0);
  } finally {
    await db.close();
  }
});

test("shipping backfill adds £4 exactly once, preserves items and account separation, and advances versions", async()=>{
 const db=new PGlite();try{
  const migrations=await readMigrations();await migrate(client(db),migrations.filter(m=>m.name<"0021"),quiet);
  for(const [i,account,vat] of [[1,"snp",true],[2,"elina",false]]) {
   await db.query(`INSERT INTO inventory_orders(id,request_id,request_hash,account,number,customer_name,order_date,vat_enabled,sales_pence,cogs_pence,vat_pence,item_count)
   VALUES($1,$2,$3,$4,1,'Existing customer','2026-12-01',$5,12000,5000,$6,2)`,[`00000000-0000-4000-8000-${String(i).padStart(12,"0")}`,`00000000-0000-4000-8000-${String(i+10).padStart(12,"0")}`,"a".repeat(64),account,vat,vat?2000:0]);
  }
  await migrate(client(db),migrations,quiet);
  const rows=(await db.query("SELECT account,shipping_pence,sales_pence,cogs_pence,vat_pence,version FROM inventory_orders ORDER BY account")).rows;
  assert.deepEqual(rows,[{account:"elina",shipping_pence:400,sales_pence:12400,cogs_pence:5000,vat_pence:0,version:2},{account:"snp",shipping_pence:400,sales_pence:12400,cogs_pence:5000,vat_pence:2067,version:2}]);
  assert.equal(await migrate(client(db),migrations,quiet),0);
  assert.deepEqual((await db.query("SELECT account,shipping_pence,sales_pence,cogs_pence,vat_pence,version FROM inventory_orders ORDER BY account")).rows,rows);
 }finally{await db.close();}
});

test("phone contacts migration preserves existing email accounts and allows distinct phone-only contacts", async () => {
  const db = new PGlite();
  try {
    const migrations = await readMigrations();
    await migrate(client(db), migrations.filter(m => m.name < "0024"), quiet);
    const id = "00000000-0000-4000-8000-000000000101";
    await db.query("INSERT INTO customers(id,name,email,password_hash,email_verified) VALUES($1,'Existing','existing@example.com','original-hash',true)", [id]);
    await migrate(client(db), migrations, quiet);
    assert.deepEqual((await db.query("SELECT name,email,password_hash,email_verified,phone FROM customers WHERE id=$1", [id])).rows,
      [{ name: "Existing", email: "existing@example.com", password_hash: "original-hash", email_verified: true, phone: null }]);
    for (const [suffix, phone] of [[102, "+447700900123"], [103, "+447700900124"]]) {
      await db.query("INSERT INTO customers(id,name,email,phone,password_hash) VALUES($1,'Phone',NULL,$2,'hash')", ["00000000-0000-4000-8000-" + String(suffix).padStart(12, "0"), phone]);
    }
    assert.equal(await migrate(client(db), migrations, quiet), 0);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM customers")).rows[0].n, 3);
  } finally { await db.close(); }
});
