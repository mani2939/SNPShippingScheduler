import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { CustomerDB } from "../lib/customer-store.ts";
import {
  inventoryTotals,
  validateInventoryItems,
  moneyInput,
  automaticInventoryVAT,
} from "../lib/inventory-calculations.ts";
import {
  saveInventoryOrder,
  inventoryData,
  inventoryFilters,
  inventoryDetail,
} from "../lib/inventory-store.ts";
import { createAdminCustomer, searchInventoryCustomers } from "../lib/admin-customer-create.ts";
import { checkPassword } from "../lib/customer-password.ts";
import { deleteCustomerByAdmin } from "../lib/gdpr-erasure.ts";
function snpFilters(params: URLSearchParams) {
  params.set("account", "snp");
  return inventoryFilters(params);
}
const row = {
  description: "Necklace",
  quantity: "2",
  cost: "10.25",
  selling: "30.50",
  vat: "10.00",
};
const input = () => ({
  account: "snp",
  requestId: randomUUID(),
  date: "2026-11-29",
  customerName: "Test Customer",
  vatEnabled: true,
  paymentStatus: "paid",
  deliveryStatus: "unfulfilled",
  items: [row],
});
async function fixture() {
  const pg = new PGlite();
  await pg.exec(
    await readFile(new URL("../lib/schema.sql", import.meta.url), "utf8"),
  );
  const db = {
    query: async (sql: string, values?: unknown[]) => {
      const result = await pg.query(sql, values);
      return { ...result, rowCount: result.affectedRows };
    },
  } as unknown as CustomerDB;
  async function tx<T>(fn: (db: CustomerDB) => Promise<T>) {
    await pg.exec("BEGIN");
    try {
      const value = await fn(db);
      await pg.exec("COMMIT");
      return value;
    } catch (error) {
      await pg.exec("ROLLBACK");
      throw error;
    }
  }
  const save = (value: Record<string, unknown>) =>
    tx((db) => saveInventoryOrder(db, value));
  return { pg, db, save, tx };
}

test("inventory money and quantities use exact pence and VAT is optional per order", () => {
  assert.equal(moneyInput("10.29", "price"), 1029);
  assert.deepEqual(inventoryTotals(validateInventoryItems([row], true)), {
    sales_pence: 6100,
    cogs_pence: 2050,
    vat_pence: 1017,
    profit_pence: 3033,
    item_count: 2,
  });
  assert.equal(
    inventoryTotals(validateInventoryItems([row], false)).profit_pence,
    4050,
  );
  assert.equal(
    inventoryTotals(
      validateInventoryItems([{ ...row, vat: "malicious" }], false),
    ).vat_pence,
    0,
  );
  assert.equal(
    inventoryTotals(
      validateInventoryItems(
        [{ ...row, cost: "31", selling: "20", vat: "0" }],
        false,
      ),
    ).profit_pence,
    -2200,
  );
  for (const cost of ["-1", "1.001", "1e3", "Infinity", "", 100])
    assert.throws(
      () => validateInventoryItems([{ ...row, cost }], false),
      /Enter /,
    );
  for (const quantity of ["0", "1.5", "-1", "10000", 2])
    assert.throws(
      () => validateInventoryItems([{ ...row, quantity }], false),
      /quantity/,
    );
  assert.equal(
    validateInventoryItems([{ ...row, vat: "999999" }], true)[0].vat_pence,
    1017,
  );
  assert.equal(
    validateInventoryItems([{ ...row, vat: undefined }], true)[0].vat_pence,
    1017,
  );
  assert.equal(automaticInventoryVAT(12000, 1, true), 2000);
  assert.equal(automaticInventoryVAT(3000, 2, true), 1000);
  assert.equal(automaticInventoryVAT(3, 2, true), 1); // Round after multiplying quantity.
  assert.equal(automaticInventoryVAT(12000, 1, false), 0);
  assert.throws(() => validateInventoryItems([], false));
  assert.throws(() => validateInventoryItems(Array(101).fill(row), false));
});

