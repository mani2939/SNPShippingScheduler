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
