-- Run once in the normal deployment transaction. Keep a reversible audit of
-- each move, preserve references/status/tracking, and never enqueue messages.
SELECT pg_advisory_xact_lock(hashtext('2026-12-18'));
SELECT pg_advisory_xact_lock(hashtext('2026-12-21'));
LOCK TABLE bookings, blocked_slots IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE dispatch_reschedule_audit (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
 original_date text NOT NULL, original_slot text NOT NULL,
 original_admin_override boolean NOT NULL, new_date text NOT NULL,
 new_slot text NOT NULL, moved_at timestamptz NOT NULL DEFAULT now()
);
DO $$
DECLARE booking record; chosen_slot text; extra integer; moved integer := 0;
BEGIN
 FOR booking IN SELECT * FROM bookings WHERE dispatch_date='2026-12-21'
   AND status IN ('confirmed','being_packed','shipped') ORDER BY created_at,id FOR UPDATE
 LOOP
  SELECT s.slot INTO chosen_slot FROM (VALUES ('slot-1'),('slot-2'),('slot-3')) AS s(slot)
   WHERE NOT EXISTS (SELECT 1 FROM bookings b WHERE b.dispatch_date='2026-12-18' AND b.slot=s.slot AND b.status<>'cancelled')
    AND NOT EXISTS (SELECT 1 FROM blocked_slots b WHERE b.dispatch_date='2026-12-18' AND b.slot=s.slot)
   ORDER BY s.slot LIMIT 1;
  IF chosen_slot IS NULL THEN
   extra := 1;
   LOOP
    chosen_slot := 'admin-' || extra;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM bookings b WHERE b.dispatch_date='2026-12-18' AND b.slot=chosen_slot AND b.status<>'cancelled')
      AND NOT EXISTS (SELECT 1 FROM blocked_slots b WHERE b.dispatch_date='2026-12-18' AND b.slot=chosen_slot);
    extra := extra + 1;
   END LOOP;
  END IF;
  INSERT INTO dispatch_reschedule_audit(booking_id,original_date,original_slot,original_admin_override,new_date,new_slot)
   VALUES(booking.id,booking.dispatch_date,booking.slot,booking.admin_override,'2026-12-18',chosen_slot);
  UPDATE bookings SET dispatch_date='2026-12-18',slot=chosen_slot,
   admin_override=booking.admin_override OR chosen_slot LIKE 'admin-%' WHERE id=booking.id;
  UPDATE urgent_requests SET assigned_date='2026-12-18' WHERE booking_id=booking.id AND status='approved';
  moved := moved + 1;
 END LOOP;
 RAISE NOTICE 'Holiday dispatch reschedule: % booking(s) moved from 21 December to 18 December 2026.', moved;
END;
$$;

-- Also protect the transition while the previous application is still serving.
-- Existing closed-date records can still be cancelled/completed without moving.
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
CREATE TRIGGER snp_dispatch_closure_guard BEFORE INSERT OR UPDATE OF dispatch_date ON bookings
 FOR EACH ROW EXECUTE FUNCTION snp_check_dispatch_closure();
