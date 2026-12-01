ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS royal_mail_tracking text;
ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_tracking_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_tracking_check
 CHECK (royal_mail_tracking IS NULL OR royal_mail_tracking ~ '^[A-Z0-9]{8,35}$');
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_tracking_status_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_tracking_status_check
 CHECK (royal_mail_tracking IS NULL OR delivery_status IN ('in_transit','delivered','cancelled'));
