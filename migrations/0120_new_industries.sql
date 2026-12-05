-- New industries: a short label an admin gives a company by hand where the fifteen tags say too little of it
-- ("Housing" for a company that builds houses in a factory, which its tag files under Materials).
--
--   new_industries           one label: its name (unique in any letter case), its slug (its place in an address,
--                            ?industry=<slug>), who made it and when.
--   company_new_industries   which company carries which label, in order: position 0 or 1, so two at most a company,
--                            each label once.
--
-- A label exists only while a company carries it: the trigger below deletes one with its last link, however the
-- link went (an admin cleared it, the company was deleted or merged away). Deleting a company takes its links
-- (ON DELETE CASCADE). The rules of a name are in shared/newIndustries.ts and are checked by the write
-- (server/lib/newIndustries.ts); the database holds what must be true however a row is written.
--
-- Hand-written and safe to run again: applied twice it changes nothing.

CREATE TABLE IF NOT EXISTS new_industries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  name text NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT new_industries_slug_check CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT new_industries_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 30)
);
CREATE UNIQUE INDEX IF NOT EXISTS new_industries_slug_key ON new_industries (slug);
CREATE UNIQUE INDEX IF NOT EXISTS new_industries_name_key ON new_industries (lower(name));

CREATE TABLE IF NOT EXISTS company_new_industries (
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  new_industry_id uuid NOT NULL REFERENCES new_industries (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, new_industry_id),
  CONSTRAINT company_new_industries_position_check CHECK (position IN (0, 1)),
  -- One label at each place. Checked at the end of the transaction, so two labels can change places in one.
  CONSTRAINT company_new_industries_position_key UNIQUE (company_id, position) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS company_new_industries_label_idx ON company_new_industries (new_industry_id);

-- A label no company carries any more goes with its last link.
CREATE OR REPLACE FUNCTION new_industry_goes_with_last_company() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM new_industries ni
   WHERE ni.id = OLD.new_industry_id
     AND NOT EXISTS (SELECT 1 FROM company_new_industries c WHERE c.new_industry_id = ni.id);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS company_new_industries_last ON company_new_industries;
CREATE TRIGGER company_new_industries_last AFTER DELETE ON company_new_industries
  FOR EACH ROW EXECUTE FUNCTION new_industry_goes_with_last_company();

-- The first label: American Housing is Housing. Labels are an admin's to give, in Admin Tools; this one row is
-- written here because nobody could write to production the night the labels were built. Only where the company is
-- there and carries no label: a database without it, and a second run, change nothing and log nothing. It is on the
-- company's History as an admin's change reads, with no person, and in load_log (load 'new-industries').
DO $$
DECLARE
  v_company uuid;
  v_label uuid;
BEGIN
  SELECT c.id INTO v_company FROM companies c WHERE c.name = 'American Housing';
  IF v_company IS NULL OR EXISTS (SELECT 1 FROM company_new_industries x WHERE x.company_id = v_company) THEN
    RETURN;
  END IF;
  SELECT ni.id INTO v_label FROM new_industries ni WHERE lower(ni.name) = 'housing';
  IF v_label IS NULL THEN
    INSERT INTO new_industries (slug, name) VALUES ('housing', 'Housing') RETURNING id INTO v_label;
  END IF;
  INSERT INTO company_new_industries (company_id, new_industry_id, position) VALUES (v_company, v_label, 0);
  INSERT INTO load_log (load, kind, action, look, company, detail, entity_id, evidence)
    VALUES ('new-industries', 'company', 'labelled', false, 'American Housing', 'new industry: Housing', v_company,
            jsonb_build_object('newIndustries', jsonb_build_array('Housing')));
  INSERT INTO audit_log (actor_id, actor_name, kind, record_id, record_name, action, detail)
    VALUES (NULL, '', 'company', v_company, 'American Housing', 'edited',
            jsonb_build_object('changes', jsonb_build_object('newIndustries', jsonb_build_array(jsonb_build_array(), jsonb_build_array('Housing')))));
END $$;
