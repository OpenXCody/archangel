-- Which of a company's roles each of its factories has, and how many people the
-- factory needs in it: a company's own model of its workforce, set by its people
-- in Your company (server/lib/versions.ts). Seen by the company alone. A role is
-- a company_careers row (a version of a career, or the company's own role).
--
-- Hand-written and safe to repeat: one new table, one trigger, no rows.

CREATE TABLE IF NOT EXISTS company_role_factories (
  company_career_id uuid NOT NULL REFERENCES company_careers (id) ON DELETE CASCADE,
  factory_id uuid NOT NULL REFERENCES factories (id) ON DELETE CASCADE,
  -- How many people the factory needs in the role; null when the company has not said.
  people integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_career_id, factory_id),
  CONSTRAINT company_role_factories_people_check CHECK (people IS NULL OR people BETWEEN 1 AND 100000)
);
CREATE INDEX IF NOT EXISTS company_role_factories_factory_idx ON company_role_factories (factory_id);

-- Two rows that are one factory are merged by plant_merge (migration 0051), which
-- writes the merge to record_merges before it deletes the row that goes. A role at
-- the factory that goes is then at the one kept, where that factory is the role's
-- company's and the role is not there already; any other delete takes the line with it.
CREATE OR REPLACE FUNCTION company_role_factories_follow_merge() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE
  v_into uuid;
BEGIN
  SELECT into_id INTO v_into FROM record_merges WHERE kind = 'factory' AND from_id = OLD.id;
  IF v_into IS NOT NULL AND v_into <> OLD.id THEN
    UPDATE company_role_factories x SET factory_id = v_into
    WHERE x.factory_id = OLD.id
      AND NOT EXISTS (SELECT 1 FROM company_role_factories y WHERE y.company_career_id = x.company_career_id AND y.factory_id = v_into)
      AND EXISTS (SELECT 1 FROM company_careers cc INNER JOIN factories f ON f.id = v_into
                  WHERE cc.id = x.company_career_id AND f.company_id = cc.company_id);
  END IF;
  RETURN OLD;
END
$f$;

DROP TRIGGER IF EXISTS company_role_factories_follow_merge ON factories;
CREATE TRIGGER company_role_factories_follow_merge BEFORE DELETE ON factories
  FOR EACH ROW EXECUTE FUNCTION company_role_factories_follow_merge();
