-- Requested £4 shipping applies to both existing and new inventory orders.
ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS shipping_pence integer NOT NULL DEFAULT 0;
UPDATE inventory_orders SET shipping_pence=400,sales_pence=sales_pence+400,
 vat_pence=vat_pence+CASE WHEN vat_enabled THEN 67 ELSE 0 END,
 version=version+1,updated_at=now() WHERE shipping_pence=0;
ALTER TABLE inventory_orders ALTER COLUMN shipping_pence SET DEFAULT 400;
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_shipping_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_shipping_check CHECK(shipping_pence=400);