test("orders persist items, recompute totals, handle retries and protect concurrent edits", async () => {
  const f = await fixture();
  try {
    const fields = input();
    const created = await f.save({
      ...fields,
      sales_pence: 1,
      profit_pence: 999999,
    });
    assert(created);
    assert.equal(created.sales_pence, 6500);
    assert.equal(created.profit_pence, 3366);
    assert.equal(created.items[0].cost_pence, 1025);
    assert.equal((await f.save(fields))?.id, created.id);
    await assert.rejects(
      f.save({ ...fields, customerName: "Changed retry" }),
      /request changed/,
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int AS count FROM inventory_orders"))
        .rows[0].count,
      1,
    );
    const updated = await f.save({
      ...fields,
      id: created.id,
      version: created.version,
      vatEnabled: false,
      items: [{ ...row, quantity: "3" }],
    });
    assert(updated);
    assert.equal(updated.version, 2);
    assert.equal(updated.vat_pence, 0);
    assert.equal(updated.sales_pence, 9550);
    await assert.rejects(
      f.save({ ...fields, id: created.id, version: 1 }),
      /changed in another window/,
    );
    assert.equal(
      (await inventoryDetail(f.db, created.id, "snp"))?.items[0].quantity,
      3,
    );
    await assert.rejects(
      f.save({
        ...fields,
        id: created.id,
        version: 2,
        items: [{ ...row, cost: "bad" }],
      }),
      /Enter /,
    );
    assert.equal((await inventoryDetail(f.db, created.id, "snp"))?.version, 2);
    assert.equal(await inventoryDetail(f.db, randomUUID(), "snp"), undefined);
    assert.equal(await inventoryDetail(f.db, "bad", "snp"), undefined);
  } finally {
    await f.pg.close();
  }
});

