-- Agent accounts and what they propose.
--
-- An agent is a `users` row whose `kind` is 'agent': never an admin, never a
-- member of a company, and never signed in with a password. It signs in with
-- a token an admin creates in Admin Tools (`agent_tokens`): only the token's
-- SHA-256 is stored, it is shown once, and it can expire and be revoked. Its
-- `lanes` say which kinds of change it may propose (server/lib/proposals.ts).
--
-- An agent writes nothing but a proposal (`proposals`): the exact body the
-- admin's own write for that kind takes (`change`), the record as it stood
-- when proposed (`before`), why, and the evidence. An admin approves it, which
-- runs the admin's own write as the admin, or rejects it with a reason.
--
-- Additive and safe to repeat. It names nothing 0095 to 0100 add, so it
-- applies the same whether or not they ran.

ALTER TABLE users ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'person';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_kind_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_kind_check CHECK (kind IN ('person', 'agent'));
  END IF;
  -- An agent is never an admin, however the row is written.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_agent_not_admin') THEN
    ALTER TABLE users ADD CONSTRAINT users_agent_not_admin CHECK (kind = 'person' OR (NOT is_admin AND admin_since IS NULL));
  END IF;
END $$;

-- An agent holds no company membership, however the row is written.
CREATE OR REPLACE FUNCTION company_members_not_agent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND kind = 'agent') THEN
    RAISE EXCEPTION 'an agent cannot hold a company membership' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS company_members_not_agent ON company_members;
CREATE TRIGGER company_members_not_agent BEFORE INSERT OR UPDATE OF user_id ON company_members
  FOR EACH ROW EXECUTE FUNCTION company_members_not_agent();

-- An account cannot become an agent while it has what an agent may not.
CREATE OR REPLACE FUNCTION users_agent_has_no_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'agent' AND EXISTS (SELECT 1 FROM company_members WHERE user_id = NEW.id) THEN
    RAISE EXCEPTION 'an agent cannot hold a company membership' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS users_agent_has_no_membership ON users;
CREATE TRIGGER users_agent_has_no_membership BEFORE UPDATE OF kind ON users
  FOR EACH ROW EXECUTE FUNCTION users_agent_has_no_membership();

CREATE TABLE IF NOT EXISTS agent_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  label text NOT NULL,
  lanes text[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone,
  revoked_at timestamp with time zone,
  last_used_at timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_tokens_hash_idx ON agent_tokens (token_hash);
CREATE INDEX IF NOT EXISTS agent_tokens_user_idx ON agent_tokens (user_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_tokens_lanes_check') THEN
    ALTER TABLE agent_tokens ADD CONSTRAINT agent_tokens_lanes_check
      CHECK (lanes <@ ARRAY['records', 'careers', 'factories', 'postings', 'other']::text[]);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_tokens_label_check') THEN
    ALTER TABLE agent_tokens ADD CONSTRAINT agent_tokens_label_check CHECK (length(label) BETWEEN 1 AND 80);
  END IF;
END $$;

-- A token is an agent's alone.
CREATE OR REPLACE FUNCTION agent_tokens_for_agents() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND kind = 'agent') THEN
    RAISE EXCEPTION 'a token is for an agent account' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS agent_tokens_for_agents ON agent_tokens;
CREATE TRIGGER agent_tokens_for_agents BEFORE INSERT OR UPDATE OF user_id ON agent_tokens
  FOR EACH ROW EXECUTE FUNCTION agent_tokens_for_agents();

CREATE TABLE IF NOT EXISTS proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_id uuid REFERENCES agent_tokens (id) ON DELETE SET NULL,
  lane text NOT NULL,
  kind text NOT NULL,
  target_kind text,
  target_id uuid,
  change jsonb NOT NULL,
  before jsonb,
  why text NOT NULL,
  evidence jsonb,
  status text NOT NULL DEFAULT 'open',
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  reviewer_id uuid REFERENCES users (id) ON DELETE SET NULL,
  decided_at timestamp with time zone,
  reason text,
  applied_audit_id uuid REFERENCES audit_log (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS proposals_status_idx ON proposals (status, created_at);
CREATE INDEX IF NOT EXISTS proposals_author_idx ON proposals (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS proposals_target_idx ON proposals (target_kind, target_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_lane_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_lane_check CHECK (lane IN ('records', 'careers', 'factories', 'postings', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_kind_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_kind_check CHECK (kind IN (
      'record_update', 'record_add', 'merge', 'other_name', 'ladder_link', 'path_change', 'factory_add', 'board_line', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_target_kind_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_target_kind_check CHECK (target_kind IS NULL OR target_kind IN ('company', 'factory', 'career', 'skill'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_status_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_status_check CHECK (status IN ('open', 'approved', 'rejected', 'stale', 'withdrawn'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_why_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_why_check CHECK (length(btrim(why)) BETWEEN 1 AND 500);
  END IF;
  -- A rejection says why; a decided proposal says when.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_decided_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_decided_check CHECK (
      (status = 'open') = (decided_at IS NULL) AND (status <> 'rejected' OR length(btrim(coalesce(reason, ''))) > 0));
  END IF;
END $$;
