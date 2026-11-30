-- Customer contacts are shared across Dispatch and both inventory businesses.
-- Orders and accounting figures remain scoped to their business account.
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_customer_account_check;
