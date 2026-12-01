import type { CustomerDB } from "./customer-store.ts";
import type { InventoryAccount } from "./inventory-accounts.ts";
import type { deliveryStatuses } from "./inventory-calculations.ts";
import { inventoryDetail, inventoryUUID } from "./inventory-store.ts";
import { inventoryInvoiceData } from "./inventory-invoice.ts";
export type CustomerInventoryOrder = {
 id:string; account:InventoryAccount; number:number; order_date:string;
 total_pence:number; shipping_pence:number; item_count:number;
 delivery_status:keyof typeof deliveryStatuses; royal_mail_tracking:string|null;
};
// Explicit customer-safe columns. Never serialize inventoryDetail or SELECT *.
export async function customerInventoryOrders(db:CustomerDB,customerId:string,page=0){
 const result=await db.query(`SELECT id,account,number,order_date::text,sales_pence AS total_pence,
 shipping_pence,item_count,delivery_status,royal_mail_tracking FROM inventory_orders
 WHERE customer_id=$1 ORDER BY order_date DESC,created_at DESC,id DESC LIMIT 21 OFFSET $2`,[customerId,page*20]);
 const legacy=await db.query('SELECT EXISTS(SELECT 1 FROM customer_orders WHERE customer_id=$1) AS present',[customerId]);
 return {orders:result.rows.slice(0,20).map(row=>({...row,number:Number(row.number),total_pence:Number(row.total_pence)})) as CustomerInventoryOrder[],hasMore:result.rows.length>20,hasLegacyOrders:Boolean(legacy.rows[0].present)};
}
// Caller must use the verified session's customer ID and a repeatable-read
// transaction. Account is looked up from the owned order, never trusted from URL.
export async function customerInventoryInvoice(db:CustomerDB,customerId:string,orderId:string){
 if(!inventoryUUID(orderId))return null;
 const owned=(await db.query('SELECT account FROM inventory_orders WHERE id=$1 AND customer_id=$2',[orderId,customerId])).rows[0];
 if(!owned)return null;
 const order=await inventoryDetail(db,orderId,owned.account);
 if(!order||order.customer_id!==customerId)return null;
 const contact=(await db.query('SELECT c.email,a.address FROM customers c LEFT JOIN customer_addresses a ON a.customer_id=c.id AND a.is_default WHERE c.id=$1',[customerId])).rows[0];
 return inventoryInvoiceData(order,contact);
}
