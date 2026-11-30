CREATE TABLE IF NOT EXISTS inventory_accounts (
 id text PRIMARY KEY CHECK (id IN ('snp','elina')),
 name text NOT NULL,
 next_order_number bigint NOT NULL DEFAULT 1 CHECK (next_order_number>0)
);
INSERT INTO inventory_accounts(id,name) VALUES ('snp','SNP'),('elina','Elina Luxe Ltd.') ON CONFLICT(id) DO NOTHING;
-- All pre-existing financial records belong to the original SNP workspace.
ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS account text NOT NULL DEFAULT 'snp' REFERENCES inventory_accounts(id);
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_request_id_key;
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_number_key;
ALTER TABLE inventory_orders ALTER COLUMN number DROP IDENTITY IF EXISTS;
ALTER TABLE inventory_orders ALTER COLUMN number SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_orders_account_request ON inventory_orders(account,request_id);
CREATE UNIQUE INDEX IF NOT EXISTS inventory_orders_account_number ON inventory_orders(account,number);
CREATE INDEX IF NOT EXISTS inventory_orders_account_date ON inventory_orders(account,order_date DESC,number DESC);
-- Preserve existing order numbers and advance each independent counter safely.
UPDATE inventory_accounts a SET next_order_number=GREATEST(a.next_order_number,
 COALESCE((SELECT max(o.number)+1 FROM inventory_orders o WHERE o.account=a.id),1));
-- Registered dispatch customers are SNP contacts. Elina keeps its own order contacts.
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_customer_account_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_customer_account_check CHECK (account='snp' OR customer_id IS NULL);
ALTER TABLE inventory_orders ALTER COLUMN account DROP DEFAULT;
