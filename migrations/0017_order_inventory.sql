CREATE TABLE IF NOT EXISTS inventory_orders (
 id uuid PRIMARY KEY,
 request_id uuid UNIQUE NOT NULL,
 request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
 customer_name text NOT NULL CHECK (char_length(customer_name) BETWEEN 2 AND 100),
 order_date date NOT NULL,
 vat_enabled boolean NOT NULL DEFAULT false,
 payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('paid','unpaid')),
 delivery_status text NOT NULL DEFAULT 'unfulfilled' CHECK (delivery_status IN ('unfulfilled','packing','in_transit','delivered','cancelled')),
 sales_pence bigint NOT NULL CHECK (sales_pence BETWEEN 0 AND 9999999999),
 cogs_pence bigint NOT NULL CHECK (cogs_pence BETWEEN 0 AND 9999999999),
 vat_pence bigint NOT NULL CHECK (vat_pence >= 0 AND vat_pence <= sales_pence),
 item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 999900),
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (vat_enabled OR vat_pence=0)
);
CREATE INDEX IF NOT EXISTS inventory_orders_date ON inventory_orders(order_date DESC,number DESC);
CREATE INDEX IF NOT EXISTS inventory_orders_customer ON inventory_orders(customer_id);
CREATE TABLE IF NOT EXISTS inventory_order_items (
 id uuid PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES inventory_orders(id) ON DELETE CASCADE,
 position smallint NOT NULL CHECK (position BETWEEN 0 AND 99),
 description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
 cost_pence integer NOT NULL CHECK (cost_pence BETWEEN 0 AND 99999999),
 selling_pence integer NOT NULL CHECK (selling_pence BETWEEN 0 AND 99999999),
 vat_pence bigint NOT NULL CHECK (vat_pence >= 0 AND vat_pence <= selling_pence::bigint*quantity),
 UNIQUE(order_id,position)
);
