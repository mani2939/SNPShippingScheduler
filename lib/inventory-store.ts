import {
  inventoryAccount,
  type InventoryAccount,
} from "./inventory-accounts.ts";
import { trackingNumber } from "./tracking.ts";
import { randomUUID, createHash } from "node:crypto";
import type { CustomerDB } from "./customer-store.ts";
import {
  inventoryTotals,
  inventoryShippingPence,
  validateInventoryItems,
  paymentStatuses,
  deliveryStatuses,
  type InventoryItem,
  type InventoryTotals,
} from "./inventory-calculations.ts";
export const inventoryUUID = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export type InventoryOrder = InventoryTotals & {
  id: string;
  account: InventoryAccount;
  shipping_pence: number;
  royal_mail_tracking: string | null;
  dispatched_at: string | null;
  number: number;
  customer_id: string | null;
  customer_name: string;
  order_date: string;
  vat_enabled: boolean;
  payment_status: keyof typeof paymentStatuses;
  delivery_status: keyof typeof deliveryStatuses;
  version: number;
  created_at: string;
  updated_at: string;
};
export type InventoryDetail = InventoryOrder & { items: InventoryItem[] };
export type InventorySummary = InventoryTotals & {
  order_count: number;
  cancelled_count: number;
  unpaid_count: number;
  customer_count: number;
};
export type InventoryMonth = InventoryTotals & {
  month: number;
  order_count: number;
};
export type InventoryCustomer = {
  name: string;
  order_count: number;
  sales_pence: number;
  profit_pence: number;
};
export type InventoryData = {
  account: InventoryAccount;
  orders: InventoryOrder[];
  total: number;
  page: number;
  summary: InventorySummary;
  lifetime: InventorySummary;
  monthly: InventoryMonth[];
  topCustomers: InventoryCustomer[];
  years: number[];
  reportYear: number;
};
const numberFields = [
  "number",
  "shipping_pence",
  "sales_pence",
  "cogs_pence",
  "vat_pence",
  "profit_pence",
  "item_count",
  "order_count",
  "cancelled_count",
  "unpaid_count",
  "customer_count",
  "total",
];
function numeric<T>(row: Record<string, unknown>): T {
  const result = { ...row };
  for (const field of numberFields)
    if (field in result) result[field] = Number(result[field]);
  return result as T;
}
const columns =
  "id,account,number,shipping_pence,customer_id,customer_name,order_date::text,royal_mail_tracking,dispatched_at,vat_enabled,payment_status,delivery_status,sales_pence,cogs_pence,vat_pence,(sales_pence-vat_pence-cogs_pence) AS profit_pence,item_count,version,created_at,updated_at";
