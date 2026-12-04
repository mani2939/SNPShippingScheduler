import { randomBytes, randomUUID } from "node:crypto";
import type { CustomerDB } from "./customer-store.ts";
import { hashPassword, normalEmail } from "./customer-password.ts";
import { normalCustomerPhone } from "./customer-phone.ts";
import { normalTikTokId } from "./customer-profile.ts";

export async function createAdminCustomer(db: CustomerDB, input: Record<string, unknown>) {
  if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(input.name))
    throw Error("Enter a customer name of 2–100 characters.");
  const email = input.email === undefined || input.email === null || (typeof input.email === "string" && !input.email.trim()) ? null : normalEmail(input.email);
  const phone = normalCustomerPhone(input.phone);
  if (!email && !phone) throw Error("Enter an email address or phone number.");
  const tiktok = normalTikTokId(input.tiktokId);
  // Email contacts can use the existing reset flow; phone-only contacts do not gain sign-in access.
  // No password is shared and no email or SMS is sent.
  const password = await hashPassword(randomBytes(48).toString("hex"));
  const result = await db.query(
    `INSERT INTO customers(id,name,email,password_hash,tiktok_id,phone)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING
     RETURNING id,name,email,email_verified,tiktok_id,phone`,
    [randomUUID(), input.name.trim(), email, password, tiktok, phone],
  );
  if (!result.rows[0]) throw Error("A customer with this email or phone number already exists. Search for their contact details and select them.");
  return result.rows[0];
}

export async function searchInventoryCustomers(db: CustomerDB, q: string, account: string) {
  return (await db.query(
    `SELECT id,name,email,phone FROM customers WHERE strpos(lower(concat_ws(' ',name,email,phone)),lower($1))>0 OR ($3<>'' AND strpos(regexp_replace(COALESCE(phone,''),'[^0-9]','','g'),$3)>0)
     UNION ALL SELECT NULL::uuid AS id,customer_name AS name,'' AS email,NULL::text AS phone FROM inventory_orders
     WHERE account=$2 AND customer_id IS NULL AND customer_name<>'Deleted customer' AND strpos(lower(customer_name),lower($1))>0
     GROUP BY customer_name ORDER BY name,id LIMIT 20`, [q, account, q.replace(/[^0-9]/g, "").replace(/^00/, "").replace(/^0/, "")],
  )).rows;
}
