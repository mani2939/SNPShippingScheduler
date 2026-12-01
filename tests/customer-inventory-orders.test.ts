import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { CustomerDB } from "../lib/customer-store.ts";
import { saveInventoryOrder } from "../lib/inventory-store.ts";
import { customerInventoryOrders,customerInventoryInvoice } from "../lib/customer-inventory-orders.ts";
async function fixture(){
 const pg=new PGlite();await pg.exec(await readFile(new URL('../lib/schema.sql',import.meta.url),'utf8'));
 const db={query:async(sql:string,values?:unknown[])=>{const r=await pg.query(sql,values);return {...r,rowCount:r.rows.length};}} as unknown as CustomerDB;
 const owner=randomUUID(),other=randomUUID();for(const [i,id] of [owner,other].entries())await db.query("INSERT INTO customers(id,name,email,password_hash,email_verified) VALUES($1,'Same Name',$2,'hash',true)",[id,`customer${i}@example.com`]);
 async function save(customerId:string|null,account='snp',extra:Record<string,unknown>={}){await pg.exec('BEGIN');try{const r=await saveInventoryOrder(db,{account,requestId:randomUUID(),date:'2026-12-01',customerId:customerId||undefined,customerName:'Same Name',vatEnabled:true,paymentStatus:'paid',deliveryStatus:'unfulfilled',items:[{description:'Premium necklace',quantity:'2',cost:'99.98',selling:'30'}],...extra});await pg.exec('COMMIT');return r!;}catch(e){await pg.exec('ROLLBACK');throw e;}}
 return {pg,db,owner,other,save};
}
test('customer inventory history includes only linked purchases across both businesses, without internal figures',async()=>{
 const f=await fixture();try{
  await f.save(f.owner);await f.save(f.owner,'elina',{royalMailTracking:'AB123456789GB'});await f.save(f.other);await f.save(null);
  const result=await customerInventoryOrders(f.db,f.owner);assert.equal(result.orders.length,2);assert.deepEqual(new Set(result.orders.map(o=>o.account)),new Set(['snp','elina']));
  for(const o of result.orders){assert.equal(o.total_pence,6400);assert.equal(o.shipping_pence,400);assert.deepEqual(Object.keys(o).sort(),['id','account','number','order_date','total_pence','shipping_pence','item_count','delivery_status','royal_mail_tracking'].sort());}
  assert(!JSON.stringify(result).includes('cost'));assert(!JSON.stringify(result).includes('profit'));assert(!JSON.stringify(result).includes('request_hash'));assert(!JSON.stringify(result).includes(f.other));
  assert.equal(result.orders.find(o=>o.account==='elina')?.delivery_status,'in_transit');assert.equal(result.orders.find(o=>o.account==='elina')?.royal_mail_tracking,'AB123456789GB');
  assert.equal(result.hasLegacyOrders,false);await f.db.query("INSERT INTO customer_orders(id,customer_id,order_date,total_pence,item_count) VALUES($1,$2,'2026-12-01',1000,1)",[randomUUID(),f.owner]);
  assert.equal((await customerInventoryOrders(f.db,f.owner)).hasLegacyOrders,true);
 }finally{await f.pg.close();}
});
test('customer invoices require exact ownership and expose only the customer-facing PDF model',async()=>{
 const f=await fixture();try{
  const owned=await f.save(f.owner,'elina'),foreign=await f.save(f.other),manual=await f.save(null);
  assert.equal(await customerInventoryInvoice(f.db,f.owner,foreign.id),null);assert.equal(await customerInventoryInvoice(f.db,f.owner,manual.id),null);assert.equal(await customerInventoryInvoice(f.db,f.owner,'invalid'),null);assert.equal(await customerInventoryInvoice(f.db,f.owner,randomUUID()),null);
  const invoice=await customerInventoryInvoice(f.db,f.owner,owned.id);assert(invoice);assert.equal(invoice.account,'elina');assert.equal(invoice.email,'customer0@example.com');assert.equal(invoice.total,6400);assert.equal(invoice.shipping,400);
  assert.deepEqual(invoice.items,[{description:'Premium necklace',quantity:2,price:3000}]);assert(!JSON.stringify(invoice).includes('cost'));assert(!JSON.stringify(invoice).includes('profit'));assert(!JSON.stringify(invoice).includes('99.98'));
  await f.db.query('UPDATE inventory_orders SET customer_id=NULL WHERE id=$1',[owned.id]);assert.equal(await customerInventoryInvoice(f.db,f.owner,owned.id),null);
 }finally{await f.pg.close();}
});
test('customer inventory history paginates twenty rows and is updated from the same saved order',async()=>{
 const f=await fixture();try{
  for(let i=0;i<22;i++)await f.save(f.owner);
  const first=await customerInventoryOrders(f.db,f.owner,0),second=await customerInventoryOrders(f.db,f.owner,1);assert.equal(first.orders.length,20);assert.equal(first.hasMore,true);assert.equal(second.orders.length,2);assert.equal(second.hasMore,false);assert(!first.orders.some(a=>second.orders.some(b=>a.id===b.id)));
  await f.db.query("UPDATE inventory_orders SET delivery_status='in_transit',royal_mail_tracking='ZZ123456789GB' WHERE id=$1",[first.orders[0].id]);
  const refreshed=await customerInventoryOrders(f.db,f.owner);assert.equal(refreshed.orders[0].royal_mail_tracking,'ZZ123456789GB');assert.equal(refreshed.orders[0].delivery_status,'in_transit');
 }finally{await f.pg.close();}
});
