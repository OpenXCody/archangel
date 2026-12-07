-- A company's version of a career is a draft until the company publishes it: a draft is
-- seen by the company's people alone, in Your company; a published one is on the
-- career's page, the company's page and beside the company's jobs for the career, as
-- every version was before. `published_at` is when it was last published, null for a
-- draft. A company's own role (no career) is not published: it is the company's alone.
--
-- Hand-written and safe to repeat: the column is added once, and only then is every
-- version that was already public marked published, as it stood.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'company_careers' AND column_name = 'published_at') THEN
    ALTER TABLE company_careers ADD COLUMN published_at timestamptz;
    UPDATE company_careers SET published_at = updated_at WHERE occupation_id IS NOT NULL;
  END IF;
END
$$;
