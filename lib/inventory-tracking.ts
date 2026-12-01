import type { CustomerDB } from "./customer-store.ts";
import { inventoryAccount } from "./inventory-accounts.ts";
import { inventoryDetail, inventoryUUID } from "./inventory-store.ts";
import { trackingNumber } from "./tracking.ts";
// Authenticated admin endpoint only; caller provides a transaction.
export async function saveInventoryTracking(db: CustomerDB, id: string, input: Record<string, unknown>) {
  const account=inventoryAccount(input.account),tracking=trackingNumber(input.tracking);
  if(!inventoryUUID(id))throw Error("Order not found.");
  if(!Number.isInteger(input.version)||Number(input.version)<1)throw Error("Choose a valid order version.");
  const current=(await db.query("SELECT version,delivery_status,royal_mail_tracking FROM inventory_orders WHERE id=$1 AND account=$2 FOR UPDATE",[id,account])).rows[0];
  if(!current)throw Error("Order not found.");
  if(current.delivery_status==='cancelled')throw Error("Choose an active order before adding tracking.");
  // A retry after a lost response is safe if the tracking already matches.
  if(current.royal_mail_tracking===tracking)return inventoryDetail(db,id,account);
  if(current.version!==input.version)throw Error("This order changed. Refresh orders before saving tracking.");
  await db.query(`UPDATE inventory_orders SET royal_mail_tracking=$3,
    delivery_status=CASE WHEN delivery_status='delivered' THEN 'delivered' ELSE 'in_transit' END,
    dispatched_at=COALESCE(dispatched_at,now()),version=version+1,updated_at=now() WHERE id=$1 AND account=$2`,[id,account,tracking]);
  return inventoryDetail(db,id,account);
}
