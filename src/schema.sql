BEGIN;
CREATE TABLE IF NOT EXISTS people (
  user_id text PRIMARY KEY,
  data jsonb NOT NULL
);
-- An account identifies its platform. Browser bindings stay on this device.
CREATE TABLE IF NOT EXISTS accounts (
  user_id text NOT NULL REFERENCES people ON DELETE CASCADE,
  account_id text NOT NULL,
  platform text NOT NULL,
  browser text CHECK (browser IN ('iab','chrome','edge')),
  browser_profile text,
  CHECK (browser_profile IS NULL OR (browser IS NOT NULL AND browser IN ('chrome','edge'))),
  PRIMARY KEY (user_id,account_id)
);
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_platform_check;
CREATE TABLE IF NOT EXISTS profiles (
  user_id text REFERENCES people NOT NULL,
  profile_id text NOT NULL,
  data jsonb NOT NULL,
  keywords jsonb NOT NULL DEFAULT '[]',
  rules jsonb NOT NULL DEFAULT '[]',
  platforms jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (user_id,profile_id)
);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS account_id text;
ALTER TABLE profiles ALTER COLUMN platforms SET DEFAULT '[]';
DO $migration$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema=current_schema()
             AND table_name='people' AND column_name='accounts') THEN
    IF EXISTS (SELECT FROM people u WHERE (SELECT count(*) FROM jsonb_each_text(u.accounts)) > 1) THEN
      RAISE EXCEPTION 'Ambiguous legacy account';
    END IF;
    INSERT INTO accounts(user_id,account_id,platform)
      SELECT user_id,a.value,a.key FROM people CROSS JOIN LATERAL jsonb_each_text(accounts) a;
    UPDATE profiles p SET account_id=a.account_id
      FROM accounts a WHERE p.user_id=a.user_id;
    ALTER TABLE people DROP COLUMN accounts;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='profiles'::regclass
                 AND conname='profiles_owner_account') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_owner_account
      FOREIGN KEY (user_id,account_id) REFERENCES accounts(user_id,account_id);
  END IF;
