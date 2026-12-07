-- A person's background on their Skill Profile: the roles they have held, as a résumé
-- lists them. Each is what they were called (`title`), the career of the catalogue it
-- is where there is one, who they worked for (a company we list, or the name as they
-- wrote it), the factory where we list it, the years, and the skills and tools it
-- took. The skills a role took are the proof of a skill held: saving a role marks
-- them held on the person's list (server/lib/experience.ts), and the list says which
-- role each came from.
--
-- Nothing in it is lost when the catalogue or the data change: a career removed
-- leaves the title as written; a company removed leaves its name as the employer; a
-- factory merged into another follows it, and one removed leaves the company.
--
-- Hand-written and safe to repeat. No row is written.

CREATE TABLE IF NOT EXISTS user_experiences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title text NOT NULL,
  occupation_id uuid REFERENCES occupations (id) ON DELETE SET NULL,
  company_id uuid REFERENCES companies (id) ON DELETE SET NULL,
  employer text,
  factory_id uuid REFERENCES factories (id) ON DELETE SET NULL,
  started_year integer,
  ended_year integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_experiences_title_check CHECK (length(btrim(title)) BETWEEN 2 AND 80),
  CONSTRAINT user_experiences_employer_check CHECK (employer IS NULL OR length(btrim(employer)) BETWEEN 2 AND 120),
  CONSTRAINT user_experiences_years_check CHECK (
    (started_year IS NULL OR started_year BETWEEN 1950 AND 2100)
    AND (ended_year IS NULL OR ended_year BETWEEN 1950 AND 2100)
    AND (ended_year IS NULL OR started_year IS NULL OR ended_year >= started_year)
  )
);
CREATE INDEX IF NOT EXISTS user_experiences_user_idx ON user_experiences (user_id);
CREATE INDEX IF NOT EXISTS user_experiences_occupation_idx ON user_experiences (occupation_id);
CREATE INDEX IF NOT EXISTS user_experiences_company_idx ON user_experiences (company_id);
CREATE INDEX IF NOT EXISTS user_experiences_factory_idx ON user_experiences (factory_id);

CREATE TABLE IF NOT EXISTS user_experience_skills (
  experience_id uuid NOT NULL REFERENCES user_experiences (id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
  PRIMARY KEY (experience_id, skill_id)
);
CREATE INDEX IF NOT EXISTS user_experience_skills_skill_idx ON user_experience_skills (skill_id);

CREATE TABLE IF NOT EXISTS user_experience_tools (
  experience_id uuid NOT NULL REFERENCES user_experiences (id) ON DELETE CASCADE,
  tool_id uuid NOT NULL REFERENCES tools (id) ON DELETE CASCADE,
  PRIMARY KEY (experience_id, tool_id)
);
CREATE INDEX IF NOT EXISTS user_experience_tools_tool_idx ON user_experience_tools (tool_id);

-- A company that goes leaves its name: a merge has moved the rows to the kept company
-- before it deletes (server/lib/recordMerge.ts), so only a removal reaches this.
CREATE OR REPLACE FUNCTION user_experiences_keep_employer() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE user_experiences SET employer = COALESCE(employer, left(OLD.name, 120)) WHERE company_id = OLD.id;
  RETURN OLD;
END
$f$;
DROP TRIGGER IF EXISTS user_experiences_keep_employer ON companies;
CREATE TRIGGER user_experiences_keep_employer BEFORE DELETE ON companies
  FOR EACH ROW EXECUTE FUNCTION user_experiences_keep_employer();

-- A factory merged by plant_merge (migration 0051), which writes record_merges before it
-- deletes the row that goes: the role was at the factory kept.
CREATE OR REPLACE FUNCTION user_experiences_follow_factory() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE
  v_into uuid;
BEGIN
  SELECT into_id INTO v_into FROM record_merges WHERE kind = 'factory' AND from_id = OLD.id ORDER BY id DESC LIMIT 1;
  IF v_into IS NOT NULL AND v_into <> OLD.id THEN
    UPDATE user_experiences SET factory_id = v_into WHERE factory_id = OLD.id;
  END IF;
  RETURN OLD;
END
$f$;
DROP TRIGGER IF EXISTS user_experiences_follow_factory ON factories;
CREATE TRIGGER user_experiences_follow_factory BEFORE DELETE ON factories
  FOR EACH ROW EXECUTE FUNCTION user_experiences_follow_factory();