export async function inventoryDetail(
  db: CustomerDB,
  id: string,
  account: InventoryAccount,
): Promise<InventoryDetail | undefined> {
  inventoryAccount(account);
  if (!inventoryUUID(id)) return undefined;
  const row = (
    await db.query(
      `SELECT ${columns} FROM inventory_orders WHERE id=$1 AND account=$2`,
      [id, account],
    )
  ).rows[0];
  if (!row) return undefined;
  const items = (
    await db.query(
      "SELECT description,quantity,cost_pence,selling_pence,vat_pence FROM inventory_order_items WHERE order_id=$1 ORDER BY position",
      [id],
    )
  ).rows.map((item: Record<string, unknown>) => numeric<InventoryItem>(item));
  return { ...numeric<InventoryOrder>(row), items };
}
export function inventoryFilters(params: URLSearchParams) {
  const account = inventoryAccount(params.get("account"));
  const rawYear = params.get("year") || "all",
    rawMonth = params.get("month") || "all",
    rawPage = params.get("page") || "0";
  const search = (params.get("search") || "").trim();
  const status = params.get("status") || "all";
  const customerId = params.get("customerId") || null;
  if (customerId && !inventoryUUID(customerId)) throw Error("Choose a valid customer filter.");
  if (
    rawYear !== "all" &&
    (!/^\d{4}$/.test(rawYear) ||
      Number(rawYear) < 2000 ||
      Number(rawYear) > 2100)
  )
    throw Error("Choose a valid report year.");
  if (
    rawMonth !== "all" &&
    (!/^(?:[1-9]|1[0-2])$/.test(rawMonth) || rawYear === "all")
  )
    throw Error("Choose a year and valid month.");
  if (!/^\d{1,4}$/.test(rawPage) || search.length > 100)
    throw Error("Choose valid order filters.");
  if (status !== "all" && !Object.hasOwn(deliveryStatuses, status))
    throw Error("Choose a valid delivery status.");
  return {
    account,
    customerId,
    year: rawYear === "all" ? null : Number(rawYear),
    month: rawMonth === "all" ? null : Number(rawMonth),
    page: Number(rawPage),
    search,
    status,
  };
}
const summarySQL = `COUNT(*) FILTER(WHERE delivery_status<>'cancelled') AS order_count,
 COUNT(*) FILTER(WHERE delivery_status='cancelled') AS cancelled_count,
 COUNT(*) FILTER(WHERE delivery_status<>'cancelled' AND payment_status='unpaid') AS unpaid_count,
 COUNT(DISTINCT COALESCE(customer_id::text,lower(customer_name))) FILTER(WHERE delivery_status<>'cancelled') AS customer_count,
 COALESCE(SUM(sales_pence) FILTER(WHERE delivery_status<>'cancelled'),0) AS sales_pence,
 COALESCE(SUM(cogs_pence) FILTER(WHERE delivery_status<>'cancelled'),0) AS cogs_pence,
 COALESCE(SUM(vat_pence) FILTER(WHERE delivery_status<>'cancelled'),0) AS vat_pence,
 COALESCE(SUM(sales_pence-vat_pence-cogs_pence) FILTER(WHERE delivery_status<>'cancelled'),0) AS profit_pence,
 COALESCE(SUM(item_count) FILTER(WHERE delivery_status<>'cancelled'),0) AS item_count`;