END $migration$;
-- Open searches retain a snapshot independently of a platform's current feed.
CREATE TABLE IF NOT EXISTS discovery_searches (
  user_id text NOT NULL, profile_id text NOT NULL, search_id uuid NOT NULL,
  checked_at timestamptz NOT NULL, data jsonb NOT NULL,
  PRIMARY KEY (user_id,profile_id,search_id),
  FOREIGN KEY (user_id,profile_id) REFERENCES profiles ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS discovery_search_order ON discovery_searches (user_id,profile_id,checked_at DESC,search_id DESC);
CREATE TABLE IF NOT EXISTS resumes (
  user_id text NOT NULL,
  profile_id text NOT NULL,
  resume_id text NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (user_id,profile_id,resume_id),
  FOREIGN KEY (user_id,profile_id) REFERENCES profiles
);
-- One explicitly chosen search per local installation, excluded from transfers.
CREATE TABLE IF NOT EXISTS active_search (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL,
  account_id text,
  FOREIGN KEY (user_id,profile_id,resume_id) REFERENCES resumes ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS feeds (
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL,
  platform text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  mode text NOT NULL CHECK (mode IN ('account','resume')),
  PRIMARY KEY (user_id,profile_id,resume_id,platform),
  FOREIGN KEY (user_id,profile_id,resume_id) REFERENCES resumes
);
CREATE TABLE IF NOT EXISTS vacancies (
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL, platform text NOT NULL,
  external_id text NOT NULL, title text NOT NULL, description text, url text NOT NULL,
  employer text, position integer NOT NULL CHECK (position > 0), conditions text,
  PRIMARY KEY (user_id,profile_id,resume_id,platform,external_id),
  FOREIGN KEY (user_id,profile_id,resume_id,platform) REFERENCES feeds ON DELETE CASCADE
);
ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS status text
  CHECK (status IN ('open','applied','archived'));
CREATE INDEX IF NOT EXISTS vacancy_order ON vacancies (user_id,profile_id,resume_id,platform,position,external_id);
-- A letter survives replacement of its recommendation feed.
CREATE TABLE IF NOT EXISTS applications (
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL, platform text NOT NULL,
  id text NOT NULL, sent_at timestamptz NOT NULL DEFAULT now(),
  external_id text NOT NULL, title text NOT NULL, url text NOT NULL, letter text NOT NULL,
  PRIMARY KEY (user_id,profile_id,resume_id,platform,id),
  FOREIGN KEY (user_id,profile_id,resume_id) REFERENCES resumes
);
-- Local execution settings never travel with a profile export.
CREATE TABLE IF NOT EXISTS promotions (
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL, platform text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  interval_minutes int NOT NULL DEFAULT 240 CHECK (interval_minutes BETWEEN 240 AND 525600),
  account text NOT NULL, site_id text NOT NULL,
  last_success timestamptz, retry_at timestamptz, last_outcome text,
  attempt uuid, started_at timestamptz,
  PRIMARY KEY (user_id,profile_id,resume_id,platform),
  FOREIGN KEY (user_id,profile_id,resume_id) REFERENCES resumes ON DELETE CASCADE
);
ALTER TABLE promotions ADD COLUMN IF NOT EXISTS delay_minutes int NOT NULL DEFAULT 0
  CHECK (delay_minutes BETWEEN 0 AND 15);
CREATE TABLE IF NOT EXISTS writing_samples (
  user_id text REFERENCES people ON DELETE CASCADE,
  sample_id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL, source text NOT NULL CHECK (source IN ('file','chat')),
  purpose text NOT NULL CHECK (purpose IN ('chat','cover_letter','resume','general')),
  filename text NOT NULL, body text NOT NULL CHECK (length(body)>0), original_base64 text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,sample_id),
  CHECK ((source='chat' AND original_base64 IS NULL) OR (source='file' AND original_base64 IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS writing_styles (
  user_id text PRIMARY KEY REFERENCES people ON DELETE CASCADE,
  summary text NOT NULL DEFAULT '',
  sample_ids uuid[] NOT NULL DEFAULT '{}',
  rules jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS application_goals (
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL, platform text NOT NULL,
  goal_id uuid NOT NULL DEFAULT gen_random_uuid(),
  account text NOT NULL, site_id text NOT NULL,
  target int NOT NULL CHECK (target > 0), extra int NOT NULL DEFAULT 0 CHECK (extra >= 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','closed','completed')),
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
  PRIMARY KEY (user_id,profile_id,resume_id,platform,goal_id),
  FOREIGN KEY (user_id,profile_id,resume_id) REFERENCES resumes ON DELETE CASCADE,
  CHECK ((state='active') = (closed_at IS NULL))
);
CREATE TABLE IF NOT EXISTS application_attempts (
  user_id text NOT NULL, profile_id text NOT NULL, resume_id text NOT NULL, platform text NOT NULL,
  goal_id uuid NOT NULL, attempt_id uuid NOT NULL DEFAULT gen_random_uuid(),
  external_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,profile_id,resume_id,platform,goal_id,attempt_id),
  FOREIGN KEY (user_id,profile_id,resume_id,platform,goal_id) REFERENCES application_goals ON DELETE CASCADE,
  UNIQUE (user_id,profile_id,resume_id,platform,goal_id,external_id)
);
ALTER TABLE applications ADD COLUMN IF NOT EXISTS goal_id uuid;
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='applications'::regclass
                 AND conname='applications_goal') THEN
    ALTER TABLE applications ADD CONSTRAINT applications_goal
      FOREIGN KEY (user_id,profile_id,resume_id,platform,goal_id) REFERENCES application_goals;
  END IF;
END $migration$;
CREATE INDEX IF NOT EXISTS goal_history ON applications (user_id,profile_id,resume_id,platform,goal_id,sent_at);
COMMIT;
