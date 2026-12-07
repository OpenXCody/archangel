-- A company's own role: a role it hires for that is not a career of the catalogue
-- (American Housing's Design Architect, a company's Software Engineer). It is a
-- company_careers row with no career behind it and a name of its own; its skills
-- are all the company's (company_career_skills, change 'added'), and it runs tools
-- as a version does (company_career_tools). Read and written through
-- server/lib/versions.ts, by the company's own people or an admin.
--
-- Every public reader of a version joins its career, so an own role is seen in
-- Your company alone until roles can be published.
--
-- Hand-written and safe to repeat: no row changes, and nothing here says what any
-- company does.

ALTER TABLE company_careers ALTER COLUMN occupation_id DROP NOT NULL;
ALTER TABLE company_careers ADD COLUMN IF NOT EXISTS title text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_careers_career_or_title') THEN
    -- A role is a career's version (a career, no name of its own) or the company's own (a name, no career).
    ALTER TABLE company_careers ADD CONSTRAINT company_careers_career_or_title CHECK (
      (occupation_id IS NOT NULL AND title IS NULL)
      OR (occupation_id IS NULL AND title IS NOT NULL AND title = btrim(title) AND char_length(title) BETWEEN 2 AND 80)
    );
  END IF;
END
$$;

-- One own role of a name at a company, in any letter case.
CREATE UNIQUE INDEX IF NOT EXISTS company_careers_own_title_key ON company_careers (company_id, lower(title)) WHERE occupation_id IS NULL;
