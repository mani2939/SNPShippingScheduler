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
