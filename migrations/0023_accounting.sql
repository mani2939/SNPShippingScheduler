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