export async function inventoryData(
  db: CustomerDB,
  filter: ReturnType<typeof inventoryFilters>,
): Promise<InventoryData> {
  inventoryAccount(filter.account);
  const where = `WHERE account=$5 AND ($1::int IS NULL OR (order_date>=make_date($1,1,1) AND order_date<make_date($1+1,1,1)))
    AND ($2::int IS NULL OR EXTRACT(MONTH FROM order_date)=$2)
    AND ($3='' OR strpos(lower(customer_name||' '||number::text),lower($3))>0)
    AND ($4='all' OR delivery_status=$4)
    AND ($6::uuid IS NULL OR customer_id=$6)`;
  const values = [
    filter.year,
    filter.month,
    filter.search,
    filter.status,
    filter.account,
    filter.customerId,
  ];
  const reportYear =
    filter.year ||
    Number(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/London",
        year: "numeric",
      }).format(new Date()),
    );
  // These reads share one repeatable-read transaction and its single connection.
  const orders = await db.query(
    `SELECT ${columns} FROM inventory_orders ${where} ORDER BY order_date DESC,number DESC LIMIT 20 OFFSET $7`,
    [...values, filter.page * 20],
  );
  const total = await db.query(
    `SELECT count(*) AS total FROM inventory_orders ${where}`,
    values,
  );
  const summary = await db.query(
    `SELECT ${summarySQL} FROM inventory_orders ${where}`,
    values,
  );
  const lifetime = await db.query(
    `SELECT ${summarySQL} FROM inventory_orders WHERE account=$1`,
    [filter.account],
  );
  const monthly = await db.query(
    `SELECT EXTRACT(MONTH FROM order_date)::int AS month,${summarySQL} FROM inventory_orders WHERE account=$2 AND order_date>=make_date($1,1,1) AND order_date<make_date($1+1,1,1) GROUP BY 1 ORDER BY 1`,
    [reportYear, filter.account],
  );
  const top = await db.query(
    `SELECT MIN(customer_name) AS name,count(*) AS order_count,SUM(sales_pence) AS sales_pence,SUM(sales_pence-vat_pence-cogs_pence) AS profit_pence FROM inventory_orders ${where} AND delivery_status<>'cancelled' GROUP BY COALESCE(customer_id::text,lower(customer_name)) ORDER BY sales_pence DESC,name LIMIT 10`,
    values,
  );
  const years = await db.query(
    "SELECT DISTINCT EXTRACT(YEAR FROM order_date)::int AS year FROM inventory_orders WHERE account=$1 ORDER BY year DESC",
    [filter.account],
  );
  const zero = {
    sales_pence: 0,
    cogs_pence: 0,
    vat_pence: 0,
    profit_pence: 0,
    item_count: 0,
    order_count: 0,
  };
  return {
    account: filter.account,
    orders: orders.rows.map((row) => numeric<InventoryOrder>(row)),
    total: Number(total.rows[0].total),
    page: filter.page,
    summary: numeric<InventorySummary>(summary.rows[0]),
    lifetime: numeric<InventorySummary>(lifetime.rows[0]),
    monthly: Array.from({ length: 12 }, (_, index) => ({
      ...zero,
      ...numeric<InventoryMonth>(
        monthly.rows.find((row) => row.month === index + 1) || {},
      ),
      month: index + 1,
    })),
    topCustomers: top.rows.map((row) => numeric<InventoryCustomer>(row)),
    years: years.rows.map((row) => row.year),
    reportYear,
  };
}
export async function saveInventoryOrder(
  db: CustomerDB,
  input: Record<string, unknown>,
) {
  const account = inventoryAccount(input.account);
  if (!inventoryUUID(input.requestId))
    throw Error("Enter a valid order request.");
  const id = input.id;
  if (id !== undefined && !inventoryUUID(id))
    throw Error("Choose a valid order.");
  if (
    typeof input.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
    isNaN(Date.parse(input.date)) ||
    new Date(input.date).toISOString().slice(0, 10) !== input.date ||
    input.date < "2000-01-01" ||
    input.date > "2100-12-31"
  )
    throw Error("Enter a valid order date between 2000 and 2100.");
  if (typeof input.vatEnabled !== "boolean")
    throw Error("Choose whether VAT applies to this order.");
  if (
    typeof input.paymentStatus !== "string" ||
    !Object.hasOwn(paymentStatuses, input.paymentStatus) ||
    typeof input.deliveryStatus !== "string" ||
    !Object.hasOwn(deliveryStatuses, input.deliveryStatus)
  )
    throw Error("Choose valid payment and delivery statuses.");
  const trackingProvided = Object.hasOwn(input, "royalMailTracking");
  const tracking = !trackingProvided || input.royalMailTracking === "" || input.royalMailTracking === null ? null : trackingNumber(input.royalMailTracking);
  let deliveryStatus = input.deliveryStatus;
  if (tracking && !["delivered", "cancelled"].includes(deliveryStatus)) deliveryStatus = "in_transit";
  const items = validateInventoryItems(input.items, input.vatEnabled),
    totals = inventoryTotals(items, inventoryShippingPence, input.vatEnabled);
  let customerId: string | null = null,
    customerName: string;
  if (input.customerId) {
    if (!inventoryUUID(input.customerId))
      throw Error("Choose a valid customer.");
    const customer = (
      await db.query("SELECT name FROM customers WHERE id=$1 FOR SHARE", [
        input.customerId,
      ])
    ).rows[0];
    if (!customer) throw Error("Choose an existing customer.");
    customerId = input.customerId;
    customerName = customer.name;
  } else {
    if (
      typeof input.customerName !== "string" ||
      input.customerName.trim().length < 2 ||
      input.customerName.trim().length > 100 ||
      /[\u0000-\u001f\u007f]/.test(input.customerName)
    )
      throw Error("Enter a customer name of 2–100 characters.");
    customerName = input.customerName.trim();
  }
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify([
        customerId,
        customerName,
        input.date,
        input.vatEnabled,
        input.paymentStatus,
        deliveryStatus,
        items,
        ...(tracking ? [tracking] : []),
      ]),
    )
    .digest("hex");
  // One lock per request makes retries idempotent even during concurrent requests.
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    "inventory:" + account + ":" + input.requestId,
  ]);
  if (!id) {
    const existing = (
      await db.query(
        "SELECT id,request_hash FROM inventory_orders WHERE request_id=$1 AND account=$2",
        [input.requestId, account],
      )
    ).rows[0];
    if (existing) {
      if (existing.request_hash !== requestHash)
        throw Error(
          "This order request changed. Reload orders before creating another order.",
        );
      return inventoryDetail(db, existing.id, account);
    }
  }
  const orderId = id || randomUUID();
  const params = [
    orderId,
    customerId,
    customerName,
    input.date,
    input.vatEnabled,
    input.paymentStatus,
    deliveryStatus,
    totals.sales_pence,
    totals.cogs_pence,
    totals.vat_pence,
    totals.item_count,
  ];
  if (id) {
    if (!Number.isInteger(input.version) || Number(input.version) < 1)
      throw Error("Choose a valid order version.");
    const current = (
      await db.query(
        "SELECT version,royal_mail_tracking FROM inventory_orders WHERE id=$1 AND account=$2 FOR UPDATE",
        [id, account],
      )
    ).rows[0];
    if (!current) throw Error("Order not found.");
    if (current.version !== input.version)
      throw Error(
        "This order changed in another window. Close it and reopen before editing.",
      );
    const savedTracking = trackingProvided ? tracking : current.royal_mail_tracking;
    if (deliveryStatus === "cancelled" && savedTracking && savedTracking !== current.royal_mail_tracking) throw Error("Choose an active order before adding tracking.");
    if (savedTracking && !["delivered", "cancelled"].includes(deliveryStatus)) params[6] = "in_transit";
    await db.query(
      `UPDATE inventory_orders SET customer_id=$2,customer_name=$3,order_date=$4,vat_enabled=$5,payment_status=$6,delivery_status=$7,sales_pence=$8,cogs_pence=$9,vat_pence=$10,item_count=$11,royal_mail_tracking=$13,dispatched_at=CASE WHEN $13::text IS NOT NULL AND $7<>'cancelled' THEN COALESCE(dispatched_at,now()) ELSE dispatched_at END,version=version+1,updated_at=now() WHERE id=$1 AND account=$12`,
      [...params, account, savedTracking],
    );
    await db.query("DELETE FROM inventory_order_items WHERE order_id=$1", [id]);
  } else {
    if (deliveryStatus === "cancelled" && tracking) throw Error("Choose an active order before adding tracking.");
    const counter = (
      await db.query(
        "UPDATE inventory_accounts SET next_order_number=next_order_number+1 WHERE id=$1 RETURNING next_order_number-1 AS number",
        [account],
      )
    ).rows[0];
    if (!counter) throw Error("Choose a valid business account.");
    await db.query(
      `INSERT INTO inventory_orders(id,customer_id,customer_name,order_date,vat_enabled,payment_status,delivery_status,sales_pence,cogs_pence,vat_pence,item_count,request_id,request_hash,account,number,royal_mail_tracking,dispatched_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,CASE WHEN $16::text IS NOT NULL THEN now() ELSE NULL END)`,
      [...params, input.requestId, requestHash, account, counter.number, tracking],
    );
  }
  for (const [position, item] of items.entries())
    await db.query(
      "INSERT INTO inventory_order_items(id,order_id,position,description,quantity,cost_pence,selling_pence,vat_pence) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        randomUUID(),
        orderId,
        position,
        item.description,
        item.quantity,
        item.cost_pence,
        item.selling_pence,
        item.vat_pence,
      ],
    );
  return inventoryDetail(db, orderId, account);
}
