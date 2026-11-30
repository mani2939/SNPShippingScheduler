import { randomBytes, randomUUID } from "node:crypto";
import type { CustomerDB } from "./customer-store.ts";
import { hashPassword, normalEmail } from "./customer-password.ts";
import { normalTikTokId } from "./customer-profile.ts";

export async function createAdminCustomer(db: CustomerDB, input: Record<string, unknown>) {
  if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(input.name))
    throw Error("Enter a customer name of 2–100 characters.");
  const email = normalEmail(input.email);
  const tiktok = normalTikTokId(input.tiktokId);
  // An admin-created contact cannot sign in until they prove email ownership
  // through the existing password-reset flow. No password is shared or emailed.
  const password = await hashPassword(randomBytes(48).toString("hex"));
  const result = await db.query(
    `INSERT INTO customers(id,name,email,password_hash,tiktok_id)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING
     RETURNING id,name,email,email_verified,tiktok_id`,
    [randomUUID(), input.name.trim(), email, password, tiktok],
  );
  if (!result.rows[0]) throw Error("A customer with this email already exists. Search for their email and select them.");
  return result.rows[0];
}

export async function searchInventoryCustomers(db: CustomerDB, q: string, account: string) {
  return (await db.query(
    `SELECT id,name,email FROM customers WHERE strpos(lower(name||' '||email),lower($1))>0
     UNION ALL SELECT NULL::uuid AS id,customer_name AS name,'' AS email FROM inventory_orders
     WHERE account=$2 AND customer_id IS NULL AND customer_name<>'Deleted customer' AND strpos(lower(customer_name),lower($1))>0
     GROUP BY customer_name ORDER BY name,id LIMIT 20`, [q, account],
  )).rows;
}