test("reports reconcile month/year totals, filters and cancellations without changing dispatch orders", async () => {
  const f = await fixture();
  try {
    await f.save(input());
    await f.save({
      ...input(),
      date: "2026-10-05",
      customerName: "Other Customer",
      vatEnabled: false,
      paymentStatus: "unpaid",
    });
    await f.save({ ...input(), date: "2025-11-02" });
    await f.save({ ...input(), deliveryStatus: "cancelled" });
    const all = await inventoryData(
      f.db,
      snpFilters(new URLSearchParams("year=all")),
    );
    assert.equal(all.total, 4);
    assert.equal(all.lifetime.order_count, 3);
    assert.equal(all.lifetime.cancelled_count, 1);
    assert.equal(all.lifetime.unpaid_count, 1);
    assert.equal(all.lifetime.sales_pence, 19500);
    assert.equal(all.lifetime.cogs_pence, 6150);
    assert.equal(all.lifetime.vat_pence, 2168);
    assert.equal(all.lifetime.profit_pence, 11182);
    const november = await inventoryData(
      f.db,
      snpFilters(new URLSearchParams("year=2026&month=11")),
    );
    assert.equal(november.total, 2);
    assert.equal(november.summary.sales_pence, 6500);
    assert.equal(november.monthly.length, 12);
    assert.equal(november.monthly[9].sales_pence, 6500);
    assert.equal(november.monthly[10].vat_pence, 1084);
    assert.equal(november.topCustomers.length, 1);
    assert.equal(november.topCustomers[0].order_count, 1);
    const search = await inventoryData(
      f.db,
      snpFilters(new URLSearchParams("year=2026&search=other")),
    );
    assert.equal(search.orders[0].customer_name, "Other Customer");
    assert.equal(search.summary.unpaid_count, 1);
    const cancelled = await inventoryData(
      f.db,
      snpFilters(new URLSearchParams("year=2026&status=cancelled")),
    );
    assert.equal(cancelled.total, 1);
    assert.equal(cancelled.summary.sales_pence, 0);
    assert.equal(
      (await f.db.query("SELECT count(*)::int AS count FROM customer_orders"))
        .rows[0].count,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("registered customer names come from accounts and erasure anonymises retained financial orders", async () => {
  const f = await fixture();
  try {
    const id = randomUUID();
    await f.db.query(
      "INSERT INTO customers(id,name,email,password_hash) VALUES($1,'Account Customer','inventory@example.com','secret')",
      [id],
    );
    const order = await f.save({
      ...input(),
      customerId: id,
      customerName: "Untrusted override",
    });
    assert(order);
    assert.equal(order.customer_name, "Account Customer");
    await f.tx((db) => deleteCustomerByAdmin(db, id));
    const retained = await inventoryDetail(f.db, order.id, "snp");
    assert(retained);
    assert.equal(retained.customer_name, "Deleted customer");
    assert.equal(retained.customer_id, null);
    assert.equal(retained.sales_pence, 6500);
    await assert.rejects(
      f.save({ ...input(), customerId: id }),
      /existing customer/,
    );
  } finally {
    await f.pg.close();
  }
});

test("inventory filters reject malformed input and order lists paginate at twenty rows", async () => {
  for (const query of [
    "year=2026&month=13",
    "year=all&month=1",
    "year=1900",
    "page=-1",
    "page=10000",
    "status=forged",
  ])
    assert.throws(() => snpFilters(new URLSearchParams(query)), /Choose /);
  const f = await fixture();
  try {
    for (let i = 0; i < 22; i++)
      await f.save({ ...input(), customerName: `Customer ${i}` });
    const first = await inventoryData(
        f.db,
        snpFilters(new URLSearchParams("year=2026")),
      ),
      second = await inventoryData(
        f.db,
        snpFilters(new URLSearchParams("year=2026&page=1")),
      );
    assert.equal(first.orders.length, 20);
    assert.equal(second.orders.length, 2);
    assert.equal(first.total, 22);
    assert(
      !first.orders.some((order) =>
        second.orders.some((other) => order.id === other.id),
      ),
    );
  } finally {
    await f.pg.close();
  }
});

test("SNP and Elina have isolated orders, figures, years, rankings, edit boundaries and numbering", async () => {
  const f = await fixture();
  try {
    const requestId = randomUUID();
    const snp = await f.save({
      ...input(),
      requestId,
      customerName: "SNP Only",
      date: "2024-01-05",
    });
    const elina = await f.save({
      ...input(),
      account: "elina",
      requestId,
      customerName: "Elina Only",
      date: "2026-11-30",
      items: [{ ...row, cost: "5", selling: "120", quantity: "1" }],
    });
    assert(snp && elina);
    assert.equal(snp.number, 1);
    assert.equal(elina.number, 1);
    assert.notEqual(snp.id, elina.id);
    const get = (account: string) =>
      inventoryData(
        f.db,
        inventoryFilters(new URLSearchParams({ account, year: "all" })),
      );
    const a = await get("snp"),
      b = await get("elina");
    assert.equal(a.account, "snp");
    assert.equal(b.account, "elina");
    assert.equal(a.total, 1);
    assert.equal(b.total, 1);
    assert.equal(a.lifetime.sales_pence, 6500);
    assert.equal(b.lifetime.sales_pence, 12400);
    assert.equal(a.lifetime.cogs_pence, 2050);
    assert.equal(b.lifetime.cogs_pence, 500);
    assert.equal(a.lifetime.vat_pence, 1084);
    assert.equal(b.lifetime.vat_pence, 2067);
    assert.equal(a.topCustomers[0].name, "SNP Only");
    assert.equal(b.topCustomers[0].name, "Elina Only");
    assert.deepEqual(a.years, [2024]);
    assert.deepEqual(b.years, [2026]);
    assert.equal(await inventoryDetail(f.db, snp.id, "elina"), undefined);
    assert.equal(await inventoryDetail(f.db, elina.id, "snp"), undefined);
    await assert.rejects(
      f.save({
        ...input(),
        account: "elina",
        id: snp.id,
        version: snp.version,
      }),
      /Order not found/,
    );
    assert.equal((await inventoryDetail(f.db, snp.id, "snp"))?.version, 1);
    const snp2 = await f.save(input()),
      elina2 = await f.save({ ...input(), account: "elina" });
    assert.equal(snp2?.number, 2);
    assert.equal(elina2?.number, 2);
    await assert.rejects(
      f.save({ ...input(), account: undefined }),
      /business account/,
    );
    await assert.rejects(
      f.save({ ...input(), account: "unknown" }),
      /business account/,
    );
    assert.throws(
      () => inventoryFilters(new URLSearchParams("year=2026")),
      /business account/,
    );
    assert.throws(
      () => inventoryFilters(new URLSearchParams("account=unknown")),
      /business account/,
    );
    const customer = randomUUID();
    await f.db.query(
      "INSERT INTO customers(id,name,email,password_hash) VALUES($1,'SNP Contact','only@snp.example','secret')",
      [customer],
    );
    const linked = await f.save({ ...input(), account: "elina", customerId: customer });
    assert.equal(linked?.customer_id, customer);
    assert.equal(linked?.customer_name, "SNP Contact");
    assert.equal((await get("elina")).total, 3);
    assert.equal((await get("snp")).total, 2);
  } finally {
    await f.pg.close();
  }
});


test("admin-created customers are shared, duplicate-safe and do not grant unverified access", async () => {
  const f = await fixture();
  try {
    const customer = await createAdminCustomer(f.db, { name: " Shared Customer ", email: " SHARED@example.com ", tiktokId: "@shared" });
    assert.equal(customer.name, "Shared Customer");
    assert.equal(customer.email, "shared@example.com");
    assert.equal(customer.email_verified, false);
    assert.equal(customer.tiktok_id, "shared");
    for (const account of ["snp", "elina"]) {
      const matches = await searchInventoryCustomers(f.db, "SHARED@", account);
      assert.equal(matches[0].id, customer.id);
      const saved = await f.save({ ...input(), account, customerId: customer.id });
      assert.equal(saved?.customer_id, customer.id);
      assert.equal(saved?.customer_name, "Shared Customer");
    }
    await assert.rejects(createAdminCustomer(f.db, { name: "Override", email: "shared@example.com" }), /already exists/);
    const record = (await f.db.query("SELECT * FROM customers WHERE id=$1", [customer.id])).rows[0];
    assert.equal(record.name, "Shared Customer");
    assert.equal(await checkPassword("shared@example.com", record.password_hash), false);
    await assert.rejects(createAdminCustomer(f.db, { name: "A", email: "ok@example.com" }), /customer name/);
    await assert.rejects(createAdminCustomer(f.db, { name: "Valid", email: "bad" }), /email address/);
    await f.tx(db => deleteCustomerByAdmin(db, customer.id));
    const elina = await inventoryData(f.db, inventoryFilters(new URLSearchParams("account=elina&year=all")));
    assert.equal(elina.orders[0].customer_name, "Deleted customer");
    assert.equal(elina.orders[0].customer_id, null);
    assert.equal(elina.lifetime.sales_pence, 6500);
  } finally { await f.pg.close(); }
});

test("Royal Mail tracking marks inventory orders Dispatched without changing accounts, amounts or sending notifications", async()=>{
 const {saveInventoryTracking}=await import('../lib/inventory-tracking.ts');const f=await fixture();try{
  const created=await f.save(input());assert(created);
  const save=(id:string,value:Record<string,unknown>)=>f.tx(db=>saveInventoryTracking(db,id,value));
  const fields={account:'snp',version:created.version,tracking:' ab 123-456-789 gb '};
  const dispatched=await save(created.id,fields);assert(dispatched);
  assert.equal(dispatched.royal_mail_tracking,'AB123456789GB');assert.equal(dispatched.delivery_status,'in_transit');assert(dispatched.dispatched_at);assert.equal(dispatched.version,2);
  assert.equal(dispatched.sales_pence,created.sales_pence);assert.equal(dispatched.cogs_pence,created.cogs_pence);assert.equal(dispatched.vat_pence,created.vat_pence);
  assert.equal((await save(created.id,fields))?.version,2);
  await assert.rejects(save(created.id,{...fields,account:'elina'}),/Order not found/);
  await assert.rejects(save(created.id,{...fields,tracking:'ZZ123456789GB'}),/order changed/);
  await assert.rejects(save(created.id,{...fields,version:2,tracking:'<script>'}),/tracking number/);
  const delivered=await f.save({...input(),id:created.id,version:2,deliveryStatus:'delivered'});assert(delivered);
  assert.equal(delivered.royal_mail_tracking,'AB123456789GB');
  const correction=await save(created.id,{account:'snp',version:delivered.version,tracking:'ZZ123456789GB'});assert(correction);
  assert.equal(correction.delivery_status,'delivered');assert.equal(String(correction.dispatched_at),String(dispatched.dispatched_at));
  const cancelled=await f.save({...input(),id:created.id,version:correction.version,deliveryStatus:'cancelled'});assert(cancelled);
  await assert.rejects(save(created.id,{account:'snp',version:cancelled.version,tracking:'XX123456789GB'}),/active order/);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM notifications')).rows[0].n,0);
 }finally{await f.pg.close();}
});

test("full inventory order saves normalise tracking and preserve it for older clients",async()=>{
 const f=await fixture();try{
  const fields={...input(),royalMailTracking:'ab 123456789 gb'};
  const created=await f.save(fields);assert(created);assert.equal(created.delivery_status,'in_transit');assert.equal(created.royal_mail_tracking,'AB123456789GB');assert(created.dispatched_at);
  assert.equal((await f.save(fields))?.id,created.id);
  const updated=await f.save({...input(),id:created.id,version:created.version,deliveryStatus:'packing'});assert(updated);assert.equal(updated.delivery_status,'in_transit');assert.equal(updated.royal_mail_tracking,'AB123456789GB');
  const cleared=await f.save({...input(),id:created.id,version:updated.version,royalMailTracking:'',deliveryStatus:'packing'});assert(cleared);assert.equal(cleared.royal_mail_tracking,null);assert.equal(cleared.delivery_status,'packing');
  await assert.rejects(f.save({...input(),royalMailTracking:'bad'}),/tracking number/);
  await assert.rejects(f.save({...input(),royalMailTracking:'AB123456789GB',deliveryStatus:'cancelled'}),/active order/);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM inventory_orders')).rows[0].n,1);
 }finally{await f.pg.close();}
});

test("Dispatch customer filters retrieve the same scoped inventory orders with correct counts",async()=>{
 const f=await fixture();try{
  const one=randomUUID(),two=randomUUID();for(const id of [one,two])await f.db.query("INSERT INTO customers(id,name,email,password_hash) VALUES($1,'Same name',$2,'hash')",[id,`${id}@example.com`]);
  await f.save({...input(),customerId:one});await f.save({...input(),customerId:two});await f.save({...input(),account:'elina',customerId:one});
  const get=(account:string)=>inventoryData(f.db,inventoryFilters(new URLSearchParams({account,customerId:one})));
  const snp=await get('snp'),elina=await get('elina');assert.equal(snp.total,1);assert.equal(elina.total,1);assert.equal(snp.orders[0].customer_id,one);assert.equal(elina.orders[0].account,'elina');
  assert.equal(snp.summary.sales_pence,6500);assert.throws(()=>inventoryFilters(new URLSearchParams('account=snp&customerId=bad')),/customer filter/);
 }finally{await f.pg.close();}
});
