CREATE TABLE IF NOT EXISTS settings (id integer PRIMARY KEY CHECK(id=1), value jsonb NOT NULL);
INSERT INTO settings(id,value) VALUES (1,'{"timezone":"Europe/London","horizon":42,"capacity":1,"slots":[{"id":"slot-1","label":"Slot 1"},{"id":"slot-2","label":"Slot 2"},{"id":"slot-3","label":"Slot 3"}]}') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS bookings (
 id uuid PRIMARY KEY, request_id uuid UNIQUE NOT NULL, reference text UNIQUE NOT NULL,
 name text NOT NULL, email text NOT NULL, dispatch_date text NOT NULL,
 slot text NOT NULL CHECK(slot IN ('slot-1','slot-2','slot-3')),
 timezone text NOT NULL, status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','dispatched','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (extract(isodow from dispatch_date::date) IN (1,2,3,4,5))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_slot ON bookings(dispatch_date,slot) WHERE status <> 'cancelled';
CREATE TABLE IF NOT EXISTS blocked_slots (dispatch_date text NOT NULL, slot text NOT NULL, PRIMARY KEY(dispatch_date,slot));
CREATE TABLE IF NOT EXISTS notifications (
 id bigserial PRIMARY KEY, booking_id uuid NOT NULL REFERENCES bookings(id), channel text NOT NULL CHECK(channel IN ('email','whatsapp')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','unknown')),
 attempts integer NOT NULL DEFAULT 0, provider_id text, last_error text, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(booking_id,channel)
);
CREATE TABLE IF NOT EXISTS rate_limits (key text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL);

-- Customer accounts: safe to apply to existing installations.
CREATE TABLE IF NOT EXISTS customers (
 id uuid PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL,
 password_hash text NOT NULL, email_verified boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS customer_sessions (
 token_hash text PRIMARY KEY, customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_sessions_owner ON customer_sessions(customer_id);
CREATE TABLE IF NOT EXISTS customer_tokens (
 token_hash text PRIMARY KEY, customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('verify','reset')), expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_tokens_owner ON customer_tokens(customer_id);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers(id);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS royal_mail_tracking text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
UPDATE bookings SET status='shipped' WHERE status='dispatched';
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN ('confirmed','being_packed','shipped','completed','cancelled'));

CREATE INDEX IF NOT EXISTS bookings_customer_active ON bookings(customer_id)
WHERE status IN ('confirmed','being_packed','shipped');

-- Preserve existing duplicate active bookings, but prevent any new ones.
-- Admins can finish the existing requests without silently cancelling customer work.
CREATE OR REPLACE FUNCTION snp_check_active_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id IS NULL OR NEW.status NOT IN ('confirmed','being_packed','shipped') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.customer_id IS NOT DISTINCT FROM NEW.customer_id
       AND OLD.status IN ('confirmed','being_packed','shipped') THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM id FROM customers WHERE id=NEW.customer_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM bookings WHERE customer_id=NEW.customer_id AND id<>NEW.id
             AND status IN ('confirmed','being_packed','shipped')) THEN
    RAISE EXCEPTION 'You already have an active booking. Please wait until it is completed or cancelled.'
      USING ERRCODE='23505', CONSTRAINT='one_active_booking_per_customer';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS snp_active_booking_guard ON bookings;
CREATE TRIGGER snp_active_booking_guard BEFORE INSERT OR UPDATE OF customer_id,status ON bookings
FOR EACH ROW EXECUTE FUNCTION snp_check_active_booking();

-- Urgent requests wait for a decision and do not take a dispatch place.
CREATE TABLE IF NOT EXISTS urgent_requests (
 id uuid PRIMARY KEY,
 request_id uuid UNIQUE NOT NULL,
 reference text UNIQUE NOT NULL,
 customer_id uuid NOT NULL REFERENCES customers(id),
 preferred_date text,
 reason text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
 assigned_date text,
 booking_id uuid UNIQUE REFERENCES bookings(id),
 notification_status text NOT NULL DEFAULT 'pending' CHECK (notification_status IN ('pending','sending','sent','failed','unknown')),
 notification_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 decided_at timestamptz,
 CHECK (preferred_date IS NULL OR preferred_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
 CHECK (char_length(reason) BETWEEN 10 AND 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_urgent_per_customer
 ON urgent_requests(customer_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS urgent_requests_queue ON urgent_requests(status,created_at DESC);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS urgent boolean NOT NULL DEFAULT false;
DO $$
DECLARE constraint_name text;
BEGIN
 FOR constraint_name IN
  SELECT conname FROM pg_constraint
  WHERE conrelid='bookings'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) ILIKE '%isodow%'
 LOOP EXECUTE format('ALTER TABLE bookings DROP CONSTRAINT %I', constraint_name); END LOOP;
END;
$$;
ALTER TABLE bookings ADD CONSTRAINT bookings_dispatch_day_check
 CHECK (urgent OR extract(isodow from dispatch_date::date) IN (1,2,3,4,5));

-- Serialized on customers.id, shared by both request paths.
CREATE OR REPLACE FUNCTION snp_check_active_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id IS NULL OR NEW.status NOT IN ('confirmed','being_packed','shipped') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.customer_id IS NOT DISTINCT FROM NEW.customer_id
     AND OLD.status IN ('confirmed','being_packed','shipped') THEN RETURN NEW; END IF;
  PERFORM id FROM customers WHERE id=NEW.customer_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM bookings WHERE customer_id=NEW.customer_id AND id<>NEW.id
             AND status IN ('confirmed','being_packed','shipped'))
     OR EXISTS (SELECT 1 FROM urgent_requests WHERE customer_id=NEW.customer_id AND status='pending') THEN
    RAISE EXCEPTION 'You already have an active booking or urgent request.'
      USING ERRCODE='23505', CONSTRAINT='one_active_booking_per_customer';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION snp_check_urgent_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status='pending' AND OLD.customer_id=NEW.customer_id THEN RETURN NEW; END IF;
  PERFORM id FROM customers WHERE id=NEW.customer_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM bookings WHERE customer_id=NEW.customer_id
             AND status IN ('confirmed','being_packed','shipped')) THEN
    RAISE EXCEPTION 'You already have an active booking or urgent request.'
      USING ERRCODE='23505', CONSTRAINT='one_active_booking_per_customer';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS snp_urgent_request_guard ON urgent_requests;
CREATE TRIGGER snp_urgent_request_guard BEFORE INSERT OR UPDATE OF customer_id,status ON urgent_requests
FOR EACH ROW EXECUTE FUNCTION snp_check_urgent_request();
-- Keep pending requests linked to verified customers. Completed rows retain only
-- an anonymous request ID and timestamps as a minimal processing record.
CREATE TABLE IF NOT EXISTS gdpr_erasure_requests (
 id uuid PRIMARY KEY,
 customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed')),
 requested_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_erasure_per_customer
 ON gdpr_erasure_requests(customer_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS gdpr_erasure_queue
 ON gdpr_erasure_requests(status,requested_at DESC);

CREATE TABLE IF NOT EXISTS customer_orders (
 id uuid PRIMARY KEY,
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 order_date text NOT NULL,
 total_pence integer NOT NULL CHECK (total_pence >= 400),
 shipping_pence integer NOT NULL DEFAULT 400 CHECK (shipping_pence = 400),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_orders_history ON customer_orders(customer_id, order_date DESC, number DESC);

CREATE TABLE IF NOT EXISTS order_photos (
 id uuid PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
 name text NOT NULL,
 content_type text NOT NULL CHECK(content_type IN ('image/jpeg','image/png','image/webp')),
 image bytea NOT NULL CHECK(octet_length(image) BETWEEN 1 AND 3145728),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_photos_order ON order_photos(order_id,created_at,id);

-- Historical orders retain an unknown count; new order creation requires a count.
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS item_count integer
 CHECK (item_count BETWEEN 1 AND 999999);

-- Keep old database photos readable during the rolling deployment and backfill.
ALTER TABLE order_photos ALTER COLUMN image DROP NOT NULL;
ALTER TABLE order_photos ADD COLUMN IF NOT EXISTS blob_pathname text;
ALTER TABLE order_photos DROP CONSTRAINT IF EXISTS order_photos_storage_present;
ALTER TABLE order_photos ADD CONSTRAINT order_photos_storage_present
 CHECK (image IS NOT NULL OR blob_pathname IS NOT NULL);
CREATE INDEX IF NOT EXISTS order_photos_retention ON order_photos(created_at);

-- Durable outbox: survives upload/commit failures and cascading account deletion.
CREATE TABLE IF NOT EXISTS photo_blob_deletions (
 pathname text PRIMARY KEY,
 not_before timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS photo_blob_deletions_due ON photo_blob_deletions(not_before);
CREATE OR REPLACE FUNCTION queue_deleted_photo_blob() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.blob_pathname IS NOT NULL THEN
  INSERT INTO photo_blob_deletions(pathname) VALUES(OLD.blob_pathname)
   ON CONFLICT(pathname) DO UPDATE SET not_before=now();
 END IF;
 RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS order_photos_queue_blob_deletion ON order_photos;
CREATE TRIGGER order_photos_queue_blob_deletion AFTER DELETE ON order_photos
 FOR EACH ROW EXECUTE FUNCTION queue_deleted_photo_blob();

-- Additional places exist only on an urgent booking; normal slots stay fixed.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_slot_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_slot_check CHECK (
 slot IN ('slot-1','slot-2','slot-3')
 OR (urgent AND slot ~ '^urgent-[1-9][0-9]*$')
);
-- Keep the existing unique (dispatch_date,slot) index for all active places.
CREATE TABLE IF NOT EXISTS customer_addresses (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  address jsonb NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_addresses_owner ON customer_addresses(customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS customer_addresses_default ON customer_addresses(customer_id) WHERE is_default;
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS shipping_address jsonb;
ALTER TABLE urgent_requests DROP CONSTRAINT IF EXISTS urgent_requests_status_check;
ALTER TABLE urgent_requests ADD CONSTRAINT urgent_requests_status_check
 CHECK (status IN ('pending','approved','rejected','cancelled'));

ALTER TABLE customers ADD COLUMN IF NOT EXISTS tiktok_id text;

-- Keep only hashes of admin bearer tokens so logout can revoke them server-side.
CREATE TABLE IF NOT EXISTS admin_sessions (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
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
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_customer_account_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_customer_account_check CHECK (account='snp' OR customer_id IS NULL);
ALTER TABLE inventory_orders ALTER COLUMN account DROP DEFAULT;

-- Customer contacts are shared across Dispatch and both inventory businesses.
-- Orders and accounting figures remain scoped to their business account.
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_customer_account_check;
-- Admin-created bookings can bypass scheduling restrictions without changing
-- the public calendar, existing bookings, or the urgent-request surcharge flag.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS admin_override boolean NOT NULL DEFAULT false;
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_dispatch_day_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_dispatch_day_check CHECK (
 admin_override OR urgent OR extract(isodow from dispatch_date::date) IN (1,2,3,4,5)
);
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_slot_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_slot_check CHECK (
 slot IN ('slot-1','slot-2','slot-3')
 OR (urgent AND slot ~ '^urgent-[1-9][0-9]*$')
 OR (admin_override AND slot ~ '^admin-[1-9][0-9]*$')
);
CREATE OR REPLACE FUNCTION snp_check_active_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.admin_override OR NEW.customer_id IS NULL OR NEW.status NOT IN ('confirmed','being_packed','shipped') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.customer_id IS NOT DISTINCT FROM NEW.customer_id
     AND OLD.status IN ('confirmed','being_packed','shipped') THEN RETURN NEW; END IF;
  PERFORM id FROM customers WHERE id=NEW.customer_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM bookings WHERE customer_id=NEW.customer_id AND id<>NEW.id
             AND status IN ('confirmed','being_packed','shipped'))
     OR EXISTS (SELECT 1 FROM urgent_requests WHERE customer_id=NEW.customer_id AND status='pending') THEN
    RAISE EXCEPTION 'You already have an active booking or urgent request.'
      USING ERRCODE='23505', CONSTRAINT='one_active_booking_per_customer';
  END IF;
  RETURN NEW;
END;
$$;
-- Requested £4 shipping applies to both existing and new inventory orders.
ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS shipping_pence integer NOT NULL DEFAULT 0;
UPDATE inventory_orders SET shipping_pence=400,sales_pence=sales_pence+400,
 vat_pence=vat_pence+CASE WHEN vat_enabled THEN 67 ELSE 0 END,
 version=version+1,updated_at=now() WHERE shipping_pence=0;
ALTER TABLE inventory_orders ALTER COLUMN shipping_pence SET DEFAULT 400;
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_shipping_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_shipping_check CHECK(shipping_pence=400);
ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS royal_mail_tracking text;
ALTER TABLE inventory_orders ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_tracking_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_tracking_check
 CHECK (royal_mail_tracking IS NULL OR royal_mail_tracking ~ '^[A-Z0-9]{8,35}$');
ALTER TABLE inventory_orders DROP CONSTRAINT IF EXISTS inventory_orders_tracking_status_check;
ALTER TABLE inventory_orders ADD CONSTRAINT inventory_orders_tracking_status_check
 CHECK (royal_mail_tracking IS NULL OR delivery_status IN ('in_transit','delivered','cancelled'));
CREATE TABLE IF NOT EXISTS accounting_banks (
 id uuid PRIMARY KEY, account text NOT NULL REFERENCES inventory_accounts(id),
 name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 80), institution text NOT NULL,
 reference text NOT NULL DEFAULT '', opening_date date NOT NULL, opening_pence bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account,id), UNIQUE(account,name)
);
CREATE TABLE IF NOT EXISTS accounting_journals (
 id uuid PRIMARY KEY, account text NOT NULL REFERENCES inventory_accounts(id),
 request_id uuid NOT NULL, request_hash text NOT NULL, entry_date date NOT NULL,
 description text NOT NULL CHECK(char_length(description) BETWEEN 2 AND 500),
 source text NOT NULL CHECK(source IN ('manual','csv','opening','journal','transfer')),
 bank_id uuid, category text NOT NULL, amount_pence bigint NOT NULL DEFAULT 0,
 vat_pence bigint NOT NULL DEFAULT 0 CHECK(vat_pence>=0), import_key text,
 voided boolean NOT NULL DEFAULT false, void_reason text, version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account,id), UNIQUE(account,request_id),
 UNIQUE(account,bank_id,import_key), FOREIGN KEY(account,bank_id) REFERENCES accounting_banks(account,id)
);
CREATE TABLE IF NOT EXISTS accounting_lines (
 id uuid PRIMARY KEY, account text NOT NULL, journal_id uuid NOT NULL,
 code text NOT NULL CHECK(code IN ('bank','sales','other_income','cogs','operating','depreciation','interest','tax_expense','equipment','inventory','receivables','payables','loans','vat','capital','opening','drawings','clearing')),
 bank_id uuid, amount_pence bigint NOT NULL CHECK(amount_pence<>0 AND abs(amount_pence)<=99999999999),
 CHECK((code='bank')=(bank_id IS NOT NULL)),
 FOREIGN KEY(account,journal_id) REFERENCES accounting_journals(account,id) ON DELETE CASCADE,
 FOREIGN KEY(account,bank_id) REFERENCES accounting_banks(account,id)
);
CREATE INDEX IF NOT EXISTS accounting_journals_dates ON accounting_journals(account,entry_date DESC,created_at DESC);
CREATE INDEX IF NOT EXISTS accounting_lines_owner ON accounting_lines(account,journal_id);
CREATE INDEX IF NOT EXISTS accounting_lines_bank ON accounting_lines(account,bank_id);
CREATE OR REPLACE FUNCTION accounting_require_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE jid uuid; total numeric; n integer;
BEGIN
 IF TG_TABLE_NAME='accounting_journals' THEN jid=NEW.id; ELSE jid=COALESCE(NEW.journal_id,OLD.journal_id); END IF;
 IF NOT EXISTS(SELECT 1 FROM accounting_journals WHERE id=jid) THEN RETURN NULL; END IF;
 SELECT COALESCE(sum(amount_pence),0),count(*) INTO total,n FROM accounting_lines WHERE journal_id=jid;
 IF total<>0 OR n<2 THEN RAISE EXCEPTION 'Journal must balance with at least two lines' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END; $$;
DROP TRIGGER IF EXISTS accounting_header_balance ON accounting_journals;
CREATE CONSTRAINT TRIGGER accounting_header_balance AFTER INSERT OR UPDATE ON accounting_journals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_require_balance();
DROP TRIGGER IF EXISTS accounting_line_balance ON accounting_lines;
CREATE CONSTRAINT TRIGGER accounting_line_balance AFTER INSERT OR UPDATE OR DELETE ON accounting_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_require_balance();
UPDATE inventory_accounts SET name='Shapes and Pieces' WHERE id='snp';

-- Existing email accounts remain unchanged. Phone-only contacts can be linked to inventory orders.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE customers ALTER COLUMN email DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS customers_phone_unique ON customers(phone) WHERE phone IS NOT NULL;
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_contact_present;
ALTER TABLE customers ADD CONSTRAINT customers_contact_present CHECK (email IS NOT NULL OR phone IS NOT NULL);
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_phone_format;
ALTER TABLE customers ADD CONSTRAINT customers_phone_format CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_verified_email_present;
ALTER TABLE customers ADD CONSTRAINT customers_verified_email_present CHECK (NOT email_verified OR email IS NOT NULL);

CREATE TABLE IF NOT EXISTS dispatch_reschedule_audit (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
 original_date text NOT NULL, original_slot text NOT NULL,
 original_admin_override boolean NOT NULL, new_date text NOT NULL,
 new_slot text NOT NULL, moved_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION snp_check_dispatch_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.dispatch_date=OLD.dispatch_date THEN RETURN NEW; END IF;
 END IF;
 IF NEW.dispatch_date BETWEEN '2026-12-21' AND '2027-01-03' THEN
  RAISE EXCEPTION 'Dispatch is closed from 21 December 2026 to 3 January 2027 inclusive. Dispatch resumes on Monday, 4 January 2027.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS snp_dispatch_closure_guard ON bookings;
CREATE TRIGGER snp_dispatch_closure_guard BEFORE INSERT OR UPDATE OF dispatch_date ON bookings
 FOR EACH ROW EXECUTE FUNCTION snp_check_dispatch_closure();
