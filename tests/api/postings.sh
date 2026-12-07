#!/usr/bin/env bash
# End-to-end check of jobs from employers' postings (scripts/ingest/run.mjs
# postings, migration 0054, and the routes over them): made-up employers'
# boards, served by a local server standing in for the feeds, are rehearsed,
# run, run again with nothing changed, run with postings gone, changed and
# added, and undone on this database, which must end exactly as it began; a
# listing that is refused or cut part way closes nothing, and one a budget cut
# is taken up where it stopped; then a job that came from a posting is read as
# a visitor, a seeker, a member of its company and an admin, and the places
# that wait for a plant are decided. A job is named by its career's title alone
# (migration 0088), whatever its employer titled the posting and whatever level
# the posting states: the name follows a career that is renamed and not a level
# that changes, and the employer's title is kept as it was posted, follows the
# posting, is searched and is never given: what every job row gives is the
# opening's own name, read from it (`ownName`); a title that holds a word of work that
# is never ours is no longer kept, and a posting read as another career moves its
# job to that career. The postings are read by the reader that
# ships (scripts/ingest/postings/read/): the suite has no reader of its own.
# Prints one line per check and exits non-zero if any fail.
#
# LOCAL ONLY: it creates companies named "E2E Postings ..." with plants in an
# empty part of Nevada (40.2 to 40.8 N, 117.9 to 117.3 W), sources called
# "postings-e2e-...", users at @postings.test, and removes all of it at the end.
#   API=http://localhost:3000/api DB=postgresql://... bash tests/api/postings.sh
# Needs a running dev API on the same database, and psql, curl and node.
# FEEDS_PORT (5999) is where the stand-in for the feeds listens.
set -u
. "$(dirname "$0")/lib.sh"
case "$DB" in *@localhost[:/]*|*@127.0.0.1[:/]*) ;; *) echo "Refusing to run against that database: local only."; exit 2;; esac
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
D=$(mktemp -d)
RUN=$(date +%s)
CHECK_SHOWS=300
PW='"password":"correct horse"'
FEEDS_PORT=${FEEDS_PORT:-5999}
FEEDS="http://127.0.0.1:$FEEDS_PORT"
expect() { # name wanted got
  if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: wanted [$2] got [$3]"; fail=1; fi
}
ingest() { DATABASE_URL="$DB" node "$ROOT/scripts/ingest/run.mjs" "$@" --registry "$ROOT/tests/api/postings/boards.json" --feeds "$FEEDS" 2>&1; }
boards() { node "$ROOT/tests/api/postings/boards.mjs" "$D/feeds" "$1"; }
last_run() { sql "SELECT max(id) FROM intake_runs WHERE source = 'postings-e2e-$1'"; }
asked() { curl -s "$FEEDS/_requests" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).filter((r)=>r.host==='$1').length))"; }
job() { sql "SELECT $2 FROM jobs j JOIN factories f ON f.id = j.factory_id WHERE j.source = 'postings-e2e-acme' AND j.source_id = '$1' ORDER BY f.name LIMIT 1"; }
# What a run counted: run id, then the keys of its counts.
counted() { local run=$1; shift; local keys; keys=$(printf ", counts->>'%s'" "$@"); sql "SELECT concat_ws(' ', state$keys) FROM intake_runs WHERE id = $run"; }
# The offsets the last $2 list requests to a Workday host asked for.
offsets() { curl -s "$FEEDS/_requests" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).filter((r)=>r.host==='$1'&&r.method==='POST').slice(-$2).map((r)=>JSON.parse(r.body).offset).join(' ')))"; }
open_jobs() { sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-$1' AND status = 'open'"; }

cleanup() {
  psql "$DB" -qtA >/dev/null 2>&1 <<'SQL'
DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@postings.test') OR record_name LIKE 'E2E Postings %' OR record_name LIKE 'E2E POSTINGS %';
DELETE FROM load_log WHERE load LIKE 'postings-e2e-%' OR (load = 'posting-places' AND source_id LIKE 'postings-e2e-%');
DELETE FROM intake_changes WHERE run_id IN (SELECT id FROM intake_runs WHERE source LIKE 'postings-e2e-%');
DELETE FROM external_references WHERE source LIKE 'POSTINGS_E2E_%';
DELETE FROM jobs WHERE source LIKE 'postings-e2e-%' OR company_id IN (SELECT id FROM companies WHERE name LIKE 'E2E Postings %');
DELETE FROM intake_sources WHERE slug LIKE 'postings-e2e-%';
DELETE FROM factories WHERE name LIKE 'E2E POSTINGS %' OR company_id IN (SELECT id FROM companies WHERE name LIKE 'E2E Postings %');
DELETE FROM companies WHERE name LIKE 'E2E Postings %' AND parent_company_id IS NOT NULL;
DELETE FROM companies WHERE name LIKE 'E2E Postings %';
DELETE FROM users WHERE email LIKE '%@postings.test';
SQL
}
trap 'cleanup; kill "$FEEDS_PID" 2>/dev/null; rm -rf "$D"' EXIT

# What the database holds before a run.
#   Acme (also known as Acme Corp, the name the registry uses) has two plants in Postville and a yard in Palisade Bend
#   Acme Castings, a part of Acme, has one plant in Castings Gap
#   Works has a plant in Carlin Flat, which gives that town a centre 7 km from Acme's yard
#   nobody has a plant in Nowhere Springs
#   Acme has two plants in Twin Forks with no headcount; the newer one was written from sources
fixture() {
  cleanup
  psql "$DB" -qtA -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
INSERT INTO companies (name, aliases) VALUES ('E2E Postings Acme', ARRAY['E2E Postings Acme Corp']), ('E2E Postings Works', NULL);
INSERT INTO companies (name, parent_company_id) SELECT 'E2E Postings Acme Castings', id FROM companies WHERE name = 'E2E Postings Acme';
INSERT INTO factories (company_id, name, latitude, longitude, city, state, address, workforce_size)
SELECT (SELECT id FROM companies WHERE name = c), n, lat, lng, city, 'NV', a, w FROM (VALUES
  ('E2E Postings Acme',          'E2E POSTINGS ACME POSTVILLE PLANT',   '40.5000', '-117.6000', 'POSTVILLE',     '100 Main St',     300),
  ('E2E Postings Acme',          'E2E POSTINGS ACME POSTVILLE FOUNDRY', '40.5100', '-117.6000', 'Postville',     '250 Foundry Rd',  120),
  ('E2E Postings Acme Castings', 'E2E POSTINGS ACME CASTINGS',          '40.3000', '-117.4000', 'Castings Gap',  NULL,              NULL::int),
  ('E2E Postings Works',         'E2E POSTINGS WORKS CARLIN FLAT',      '40.7000', '-117.8000', 'Carlin Flat',   '9 Works Way',     80),
  ('E2E Postings Acme',          'E2E POSTINGS ACME PALISADE YARD',     '40.6600', '-117.7300', 'Palisade Bend', NULL,              NULL),
  ('E2E Postings Acme',          'E2E POSTINGS ACME TWIN FORKS NORTH',  '40.2500', '-117.8500', 'Twin Forks',    NULL,              NULL)
) AS t(c, n, lat, lng, city, a, w);
INSERT INTO factories (company_id, name, latitude, longitude, city, state, curated, created_at)
SELECT id, 'E2E POSTINGS ACME TWIN FORKS SOUTH', '40.2400', '-117.8500', 'Twin Forks', 'NV', true, now() + interval '1 second' FROM companies WHERE name = 'E2E Postings Acme';
SQL
}

# Every table of the database as one line each: its name and a hash of its rows.
# $1: tables to leave out, as a SQL list.
hashes() {
  psql "$DB" -qtA -v skip="${1:-''}" <<'SQL'
SELECT set_config('e2e.skip', :'skip', false) \gset
DO $$
DECLARE t text; h text;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS table_hashes (name text, hash text);
  TRUNCATE table_hashes;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT tablename = ANY(string_to_array(current_setting('e2e.skip'), ',')) ORDER BY tablename LOOP
    EXECUTE format('SELECT md5(coalesce(string_agg(md5((to_jsonb(x) - ''updated_at'')::text), '''' ORDER BY md5((to_jsonb(x) - ''updated_at'')::text)), '''')) FROM %I x', t) INTO h;
    INSERT INTO table_hashes VALUES (t, h);
  END LOOP;
END $$;
SELECT name || ' ' || hash FROM table_hashes ORDER BY name;
SQL
}
# What a run always leaves: its own row, its lines, and its journal.
RUN_TABLES='intake_runs,load_log,intake_changes'

mkdir -p "$D/feeds"
boards one
node "$ROOT/tests/api/postings/feeds.mjs" --dir "$D/feeds" --port "$FEEDS_PORT" >/dev/null 2>&1 &
FEEDS_PID=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s "$FEEDS/_requests" >/dev/null 2>&1 && break; sleep 0.3; done

# --- The registry and the runner's refusals -------------------------------------
OUT=$(node "$ROOT/scripts/ingest/run.mjs" postings --check 2>&1)
case "$OUT" in *"the registry is usable: "*" employers are read"*) echo "ok    the committed registry passes its check";; *) echo "FAIL  registry check: $OUT"; fail=1;; esac
printf '{"employers":[{"slug":"x","employer":"X","company":"X","system":"smartrecruiters","board":"x"}],"leftOut":[]}' > "$D/bad.json"
OUT=$(node "$ROOT/scripts/ingest/run.mjs" postings --check --registry "$D/bad.json" 2>&1)
case "$OUT" in *'no adapter reads the system "smartrecruiters"'*) echo "ok    a system no adapter reads fails the check";; *) echo "FAIL  bad registry: $OUT"; fail=1;; esac
OUT=$(DATABASE_URL='postgresql://u:p@db.example.com/x' node "$ROOT/scripts/ingest/run.mjs" postings 2>&1)
case "$OUT" in *'Refusing: the database is on "db.example.com"'*) echo "ok    a database that is not local is refused";; *) echo "FAIL  remote refusal: $OUT"; fail=1;; esac
OUT=$(DATABASE_URL="$DB" node "$ROOT/scripts/ingest/run.mjs" postings --registry "$ROOT/tests/api/postings/boards.json" --feeds https://feeds.example.com 2>&1)
case "$OUT" in *"--feeds names a server on this machine"*) echo "ok    the feeds can only be stood in for on this machine";; *) echo "FAIL  feeds elsewhere: $OUT"; fail=1;; esac

# --- A rehearsal leaves nothing ---------------------------------------------------
fixture
hashes > "$D/before.txt"
OUT=$(ingest rehearse postings-e2e-acme)
case "$OUT" in *"a rehearsal: nothing was kept"*"listing: read to its end"*"read: 11 postings listed; 1 not one of our careers, 0 outside the United States, 1 naming no place; kept 9"*"placed: 7 postings at a plant; 2 waiting on 1 places"*"jobs: 8 added"*) echo "ok    a rehearsal reports what it would do";; *) echo "FAIL  rehearsal report: $OUT"; fail=1;; esac
hashes > "$D/rehearsed.txt"
expect "a rehearsal leaves every table as it was" '' "$(diff "$D/before.txt" "$D/rehearsed.txt")"

# --- A board the budget does not reach is a source all the same ----------------------
# One request to Workday: the robots file spends it, and the listing is not asked for.
OUT=$(ingest postings --only e2e-long --budget 1)
case "$OUT" in *"not reached, first in line next run (1): e2e-long"*) echo "ok    a board the budget does not reach has no run";; *) echo "FAIL  not reached before its first run: $OUT"; fail=1;; esac
expect "and is a source from the first run that names it, so Admin Tools lists it as not run yet" '1 0' "$(sql "SELECT concat_ws(' ', (SELECT count(*) FROM intake_sources WHERE slug = 'postings-e2e-long'), (SELECT count(*) FROM intake_runs WHERE source = 'postings-e2e-long'))")"

# --- A first run -------------------------------------------------------------------
OUT=$(ingest postings)
R1=$(last_run acme)
case "$OUT" in *"postings: 6 employers, "*" 1 refusal, 0 failed"*) echo "ok    every employer is run, and a refusal is not a failure";; *) echo "FAIL  first run: $OUT"; fail=1;; esac
expect "the run is applied and counts what it did" 'applied read 11 9 9 7 2 8' "$(sql "SELECT concat_ws(' ', state, counts->>'outcome', counts->>'read', counts->>'kept', counts->>'new', counts->>'placed', counts->>'waiting', counts->>'jobsAdded') FROM intake_runs WHERE id = $R1")"
expect "only postings that are a career at a US place are staged" '101 102 103 104 105 106 109 111 112' "$(sql "SELECT string_agg(source_id, ' ' ORDER BY source_id) FROM intake_records WHERE source = 'postings-e2e-acme'")"
expect "what is staged is facts and a link, never the text" 'f' "$(sql "SELECT bool_or((payload::text || facts::text) ~ 'About the role|steel frames|Weld frames|its own castings') FROM intake_records WHERE source LIKE 'postings-e2e-%'")"
expect "the text is kept only as a hash"   't' "$(sql "SELECT bool_and(payload->>'text' ~ '^[0-9a-f]{32}\$') FROM intake_records WHERE source LIKE 'postings-e2e-%'")"
expect "a job has no description"          '0' "$(sql "SELECT count(*) FROM jobs WHERE source LIKE 'postings-e2e-%' AND description IS NOT NULL")"
expect "the registry's name finds the company by its other name" 'E2E Postings Acme' "$(job 101 "(SELECT name FROM companies WHERE id = j.company_id)")"
expect "of two plants in the city, the largest" 'E2E POSTINGS ACME POSTVILLE PLANT' "$(job 101 f.name)"
expect "unless the posting's words name one" 'E2E POSTINGS ACME POSTVILLE FOUNDRY' "$(job 102 f.name)"
expect "a plant of a part of the company, filed under that part" 'E2E POSTINGS ACME CASTINGS|E2E Postings Acme Castings' "$(job 103 "f.name || '|' || (SELECT name FROM companies WHERE id = j.company_id)")"
expect "no plant in the town: the company's nearest, by the town's own centre" 'E2E POSTINGS ACME PALISADE YARD' "$(job 104 f.name)"
expect "and the line says how far"          't' "$(sql "SELECT look AND detail LIKE '%no plant in that city: the nearest, 7.4 km from its centre' FROM load_log WHERE run_id = $R1 AND source_id = '104' AND action = 'added'")"
expect "a posting at two places is a job at each" '2' "$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-acme' AND source_id = '106'")"
expect "a place with no plant makes no job" '0' "$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-acme' AND source_id IN ('105', '109')")"
expect "it waits, with how many postings name it" 'Nowhere Springs|NV|waiting' "$(sql "SELECT concat_ws('|', city, state, status) FROM posting_places WHERE source = 'postings-e2e-acme'")"
expect "one outside id is one job"          '8 8' "$(sql "SELECT count(*) || ' ' || count(DISTINCT external_id) FROM external_references WHERE source = 'POSTINGS_E2E_ACME' AND entity_type = 'jobs'")"
expect "the id is the posting at its place" '106@castings gap|NV 106@postville|NV' "$(sql "SELECT string_agg(external_id, ' ' ORDER BY external_id) FROM external_references WHERE source = 'POSTINGS_E2E_ACME' AND external_id LIKE '106@%'")"
expect "a job carries what was read"        'Welder|II|2|2800|3400|hour|Swing shift|full-time|https://jobs.ashbyhq.com/e2e-acme/101' "$(job 101 "concat_ws('|', j.title, j.level_word, j.level_rank, j.pay_min, j.pay_max, j.pay_period, j.shift, j.employment_type, j.apply_url)")"
# Named by its career, in the product's own words, with no level: the level a posting states ("II", "Sr.") is the employer's own and stays a
# fact of the job. The employer's title ("Sr. CNC Machinist - N0309 (Foundry)") is kept as it was posted, and is given by
# no answer: what is given of it is the opening's own name, read from it (below).
expect "a job is named by its career, not by the title its employer posted it under" 'CNC Machinist|Sr. CNC Machinist - N0309 (Foundry)' "$(job 102 "concat_ws('|', j.title, j.posted_as)")"
expect "the level its posting states is a fact of the job and no part of its name" 'Senior|3|CNC Machinist II|2|Welder' "$(job 102 "concat_ws('|', j.level_word, j.level_rank, j.title)") $(job 101 "concat_ws('|', j.level_word, j.level_rank, j.title)")"
expect "every job from a careers site carries its career's title, and the title it was posted under beside it" '0' "$(sql "SELECT count(*) FROM jobs j JOIN occupations o ON o.id = j.occupation_id WHERE j.source LIKE 'postings-e2e-%' AND (j.title IS DISTINCT FROM o.title OR j.posted_as IS NULL)")"
expect "the rule is written once and reads the career alone" 'Welder|NDT Technician (Ultrasonic)|Mechanical Engineer|1' "$(sql "SELECT concat_ws('|', job_title('Welder'), job_title('NDT Technician (Ultrasonic)'), job_title('  Mechanical Engineer '), (SELECT string_agg(pronargs::text, ',') FROM pg_proc WHERE proname = 'job_title'))")"
expect "its requirements as facts"          '{"yearsMax": 4, "yearsMin": 2, "education": "high school", "citizenship": "U.S. person", "certifications": ["AWS D1.1"]}' "$(job 101 j.requirements)"
expect "its skills, by their catalogue names" 'Flux-Cored Welding, MIG Welding' "$(job 101 "(SELECT string_agg(s.name, ', ' ORDER BY s.name) FROM job_skills js JOIN skills s ON s.id = js.skill_id WHERE js.job_id = j.id)")"
expect "a tool is kept with the skill it was named for" 'CNC Milling, PLC Programming|CNC Milling: Haas CNC machines, PLC Programming: Studio 5000' "$(job 102 "(SELECT string_agg(s.name, ', ' ORDER BY s.name) FROM job_skills js JOIN skills s ON s.id = js.skill_id WHERE js.job_id = j.id) || '|' || (SELECT string_agg(s.name || ': ' || t.name, ', ' ORDER BY s.name) FROM job_tools jt JOIN tools t ON t.id = jt.tool_id JOIN skills s ON s.id = jt.skill_id WHERE jt.job_id = j.id)")"
expect "pay the text states, in cents a year" '6200000|8100000|year' "$(job 102 "concat_ws('|', j.pay_min, j.pay_max, j.pay_period)")"
expect "a job with no pay stated has none"  '|' "$(job 103 "coalesce(j.pay_min::text, '') || '|' || coalesce(j.pay_max::text, '')")"
expect "a pay band that can only be a misprint is not said" '|' "$(job 111 "coalesce(j.pay_min::text, '') || '|' || coalesce(j.pay_max::text, '')")"
expect "and is not called full-time unless the feed says so" 'full-time' "$(job 103 j.employment_type)"
expect "when it was posted is the posting's day" '2026-11-10 12:00:00' "$(job 103 j.posted_at)"
expect "a posting that gives its date is not undated" 'f' "$(job 103 "coalesce(j.undated, false)")"
expect "one that gives none is: the day is the day it was first seen, and the page says Listed" 'true false' "$(sql "SELECT concat_ws(' ', posting_job_wanted('{\"title\": \"Welder\"}'::jsonb, NULL, NULL, NULL)->>'undated', posting_job_wanted('{\"title\": \"Welder\", \"postedAt\": \"2026-11-10\"}'::jsonb, NULL, NULL, NULL)->>'undated')")"
expect "it expires fourteen days after a complete listing last included it" 't' "$(job 101 "j.created_by IS NULL AND j.last_seen_at > now() - interval '5 minutes' AND j.expires_at BETWEEN (now() AT TIME ZONE 'UTC') + interval '13 days 23 hours' AND (now() AT TIME ZONE 'UTC') + interval '14 days 1 hour'")"
expect "a posting at a plant's own town and at the town beside it is one job there, not two" '1 112@palisade bend|NV' "$(sql "SELECT count(*) || ' ' || min(x.external_id) FROM jobs j JOIN external_references x ON x.entity_id = j.id AND x.source = 'POSTINGS_E2E_ACME' WHERE j.source = 'postings-e2e-acme' AND j.source_id LIKE '112%'")"
expect "every job is journalled"            '8 8' "$(sql "SELECT count(*) FILTER (WHERE op = 'job') || ' ' || count(*) FILTER (WHERE op = 'id') FROM intake_changes WHERE run_id = $R1")"
expect "of two plants in the town with no headcount, the one the plant merge would keep" 'E2E POSTINGS ACME TWIN FORKS SOUTH' "$(job 111 f.name)"
expect "and the line says how it was chosen" 't' "$(sql "SELECT look AND detail LIKE '%of 2 plants there, none with a headcount: the one the plant merge would keep%' FROM load_log WHERE run_id = $R1 AND source_id = '111' AND action = 'added'")"
# What the postings ask for that the catalogue lacks: counted in the run's report, kept nowhere else.
expect "a word the catalogue lacks is counted for the run" '[["Milltronics", 1]]' "$(sql "SELECT counts->'unknown' FROM intake_runs WHERE id = $R1")"
case "$OUT" in *"asked for and not in the catalogue (the 1 commonest, with how many postings): Milltronics 1"*) echo "ok    and the run's report says it";; *) echo "FAIL  unknown words in the report: $OUT"; fail=1;; esac
expect "it is not staged, and not on a job" 'f f' "$(sql "SELECT concat_ws(' ', (SELECT bool_or((payload::text || facts::text) ~* 'milltronics') FROM intake_records WHERE source LIKE 'postings-e2e-%'), (SELECT bool_or(to_jsonb(j)::text ~* 'milltronics') FROM jobs j WHERE source LIKE 'postings-e2e-%'))")"
# What the run says of itself: requests by platform, what was listed in full, what was not.
case "$OUT" in *"requests by platform: myworkdayjobs.com 17 of 300, "*"listed in full (4): e2e-acme, e2e-pages, e2e-works, e2e-long"*"cut short (1): e2e-refused (refused, nothing listed: api.lever.co/robots.txt answered 403"*) echo "ok    the run says its requests by platform, what it listed in full and what it did not";; *) echo "FAIL  run summary: $OUT"; fail=1;; esac

# Workday's shape: the text is asked for only where the title is kept.
RW=$(last_run works)
expect "a list and then the texts: one abroad left out by the filter, one title not ours, two texts read, one kept" 'read 3 2 2 1' "$(sql "SELECT concat_ws(' ', counts->>'outcome', counts->>'read', counts->>'notCareer', counts->>'texts', counts->>'jobsAdded') FROM intake_runs WHERE id = $RW")"
expect "robots, the list twice, two texts"  5 "$(asked e2e.wd1.myworkdayjobs.com)"
expect "the one that was read and not kept is noted, not staged" 'R4 R1' "$(sql "SELECT concat_ws(' ', (SELECT string_agg(source_id, ',') FROM posting_passes WHERE source = 'postings-e2e-works'), (SELECT string_agg(source_id, ',') FROM intake_records WHERE source = 'postings-e2e-works'))")"
expect "a long board: five pages of the list, a text for each of ours" 'applied read true 85 80 5 5 12' "$(counted "$(last_run long)" outcome complete read notCareer texts jobsAdded requests)"
expect "a board of two pages with its text" 'applied read true 120 3 3 3' "$(counted "$(last_run pages)" outcome complete read kept jobsAdded requests)"
expect "the day it was posted comes from the posting itself" '2026-11-16 00:00:00' "$(sql "SELECT posted_at FROM jobs WHERE source = 'postings-e2e-works'")"
# A company we do not list, and a site that says no.
expect "a company the registry names that we do not list is logged, and its board is not read" 'failed|not listed|0' "$(sql "SELECT concat_ws('|', state, counts->>'outcome', counts->>'requests') FROM intake_runs WHERE source = 'postings-e2e-ghost'")"
expect "the line says which"                't' "$(sql "SELECT look AND detail LIKE 'the registry names E2E Postings Nobody, which is not a company in our data%' FROM load_log WHERE load = 'postings-e2e-ghost' AND action = 'not listed'")"
expect "a refusal is recorded against the run" 'failed|refused|1|api.lever.co/robots.txt answered 403' "$(sql "SELECT concat_ws('|', state, counts->>'outcome', counts->>'requests', note) FROM intake_runs WHERE source = 'postings-e2e-refused'")"
expect "one request, and it was the robots file" 1 "$(asked api.lever.co)"

# --- The same boards again: nothing is written ------------------------------------
hashes "$RUN_TABLES" > "$D/after-first.txt"
BEFORE=$(asked e2e.wd1.myworkdayjobs.com)
OUT=$(ingest postings --only e2e-acme,e2e-works)
R2=$(last_run acme)
# A job's title is its name and its posting's is not: a run compares the posting with the title it was posted under, so nothing differs.
expect "the same board again: nothing is new" '0 0 9 0 0 0 0' "$(sql "SELECT concat_ws(' ', counts->>'new', counts->>'changed', counts->>'same', counts->>'gone', counts->>'jobsAdded', counts->>'jobsChanged', counts->>'jobsClosed') FROM intake_runs WHERE id = $R2")"
expect "and nothing is journalled"          0 "$(sql "SELECT count(*) FROM intake_changes WHERE run_id >= $R2")"
hashes "$RUN_TABLES" > "$D/after-second.txt"
expect "a run with nothing changed writes nothing but its own row" '' "$(diff "$D/after-first.txt" "$D/after-second.txt")"
expect "an unchanged listing costs no request for its text: robots and the list twice" 3 "$(( $(asked e2e.wd1.myworkdayjobs.com) - BEFORE ))"
expect "not for the one that is kept, and not for the one that was read and is not ours" '0 1' "$(sql "SELECT concat_ws(' ', counts->>'texts', counts->>'spared') FROM intake_runs WHERE id = $(last_run works)")"

# --- A later board: gone, changed, moved, added ------------------------------------
boards two
hashes "$RUN_TABLES" > "$D/before-third.txt"
OUT=$(ingest load postings-e2e-acme)
R3=$(last_run acme)
expect "a later board: new, changed, the same, gone" '1 2 6 1' "$(sql "SELECT concat_ws(' ', counts->>'new', counts->>'changed', counts->>'same', counts->>'gone') FROM intake_runs WHERE id = $R3")"
expect "jobs added, changed, closed"        '2 1 1' "$(sql "SELECT concat_ws(' ', counts->>'jobsAdded', counts->>'jobsChanged', counts->>'jobsClosed') FROM intake_runs WHERE id = $R3")"
expect "a changed posting corrects its job" '3000|3600' "$(job 101 "j.pay_min || '|' || j.pay_max")"
expect "the line says what changed"         't' "$(sql "SELECT detail LIKE 'Welder II, at Postville, NV: the posting changed: pay_max, pay_min' FROM load_log WHERE run_id = $R3 AND action = 'changed'")"
expect "a posting that moved: its old job is closed, a new one opened" 'closed:E2E POSTINGS ACME CASTINGS open:E2E POSTINGS ACME POSTVILLE PLANT' "$(sql "SELECT string_agg(j.status || ':' || f.name, ' ' ORDER BY f.name) FROM jobs j JOIN factories f ON f.id = j.factory_id WHERE j.source = 'postings-e2e-acme' AND j.source_id = '103'")"
expect "a posting gone for one run keeps its job open" 'open' "$(job 104 j.status)"
expect "a new posting is a new job"         'TIG Welder|2026-11-18 09:00:00' "$(job 110 "j.title || '|' || j.posted_at")"
OUT=$(ingest load postings-e2e-acme)
R4=$(last_run acme)
expect "gone for two runs running: closed, never deleted" "closed|No longer on the company's careers site" "$(job 104 "j.status || '|' || j.closed_reason")"
expect "the run says so"                    '0 0 1' "$(sql "SELECT concat_ws(' ', counts->>'jobsAdded', counts->>'jobsChanged', counts->>'jobsClosed') FROM intake_runs WHERE id = $R4")"
J104=$(job 104 j.id)
boards one
OUT=$(ingest load postings-e2e-acme)
R5=$(last_run acme)
expect "a posting that returns reopens its job" "open||$J104" "$(job 104 "j.status || '|' || coalesce(j.closed_reason, '') || '|' || j.id")"
expect "back, changed, gone; reopened"      '1 2 1 2' "$(sql "SELECT concat_ws(' ', counts->>'back', counts->>'changed', counts->>'gone', counts->>'jobsReopened') FROM intake_runs WHERE id = $R5")"
expect "no job was ever deleted by a run"   10 "$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-acme'")"

# --- Undo, newest first, and the database is as it was -----------------------------
OUT=$(ingest undo "$R3")
case "$OUT" in *"Undo run $R5 first"*) echo "ok    an earlier run is not undone before a later one";; *) echo "FAIL  undo order: $OUT"; fail=1;; esac
ingest undo "$R5" >/dev/null
ingest undo "$R4" >/dev/null
ingest undo "$R3" >/dev/null
hashes "$RUN_TABLES" > "$D/after-undo.txt"
expect "undoing the later runs puts every table back as it was before them" '' "$(diff "$D/before-third.txt" "$D/after-undo.txt")"
expect "a job a run closed is open again, one it added is gone" 'open|0' "$(job 104 j.status)|$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-acme' AND source_id = '110'")"
for run in $(sql "SELECT id FROM intake_runs WHERE source LIKE 'postings-e2e-%' AND state = 'applied' ORDER BY id DESC"); do ingest undo "$run" >/dev/null; done
expect "undoing every run removes every job, id and waiting place" '0 0 0 0' "$(sql "SELECT concat_ws(' ', (SELECT count(*) FROM jobs WHERE source LIKE 'postings-e2e-%'), (SELECT count(*) FROM external_references WHERE source LIKE 'POSTINGS_E2E_%'), (SELECT count(*) FROM posting_places WHERE source LIKE 'postings-e2e-%'), (SELECT count(*) FROM intake_records WHERE source LIKE 'postings-e2e-%'))")"
for slug in acme works ghost refused long pages; do ingest forget "postings-e2e-$slug" >/dev/null; done
hashes > "$D/after.txt"
expect "after undo and forget every table is exactly as it was" '' "$(diff "$D/before.txt" "$D/after.txt")"

# --- A listing that stops short is no evidence of what it did not list ---------------
fixture
boards one
ingest postings >/dev/null
# Two days pass. Then the board of two pages loses a welder from its first page, and the site says no from the second page on.
sql "UPDATE jobs SET last_seen_at = now() - interval '2 days', expires_at = expires_at - interval '2 days' WHERE source LIKE 'postings-e2e-%'" >/dev/null
boards three
printf '403 after 2' > "$D/feeds/refuse/careers.e2e-pages.test"
OUT=$(ingest postings --only e2e-pages)
P2=$(last_run pages)
expect "refused on page two: what the first page listed is staged, and the run says it did not reach the end" 'applied refused false 100 1 0 0' "$(counted "$P2" outcome complete read kept gone jobsClosed)"
case "$OUT" in *"cut short (1): e2e-pages (refused after 100 postings: "*"answered 403"*"starts again next run)"*) echo "ok    the run says what was cut and why";; *) echo "FAIL  cut summary: $OUT"; fail=1;; esac
expect "the line is one to read"            't' "$(sql "SELECT look AND detail LIKE '%the listing starts again at the next run; nothing is taken to be gone' FROM load_log WHERE run_id = $P2 AND action = 'refused'")"
expect "nothing is closed: not the welder that left, not the half that was not listed" '3' "$(open_jobs pages)"
expect "and no posting is marked gone"      '0' "$(sql "SELECT count(*) FROM intake_records WHERE source = 'postings-e2e-pages' AND gone_run_id IS NOT NULL")"
expect "a listing that stopped short moves no job's last sighting" '3' "$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-pages' AND last_seen_at < now() - interval '1 day'")"
printf '403 after 2' > "$D/feeds/refuse/careers.e2e-pages.test"
ingest postings --only e2e-pages >/dev/null
expect "a second run refused the same way closes nothing either" '3 applied false 0 0' "$(open_jobs pages) $(counted "$(last_run pages)" complete gone jobsClosed)"
rm "$D/feeds/refuse/careers.e2e-pages.test"
ingest postings --only e2e-pages >/dev/null
expect "read to its end: the welder that left is missed for the first time, and its job stays open" 'applied read true 1 0' "$(counted "$(last_run pages)" outcome complete gone jobsClosed)"
expect "the jobs a complete listing included are seen again" '2' "$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-pages' AND last_seen_at > now() - interval '5 minutes'")"
ingest postings --only e2e-pages >/dev/null
expect "gone from two complete listings running: closed" "closed|No longer on the company's careers site" "$(sql "SELECT status || '|' || closed_reason FROM jobs WHERE source = 'postings-e2e-pages' AND source_id = '5009'")"

# --- A platform's budget: the listing it cuts is taken up where it stopped -----------
# The long board has lost the welder at its head (L1). Six requests: the robots file, the first page, then four pages with the filter.
OUT=$(ingest postings --only e2e-long --budget 6)
L2=$(last_run long)
expect "the budget cuts the listing after four of its five pages" 'applied cut false 80 3 0 0 6' "$(counted "$L2" outcome complete read kept gone jobsClosed requests)"
expect "where it stopped, and what it had seen, are kept with the run" '80 3' "$(sql "SELECT concat_ws(' ', counts->'resume'->'next'->>'offset', jsonb_array_length(counts->'resume'->'seen')) FROM intake_runs WHERE id = $L2")"
case "$OUT" in *"myworkdayjobs.com: at most 6 requests in this run"*"requests by platform: myworkdayjobs.com 6 of 6"*"cut short (1): e2e-long (cut after 80 postings: the run's budget of 6 requests to myworkdayjobs.com is spent; taken up there next run)"*) echo "ok    the run says the budget, what it spent and what it cut";; *) echo "FAIL  budget summary: $OUT"; fail=1;; esac
expect "the welder that left is not gone: the listing did not reach its end" '5' "$(open_jobs long)"
# The next run: the cut listing has just had its turn (the whole of that run's budget), so the board that has waited
# longest goes first and the budget runs out before the cut listing is reached: no listing is taken up twice running.
WORKS=$(last_run works)
OUT=$(ingest postings --only e2e-works,e2e-long --budget 3)
expect "the board that has waited longest is read first, to its end" 'applied read true 3' "$(counted "$(last_run works)" outcome complete requests)"
expect "it had a run"                       't' "$(sql "SELECT $(last_run works) > $WORKS")"
case "$OUT" in *"not reached, first in line next run (1): e2e-long"*) echo "ok    the cut listing is not taken up ahead of it, and no run is recorded for it";; *) echo "FAIL  the cut listing waits its turn: $OUT"; fail=1;; esac
expect "no run for the cut listing"         "$L2" "$(last_run long)"
# The run after: the cut listing has waited longest now, and is taken up where it stopped.
WORKS=$(last_run works)
OUT=$(ingest postings --only e2e-works,e2e-long --budget 4)
L3=$(last_run long)
expect "taken up two pages before the cut, with the filter and no first page" '40 60 80' "$(offsets e2elong.wd1.myworkdayjobs.com 3)"
expect "read to its end over two runs"      'applied read true true 44 1 0 4' "$(counted "$L3" outcome complete resumed read gone jobsClosed requests)"
expect "what the first of the two runs saw is not gone; the welder that left is, for the first time" 'L1' "$(sql "SELECT string_agg(source_id, ' ' ORDER BY source_id) FROM intake_records WHERE source = 'postings-e2e-long' AND gone_run_id IS NOT NULL")"
expect "its job waits for a second complete listing" '5' "$(open_jobs long)"
expect "every job the listing included is seen again, the ones before the cut too" '4' "$(sql "SELECT count(*) FROM jobs WHERE source = 'postings-e2e-long' AND last_seen_at > now() - interval '5 minutes'")"
case "$OUT" in *"not reached, first in line next run (1): e2e-works"*) echo "ok    a board the budget did not reach is said, and no run is recorded for it";; *) echo "FAIL  not reached: $OUT"; fail=1;; esac
expect "no run"                             "$WORKS" "$(last_run works)"
expect "a run notes the budget its platform had, which is what makes a cut run a turn" '6 4' "$(sql "SELECT concat_ws(' ', (SELECT counts->>'budget' FROM intake_runs WHERE id = $L2), (SELECT counts->>'budget' FROM intake_runs WHERE id = $L3))")"
# With the budget it has by itself: the board that has waited longest for its turn goes first.
ingest postings --only e2e-long,e2e-works >/dev/null
expect "the board that has waited longest first" 't' "$(sql "SELECT (SELECT max(id) FROM intake_runs WHERE source = 'postings-e2e-works') < (SELECT max(id) FROM intake_runs WHERE source = 'postings-e2e-long')")"
expect "gone from two complete listings: closed" "closed|No longer on the company's careers site" "$(sql "SELECT status || '|' || closed_reason FROM jobs WHERE source = 'postings-e2e-long' AND source_id = 'L1'")"
expect "a run cut by a budget is undone like any other" 'undone' "$(ingest undo "$(last_run long)" >/dev/null; ingest undo "$L3" >/dev/null; ingest undo "$L2" >/dev/null; sql "SELECT state FROM intake_runs WHERE id = $L2")"
expect "and the board is as the first run left it" '5 0' "$(open_jobs long) $(sql "SELECT count(*) FROM intake_records WHERE source = 'postings-e2e-long' AND gone_run_id IS NOT NULL")"

# --- A job that came from a posting, as each person reads it ----------------------
fixture
boards one
ingest postings >/dev/null
RA=$(last_run acme)
J101=$(job 101 j.id)
J102=$(job 102 j.id)
ACME=$(sql "SELECT id FROM companies WHERE name = 'E2E Postings Acme'")
PLANT=$(sql "SELECT id FROM factories WHERE name = 'E2E POSTINGS ACME POSTVILLE PLANT'")
YARD=$(sql "SELECT id FROM factories WHERE name = 'E2E POSTINGS ACME PALISADE YARD'")
WELDER=$(sql "SELECT id FROM occupations WHERE title = 'Welder'")
MIG=$(sql "SELECT id FROM skills WHERE name = 'MIG Welding'")
uid() { sql "SELECT id FROM users WHERE email = '$1-$RUN@postings.test'"; }

# A visitor
OUT=$(req anon GET '/jobs?q=E2E+Postings&limit=3')
check "sourced jobs are in the jobs list"   200 "$OUT" '"companyName":"E2E Postings '
expect "the list says how many match in all, and gives a page" '17 3 0' "$(printf '%s' "$OUT" | j "total + ' ' + o.jobs.length + ' ' + o.offset")"
FIRST=$(printf '%s' "$OUT" | j "jobs.map((x) => x.id).join(' ')")
expect "the next page carries on where the first stopped" '3 0' "$(req anon GET '/jobs?q=E2E+Postings&limit=3&offset=3' | j "jobs.length + ' ' + o.jobs.filter((x) => '$FIRST'.includes(x.id)).length")"
expect "the newest day first"               'true' "$(req anon GET '/jobs?q=E2E+Postings' | j "jobs.every((x, i, all) => i === 0 || all[i - 1].postedAt.slice(0, 10) >= x.postedAt.slice(0, 10))")"
# Acme and its Castings both posted on the 10th: one job of each in turn, not one company's block and then the other's.
expect "within a day the companies take turns" '2 2' "$(req anon GET '/jobs?q=E2E+Postings+Acme' | j "jobs.filter((x) => x.postedAt.startsWith('2026-11-10')).map((x) => x.companyName).reduce((out, name, i, all) => i % 2 === 1 && i < 4 ? out.concat(new Set([all[i - 1], name]).size) : out, []).join(' ')")"
expect "and the order is the same every time it is asked" 'true' "$(A=$(req anon GET '/jobs?q=E2E+Postings' | j "jobs.map((x) => x.id).join(' ')"); B=$(req anon GET '/jobs?q=E2E+Postings' | j "jobs.map((x) => x.id).join(' ')"); [ "$A" = "$B" ] && echo true)"
expect "what was typed narrows it: title, company and place" '2' "$(req anon GET '/jobs?q=welder+E2E+Postings+postville' | j total)"
expect "a state narrows it"                 'true' "$(req anon GET '/jobs?state=NV&q=E2E+Postings' | j "total === 17 && o.jobs.every((x) => x.state === 'NV')")"
expect "near a place, nearest first"        'E2E POSTINGS ACME POSTVILLE PLANT' "$(req anon GET '/jobs?near=40.5,-117.6&within=5&q=welder' | j "jobs[0].factoryName")"
check "what is open, and where"             200 "$(req anon GET /jobs/summary)" '"state":"NV"'
expect "the summary counts every open job"  'true' "$(req anon GET /jobs/summary | j "total >= 17 && o.states.find((x) => x.state === 'NV').jobs >= 17")"
OUT=$(req anon GET /jobs/$J101)
check "a sourced job's page"                200 "$OUT" '"fromSource":true'
expect "it carries facts and a link, no description" 'Welder||https://jobs.ashbyhq.com/e2e-acme/101|II|2|true|false' "$(printf '%s' "$OUT" | j "job && [o.job.title, o.job.description, o.job.applyUrl, o.job.levelWord, o.job.levelRank, o.job.isOpen, o.canManage].join('|')")"
expect "its requirements, in the reader's words" '2|4|high school|AWS D1.1|U.S. person' "$(printf '%s' "$OUT" | j "job && [o.job.requirements.yearsMin, o.job.requirements.yearsMax, o.job.requirements.education, o.job.requirements.certifications[0], o.job.requirements.citizenship].join('|')")"
expect "its skills"                         'Flux-Cored Welding, MIG Welding' "$(printf '%s' "$OUT" | j "skills.map((x) => x.name).sort().join(', ')")"
expect "a tool is under the skill it was named for" 'CNC Milling: Haas CNC machines; PLC Programming: Studio 5000' "$(req anon GET /jobs/$J102 | j "skills.map((x) => x.name + ': ' + x.tools.map((m) => m.name).join(', ')).sort().join('; ')")"
# The answer carries the career's whole path, each skill saying whether the posting names it. The page lists the named
# ones as the job's own skills and keeps the rest behind one closed line, the career's range: it never says the whole
# path is what the job takes.
WELDER_PATH=$(sql "SELECT COUNT(*) FROM occupation_skills WHERE occupation_id = '$WELDER'")
expect "a sourced job's path is its career's" "career $WELDER_PATH" "$(printf '%s' "$OUT" | j "path.of + ' ' + o.path.skills.length")"
expect "more than the posting names"        'true' "$(printf '%s' "$OUT" | j "path.skills.length > o.skills.length")"
expect "what the posting names is marked, on the path or after it" 'Flux-Cored Welding, MIG Welding' "$(printf '%s' "$OUT" | j "path.skills.concat(o.path.alsoNamed).filter((x) => x.named).map((x) => x.name).sort().join(', ')")"
expect "what is after the path is not on it" "$(sql "SELECT COUNT(*) FROM job_skills js WHERE js.job_id = '$J101' AND NOT EXISTS (SELECT 1 FROM occupation_skills os WHERE os.occupation_id = '$WELDER' AND os.skill_id = js.skill_id)")" "$(printf '%s' "$OUT" | j "path.alsoNamed.length")"
expect "the path is in order, each skill with its group" 'true' "$(printf '%s' "$OUT" | j "path.skills.every((x, i, all) => x.group && x.domain && (i === 0 || all[i - 1].level <= x.level))")"
expect "the tools stand beside their skills there too" 'CNC Milling: Haas CNC machines; PLC Programming: Studio 5000' "$(req anon GET /jobs/$J102 | j "path.skills.concat(o.path.alsoNamed).filter((x) => x.tools.length).map((x) => x.name + ': ' + x.tools.map((m) => m.name).join(', ')).sort().join('; ')")"
S101=$(sql "SELECT serial FROM jobs WHERE id = '$J101'")
expect "its address ends in its number"     "/jobs/e2e-postings-acme/welder/$S101" "$(printf '%s' "$OUT" | j job.href)"
check "and the number finds it"             200 "$(req anon GET /jobs/by-number/$S101)" "\"id\":\"$J101\""
expect "other open jobs for the career at the company, this one left out" 'true' "$(printf '%s' "$OUT" | j "others.career.total >= 1 && o.others.career.jobs.every((x) => x.id !== '$J101' && x.occupationTitle === 'Welder')")"
# Where the company has its own version of the career, the path is the version's.
LEFT=$(sql "SELECT skill_id FROM occupation_skills WHERE occupation_id = '$WELDER' AND skill_id <> '$MIG' ORDER BY skill_id LIMIT 1")
sql "INSERT INTO company_careers (company_id, occupation_id, origin, published_at) VALUES ('$ACME', '$WELDER', 'admin', now())" >/dev/null
sql "INSERT INTO company_career_skills (company_career_id, skill_id, change) SELECT id, '$LEFT', 'left_out' FROM company_careers WHERE company_id = '$ACME' AND occupation_id = '$WELDER'" >/dev/null
expect "the company's version of the career is the path" "version $((WELDER_PATH - 1)) false" "$(req anon GET /jobs/$J101 | j "path.of + ' ' + o.path.skills.length + ' ' + o.path.skills.some((x) => x.id === '$LEFT')")"
sql "DELETE FROM company_careers WHERE company_id = '$ACME' AND occupation_id = '$WELDER'" >/dev/null
expect "the company's page lists its jobs"  'true' "$(req anon GET /companies/$ACME | j "jobs.some((x) => x.id === '$J101')")"
expect "the plant's page lists its jobs"    'true' "$(req anon GET /factories/$PLANT | j "jobs.some((x) => x.id === '$J101')")"
# Thirteen welders' jobs are open; a page lists the first twelve in the list's order and says how many there are.
E2E_JOBS=$(sql "SELECT string_agg(id::text, ' ') FROM jobs WHERE source LIKE 'postings-e2e-%'")
expect "the career's page lists them"       'true true' "$(req anon GET /occupations/$WELDER | j "jobs.some((x) => '$E2E_JOBS'.includes(x.id)) + ' ' + (o.openJobCount >= 13 && o.jobs.length === 12)")"
expect "the skill's page lists the jobs that ask for it" 'true' "$(req anon GET /skills/$MIG | j "jobs.some((x) => x.id === '$J101')")"
expect "a page lists the newest few and says how many are open in all" '6 6' "$(req anon GET /companies/$ACME | j "jobs.length + ' ' + o.openJobCount")"
expect "the jobs list narrows to a company, a plant and a skill, as their pages link" '6 2 10' "$(req anon GET "/jobs?companyId=$ACME" | j total) $(req anon GET "/jobs?factoryId=$PLANT" | j total) $(req anon GET "/jobs?skillId=$MIG&q=E2E+Postings" | j total)"
expect "search finds it"                    'true' "$(req anon GET '/search?q=E2E+Postings+Acme' | j "results.jobs.count >= 1")"
AT=$(req anon GET /factories/pins/labels | j "ids.indexOf('$PLANT')")
expect "the map's pins count it"            'true' "$(req anon GET /factories/pins | j "j[$AT] >= 1")"
# Named by its career wherever it is listed; the title its employer posted it under is searched and never given (the
# opening's own name, read from it, is: below).
FOUNDRY=$(sql "SELECT id FROM factories WHERE name = 'E2E POSTINGS ACME POSTVILLE FOUNDRY'")
MACHINIST=$(sql "SELECT id FROM occupations WHERE title = 'CNC Machinist'")
expect "the list names a job by its career" 'CNC Machinist' "$(req anon GET '/jobs?q=E2E+Postings+machinist' | j "jobs.map((x) => x.title).join(', ')")"
expect "a word only the employer's title has still finds it" "$J102" "$(req anon GET '/jobs?q=N0309' | j "jobs.map((x) => x.id).join(' ')")"
expect "with the rest of what was typed"    "1 0" "$(req anon GET '/jobs?q=N0309+postville' | j total) $(req anon GET '/jobs?q=N0309+welder' | j total)"
expect "the header's search finds it so too, under its name" "$J102|CNC Machinist" "$(req anon GET '/search?q=N0309' | j "results.jobs.items.map((x) => x.id + '|' + x.name).join(' ')")"
# A job found only by the title it was posted under is listed after the jobs whose rows say what was typed, though it is
# the newest: "weld" lists the welders before a machinist posted under "... - Weld Cell". The same in the header's search.
POSTED_102=$(job 102 j.posted_as); AT_102=$(job 102 j.posted_at)
sql "UPDATE jobs SET posted_as = 'Sr. CNC Machinist - Weld Cell N0309', posted_at = now() + interval '1 day' WHERE id = '$J102'" >/dev/null
OUT=$(req anon GET "/jobs?companyId=$ACME&q=weld")
expect "the jobs whose rows say the word come first, the one found by its posted title after them" 'true' "$(printf '%s' "$OUT" | j "jobs.length > 1 && o.jobs.findIndex((x) => x.id === '$J102') === o.jobs.length - 1 && o.jobs.slice(0, -1).every((x) => /weld/i.test(x.title))")"
expect "with nothing typed the newest is first, as before" "$J102" "$(req anon GET "/jobs?companyId=$ACME&limit=1" | j "jobs[0].id")"
expect "the header's search lists them in that order too" 'true' "$(req anon GET '/search?q=E2E+Postings+Acme+weld&limit=20' | j "results.jobs.items.length > 1 && o.results.jobs.items.findIndex((x) => x.id === '$J102') === o.results.jobs.items.length - 1")"
sql "UPDATE jobs SET posted_as = '$POSTED_102', posted_at = '$AT_102' WHERE id = '$J102'" >/dev/null
# Every job the API gives carries its own name beside its standard one (`ownName`): the title its employer posted it
# under with what a page states elsewhere cut out, read by the server on every row (shared/jobOwnName.ts through
# server/lib/jobRows.ts) and stored nowhere. Every list of jobs carries it, and it is what the function gives for the
# job's posted title, its career, its company and its factory.
expect "the own name is the posted title where nothing of it is said elsewhere, and none where it says only the career" 'CNC Machinist|Sr. CNC Machinist - N0309 (Foundry) Industrial Electrician|null Welder|Welder II' "$(req anon GET "/jobs?companyId=$ACME&limit=100" | j "jobs.filter((x) => ['$J101', '$J102', '$(job 111 j.id)'].includes(x.id)).map((x) => x.title + '|' + x.ownName).sort().join(' ')")"
expect "a job found by a word of its posted title says why: the list gives its own name" "$J102|CNC Machinist|Sr. CNC Machinist - N0309 (Foundry)" "$(req anon GET '/jobs?q=N0309' | j "jobs.map((x) => [x.id, x.title, x.ownName].join('|')).join(' ')")"
expect "and so does the header's search, on the job's line" "CNC Machinist|Sr. CNC Machinist - N0309 (Foundry)|Sr. CNC Machinist - N0309 (Foundry) · E2E Postings Acme · Postville, NV" "$(req anon GET '/search?q=N0309' | j "results.jobs.items.map((x) => [x.name, x.ownName, x.subtitle].join('|')).join(' ')")"
# A title that carries its shift, its town and a requisition number: the own name is the rest. The job is still found by
# the number, and no answer says the number, the note or the posted title itself.
sql "UPDATE jobs SET posted_as = 'Sr. CNC Machinist - N0309 (Foundry) - 2nd Shift - Postville, NV - R-20412' WHERE id = '$J102'" >/dev/null
OWN_102='Sr. CNC Machinist - N0309 (Foundry)'
expect "still found by what was cut, in the list and in the header's search" "1 $J102" "$(req anon GET '/jobs?q=R-20412' | j total) $(req anon GET '/search?q=R-20412' | j "results.jobs.items.map((x) => x.id).join(' ')")"
MACHINIST_INDUSTRY='Fabricated Metal Product Manufacturing'
sql "UPDATE factories SET primary_naics_description = '$MACHINIST_INDUSTRY' WHERE id = '$FOUNDRY'" >/dev/null
SERIAL_102=$(sql "SELECT serial FROM jobs WHERE id = '$J102'")
GIVEN=''; UNNAMED=''
for path in '/jobs?q=N0309' '/jobs?q=R-20412' "/jobs?companyId=$ACME" "/jobs/$J102" "/jobs/by-number/$SERIAL_102" "/jobs/$J101" "/companies/$ACME" "/companies/$ACME/careers" "/factories/$FOUNDRY" "/occupations/$MACHINIST" "/skills/$MIG" '/search?q=N0309' '/search?q=E2E+Postings+Acme' '/map/states/NV/overview' '/map/bounds/overview?west=-117.9&south=40.2&east=-117.3&north=40.8' '/industries?state=NV' '/industries/fabricated-metals?state=NV'; do
  BODY=$(req anon GET "$path" | sed '$d')
  # (The header's search says back what was typed, so a typed word alone proves nothing there: the words around it do.)
  printf '%s' "$BODY" | grep -q 'posted_as\|postedAs' && GIVEN="$GIVEN $path"
  # Every job row in the answer has the key, whatever list it stands in: a row is anything with a serial and a title.
  printf '%s' "$BODY" | node -e "let s='';process.stdin.on('data',(d)=>s+=d).on('end',()=>{let rows=0,bare=0;const walk=(v)=>{if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object'){if(typeof v.serial==='number'&&typeof v.title==='string'){rows+=1;if(!('ownName' in v))bare+=1;}Object.values(v).forEach(walk);}};walk(JSON.parse(s));process.exit(bare>0?1:0)})" || UNNAMED="$UNNAMED $path"
done
expect "no answer has a posted_as field: the posted title is given only as the own name" '' "$GIVEN"
expect "every job row of every answer carries its own name" '' "$UNNAMED"
expect "the lists that hold job rows hold some here" 'true true true true true' "$(req anon GET "/jobs/$J101" | j "others.career.jobs.concat(o.others.factory.jobs).length > 0") $(req anon GET "/factories/$FOUNDRY" | j "jobs.length > 0") $(req anon GET '/map/bounds/overview?west=-117.9&south=40.2&east=-117.3&north=40.8' | j "jobs.length > 0") $(req anon GET '/industries/fabricated-metals?state=NV' | j "jobs.some((x) => x.id === '$J102' && x.ownName !== null)") $(req anon GET "/skills/$MIG" | j "jobs.length > 0")"
sql "UPDATE factories SET primary_naics_description = NULL WHERE id = '$FOUNDRY'" >/dev/null
sql "UPDATE jobs SET posted_as = '$POSTED_102' WHERE id = '$J102'" >/dev/null
expect "the answers that list it name it for its career, and its page says the level as a fact" 'true true true' "$(req anon GET "/factories/$FOUNDRY" | j "jobs.some((x) => x.id === '$J102' && x.title === 'CNC Machinist')") $(req anon GET "/occupations/$MACHINIST" | j "jobs.some((x) => x.id === '$J102' && x.title === 'CNC Machinist')") $(req anon GET "/jobs/$J102" | j "job.title === 'CNC Machinist' && o.job.levelWord === 'Senior' && o.job.levelRank === 3")"

# A seeker
check "sign-up seeker"                      201 "$(req s POST /auth/sign-up "{\"email\":\"seeker-$RUN@postings.test\",\"name\":\"Sam Seeker\",$PW}")"
check "the seeker holds a skill"            200 "$(req s PUT /me/skills/$MIG '{"status":"held"}')"
expect "the job says which of its skills the person holds" 'Flux-Cored Welding:false MIG Welding:true' "$(req s GET /jobs/$J101 | j "skills.map((x) => x.name + ':' + x.held).sort().join(' ')")"
expect "and so does the path"               'true 1' "$(req s GET /jobs/$J101 | j "path.skills.concat(o.path.alsoNamed).find((x) => x.name === 'MIG Welding').held + ' ' + o.path.skills.concat(o.path.alsoNamed).filter((x) => x.held).length")"
check "applying is on the company's own site" 400 "$(req s POST /jobs/$J101/apply '{}')" "own site"

# A member of the company
check "sign-up member"                      201 "$(req m POST /auth/sign-up "{\"email\":\"member-$RUN@postings.test\",\"name\":\"Mel Member\",\"purpose\":\"hire\",$PW}")"
sql "INSERT INTO company_members (company_id, user_id, role, status) VALUES ('$ACME', '$(uid member)', 'member', 'active')" >/dev/null
expect "a member can see it is the company's" 'true true' "$(req m GET /jobs/$J101 | j "canManage + ' ' + o.job.fromSource")"
check "a member cannot edit it"             409 "$(req m PATCH /jobs/$J101 '{"title":"Welder, edited"}')" "kept in step"
check "nor close it"                        409 "$(req m PATCH /jobs/$J101 '{"status":"closed"}')" "careers site"
check "nor delete it"                       409 "$(req m DELETE /jobs/$J101)" "careers site"
expect "it is as it was"                    'Welder|open|Welder II' "$(job 101 "j.title || '|' || j.status || '|' || j.posted_as")"
check "a stranger cannot either"            403 "$(req s PATCH /jobs/$J101 '{"title":"x"}')"
OUT=$(req m GET /employer)
expect "Your company lists what members posted, and counts the rest" '0 6' "$(printf '%s' "$OUT" | j "companies.filter((c) => c.companyId === '$ACME').map((c) => c.jobs.length + ' ' + c.listedJobs)[0]")"
check "nobody applied, so there is nothing to read" 200 "$(req m GET /jobs/$J101/applications)" '"applications":\[\]'

# --- Admin Tools: each employer's latest run, and the places that wait --------------
check "sign-up admin"                       201 "$(req a POST /auth/sign-up "{\"email\":\"admin-$RUN@postings.test\",\"name\":\"Ada Admin\",$PW}")"
DATABASE_URL="$DB" node "$ROOT/scripts/make-admin.mjs" "admin-$RUN@postings.test" >/dev/null 2>&1
for path in /admin/postings /admin/postings/places; do
  check "401 GET $path"                     401 "$(req anon GET "$path")"
  check "403 GET $path"                     403 "$(req s GET "$path")"
done
check "401 deciding a place"                401 "$(req anon POST /admin/postings/places '{}')"
check "403 deciding a place"                403 "$(req m POST /admin/postings/places '{}')"
OUT=$(req a GET /admin/postings)
check "the employers' runs"                 200 "$OUT" '"slug":"postings-e2e-acme"'
expect "read, kept, added, changed, closed, waiting" 'read 11 9 8 0 0 2 1' "$(printf '%s' "$OUT" | j "sources.filter((x) => x.slug === 'postings-e2e-acme').map((x) => [x.run.outcome, x.run.read, x.run.kept, x.run.added, x.run.changed, x.run.closed, x.run.waiting, x.waitingPlaces].join(' '))[0]")"
expect "each run says what its postings asked for that the catalogue lacks" "$(sql "SELECT COALESCE(counts->'unknown', '[]'::jsonb) FROM intake_runs WHERE source = 'postings-e2e-acme' ORDER BY id DESC LIMIT 1" | tr -d ' ')" "$(printf '%s' "$OUT" | j "sources.filter((x) => x.slug === 'postings-e2e-acme').map((x) => JSON.stringify(x.run.unknown))[0]")"
expect "a refusal, with what refused"       'refused|api.lever.co/robots.txt answered 403' "$(printf '%s' "$OUT" | j "sources.filter((x) => x.slug === 'postings-e2e-refused').map((x) => x.run.outcome + '|' + x.run.why)[0]")"
expect "a company we do not list"           'not listed' "$(printf '%s' "$OUT" | j "sources.find((x) => x.slug === 'postings-e2e-ghost').run.outcome")"
expect "a board read to its end today is not stale" 'false true' "$(printf '%s' "$OUT" | j "sources.filter((x) => x.slug === 'postings-e2e-acme').map((x) => [x.stale, x.lastComplete !== null].join(' '))[0]")"
expect "a board never read to its end is stale" 'true null' "$(printf '%s' "$OUT" | j "sources.filter((x) => x.slug === 'postings-e2e-refused').map((x) => [x.stale, String(x.lastComplete)].join(' '))[0]")"
STALE0=$(( $(req a GET /admin/overview | j staleBoards) ))
sql "UPDATE intake_runs SET started_at = started_at - interval '3 days' WHERE source = 'postings-e2e-acme'" >/dev/null
expect "a board whose last full listing is three days old is stale" 'true' "$(req a GET /admin/postings | j "sources.find((x) => x.slug === 'postings-e2e-acme').stale")"
expect "and the overview counts it beside Activity" "$(( STALE0 + 1 ))" "$(req a GET /admin/overview | j staleBoards)"
sql "UPDATE intake_runs SET started_at = started_at + interval '3 days' WHERE source = 'postings-e2e-acme'" >/dev/null
expect "employers' postings are not among the sources of plants" 'undefined' "$(req a GET /admin/intake/sources | j "sources.find((x) => x.slug.startsWith('postings-'))")"
WAITING0=$(( $(req a GET /admin/overview | j waitingPlaces) ))
OUT=$(req a GET /admin/postings/places)
check "the places that wait"                200 "$OUT" '"city":"Nowhere Springs"'
expect "the employer, the place, how many postings and their titles" 'E2E Postings Acme|Nowhere Springs|NV|2|Manufacturing Engineer, Production Technician' "$(printf '%s' "$OUT" | j "places.filter((x) => x.source === 'postings-e2e-acme').map((x) => [x.employer, x.city, x.state, x.postings, x.titles.join(', ')].join('|'))[0]")"
expect "and the company's plants in that state to choose from" 'true' "$(printf '%s' "$OUT" | j "places.find((x) => x.source === 'postings-e2e-acme').plants.some((x) => x.id === '$YARD')")"
PLACE='{"source":"postings-e2e-acme","placeKey":"nowhere springs|NV"'
check "a decision that is not one"          400 "$(req a POST /admin/postings/places "$PLACE,\"decision\":\"maybe\"}")" 'point, leave or wait'
check "pointing needs a plant"              400 "$(req a POST /admin/postings/places "$PLACE,\"decision\":\"point\"}")" 'Choose a factory'
check "a place that is not on the list"     404 "$(req a POST /admin/postings/places '{"source":"postings-e2e-acme","placeKey":"atlantis|NV","decision":"leave"}')"
OUT=$(req a POST /admin/postings/places "$PLACE,\"decision\":\"point\",\"plantId\":\"$YARD\"}")
check "point the place at a plant"          200 "$OUT" '"status":"pointed"'
expect "every posting naming it follows, at once" '2' "$(printf '%s' "$OUT" | j jobs)"
expect "the jobs are at that plant"         'Manufacturing Engineer, Production Technician' "$(sql "SELECT string_agg(j.title, ', ' ORDER BY j.title) FROM jobs j WHERE j.source = 'postings-e2e-acme' AND j.source_id IN ('105', '109') AND j.factory_id = '$YARD' AND j.status = 'open'")"
expect "the place no longer waits"          "$(( WAITING0 - 1 ))" "$(req a GET /admin/overview | j waitingPlaces)"
expect "the act is on record"               'postings pointed here|Nowhere Springs, NV|2' "$(req a GET '/admin/audit?kind=factory&limit=20' | j "entries.filter((e) => e.recordId === '$YARD').map((e) => [e.action, e.detail.place, e.detail.jobs].join('|'))[0]")"
# The next run agrees with the admin: nothing changes.
ingest load postings-e2e-acme >/dev/null
expect "the next run leaves the admin's jobs as they are" '0 0 0' "$(sql "SELECT concat_ws(' ', counts->>'jobsAdded', counts->>'jobsChanged', counts->>'jobsClosed') FROM intake_runs WHERE id = $(last_run acme)")"
OUT=$(req a POST /admin/postings/places "$PLACE,\"decision\":\"wait\"}")
check "take it back"                        200 "$OUT" '"status":"waiting"'
expect "the jobs made by pointing are closed" '2 closed' "$(printf '%s' "$OUT" | j jobs) $(sql "SELECT DISTINCT status FROM jobs WHERE source = 'postings-e2e-acme' AND source_id IN ('105', '109')")"
check "leave the place"                     200 "$(req a POST /admin/postings/places "$PLACE,\"decision\":\"leave\"}")" '"status":"left"'
expect "a place that was left is not asked about again" 'undefined' "$(req a GET /admin/postings/places | j "places.find((x) => x.source === 'postings-e2e-acme')")"
ingest load postings-e2e-acme >/dev/null
expect "nor by the next run"                'left' "$(sql "SELECT status FROM posting_places WHERE source = 'postings-e2e-acme'")"
expect "leaving is on record too"           'postings place left, postings place waits again' "$(req a GET '/admin/audit?kind=company&limit=20' | j "entries.filter((e) => e.recordId === '$ACME').map((e) => e.action).sort().join(', ')")"

# --- Places decided by the data (data/employers/places.json, scripts/build-posting-places-sql.mjs) ------------------
# The file points Nowhere Springs at the yard and leaves Mirage Flats, an office no plant stands in. Its SQL is run as
# the migration runs it.
places() { # file: the places, as data/employers/places.json holds them
  node "$ROOT/scripts/build-posting-places-sql.mjs" --registry "$ROOT/tests/api/postings/boards.json" --out "$D/places.sql" "$1" 2>/dev/null && psql "$DB" -qtA -f "$D/places.sql" >/dev/null 2>&1
}
cat > "$D/places.json" <<'JSON'
{ "places": [
  { "employer": "E2E Postings Acme", "city": "Nowhere Springs", "state": "NV", "decision": "point", "company": "E2E Postings Acme",
    "plant": "E2E POSTINGS ACME PALISADE YARD", "stored": true, "why": "The yard is over the town line.", "sources": ["https://example.com/yard"] },
  { "employer": "E2E Postings Acme", "city": "Mirage Flats", "state": "NV", "decision": "leave", "kind": "sales office",
    "why": "An office; nothing is made there.", "sources": ["https://example.com/office"] }
] }
JSON
check_places() { sql "SELECT string_agg(concat_ws(' ', place_key, status, (factory_id = '$YARD')::text, (decided_by IS NULL)::text, (decided_at IS NOT NULL)::text), '; ' ORDER BY place_key) FROM posting_places WHERE source = 'postings-e2e-acme'"; }
places "$D/places.json"
expect "a place a person left is not changed by the file"  'mirage flats|NV left true true; nowhere springs|NV left false true' "$(check_places)"
expect "and the file says so"               'left as a person decided' "$(sql "SELECT action FROM load_log WHERE load = 'posting-places' AND source_id = 'postings-e2e-acme' AND detail LIKE 'Nowhere Springs%'")"
check "the person takes it back"            200 "$(req a POST /admin/postings/places "$PLACE,\"decision\":\"wait\"}")" '"status":"waiting"'
places "$D/places.json"
expect "a place a person took back is not changed by the file either: taking back is a decision" 'mirage flats|NV left true true; nowhere springs|NV waiting true false' "$(check_places)"
# On a database where no person has touched the place (their lines are not there), the file decides it.
sql "DELETE FROM audit_log WHERE action LIKE 'postings %' AND detail->>'place' = 'Nowhere Springs, NV' AND actor_id IS NOT NULL" >/dev/null
places "$D/places.json"
expect "a place no person decided is pointed by the file, and named as nobody's decision" 'mirage flats|NV left true true; nowhere springs|NV pointed true true true' "$(check_places)"
expect "the act is on record, made by the data" 'postings pointed here||Nowhere Springs, NV' "$(req a GET '/admin/audit?kind=factory&limit=20' | j "entries.filter((e) => e.recordId === '$YARD').map((e) => [e.action, e.actorName, e.detail.place].join('|'))[0]")"
expect "and so is the place left"           'postings place left||Mirage Flats, NV' "$(req a GET '/admin/audit?kind=company&limit=20' | j "entries.filter((e) => e.recordId === '$ACME' && e.actorName === '').map((e) => [e.action, e.actorName, e.detail.place].join('|'))[0]")"
expect "neither waits"                      'undefined' "$(req a GET /admin/postings/places | j "places.find((x) => x.source === 'postings-e2e-acme')")"
expect "its postings are jobs at the plant the file names at once, as when a person points it" 'Manufacturing Engineer, Production Technician' "$(sql "SELECT string_agg(j.title, ', ' ORDER BY j.title) FROM jobs j WHERE j.source = 'postings-e2e-acme' AND j.source_id IN ('105', '109') AND j.factory_id = '$YARD' AND j.status = 'open'")"
ingest load postings-e2e-acme >/dev/null
expect "and the next run leaves them there" 'Manufacturing Engineer, Production Technician' "$(sql "SELECT string_agg(j.title, ', ' ORDER BY j.title) FROM jobs j WHERE j.source = 'postings-e2e-acme' AND j.source_id IN ('105', '109') AND j.factory_id = '$YARD' AND j.status = 'open'")"
LINES=$(sql "SELECT count(*) FROM load_log WHERE load = 'posting-places'")
BEFORE=$(sql "SELECT md5(string_agg(row(place_key, status, factory_id, decided_at)::text, ';' ORDER BY place_key)) FROM posting_places WHERE source = 'postings-e2e-acme'")
places "$D/places.json"
expect "the file again changes nothing and writes nothing" "$LINES $BEFORE" "$(sql "SELECT count(*) FROM load_log WHERE load = 'posting-places'") $(sql "SELECT md5(string_agg(row(place_key, status, factory_id, decided_at)::text, ';' ORDER BY place_key)) FROM posting_places WHERE source = 'postings-e2e-acme'")"
# A plant the file names that is not there: the place is left waiting, and the line is marked for a look.
sed 's/ACME PALISADE YARD/ACME NO SUCH YARD/; s/Nowhere Springs/Dry Wash/' "$D/places.json" > "$D/places-missing.json"
places "$D/places-missing.json"
expect "a plant that is not found is said, with look, and nothing is written" 'plant not found t 0' "$(sql "SELECT concat_ws(' ', action, look) FROM load_log WHERE load = 'posting-places' AND source_id = 'postings-e2e-acme' AND detail LIKE 'Dry Wash%'") $(sql "SELECT count(*) FROM posting_places WHERE source = 'postings-e2e-acme' AND place_key = 'dry wash|NV'")"

# A plant that goes takes its jobs' ids with it; the next run does not trip on them.
sql "DELETE FROM jobs WHERE id = '$J102'" >/dev/null
OUT=$(ingest load postings-e2e-acme)
expect "a job that was removed by hand is made again, once" '1 1' "$(sql "SELECT concat_ws(' ', (SELECT counts->>'jobsAdded' FROM intake_runs WHERE id = $(last_run acme)), (SELECT count(*) FROM external_references WHERE source = 'POSTINGS_E2E_ACME' AND external_id = '102@postville|NV'))")"

# --- A job's name follows its career, and not its level --------------------------------
# The board again, a day on: 101 states a level higher, and 102 is the same job under other words.
boards four
ingest load postings-e2e-acme >/dev/null
RN=$(last_run acme)
expect "two postings changed, and their two jobs" '2 2 0 0' "$(counted "$RN" changed jobsChanged jobsAdded jobsClosed | cut -d' ' -f2-)"
expect "a level that changes does not rename the job: it is a fact of the job, and the posted title follows the posting" 'Welder|III|3|Welder III' "$(job 101 "concat_ws('|', j.title, j.level_word, j.level_rank, j.posted_as)")"
expect "the same job under other words keeps its name, and the new words are the ones kept and searched" 'CNC Machinist|Senior CNC Machinist (Foundry) - N0412|1 0' "$(job 102 "j.title || '|' || j.posted_as")|$(req anon GET '/jobs?q=N0412' | j total) $(req anon GET '/jobs?q=N0309' | j total)"
expect "the lines say what changed"         'level_rank, level_word, title; title' "$(sql "SELECT string_agg(split_part(detail, 'the posting changed: ', 2), '; ' ORDER BY source_id) FROM load_log WHERE run_id = $RN AND action = 'changed'")"
# The run undone: the titles the postings had before it are back, as they were posted.
ingest undo "$RN" >/dev/null
expect "undoing the run puts back the level and the posted titles as they were" 'Welder|II|2|Welder II CNC Machinist|Sr. CNC Machinist - N0309 (Foundry)' "$(job 101 "concat_ws('|', j.title, j.level_word, j.level_rank, j.posted_as)") $(job 102 "j.title || '|' || j.posted_as")"
ingest load postings-e2e-acme >/dev/null
expect "and the board read again brings them in line once more" '2 Welder III|Senior CNC Machinist (Foundry) - N0412' "$(sql "SELECT counts->>'jobsChanged' FROM intake_runs WHERE id = $(last_run acme)") $(job 101 j.posted_as)|$(job 102 j.posted_as)"
ingest load postings-e2e-acme >/dev/null
expect "the board again changes nothing: no job is written for its name" '0 0 0 0 0' "$(counted "$(last_run acme)" changed jobsChanged jobsAdded jobsClosed | cut -d' ' -f2-) $(sql "SELECT count(*) FROM intake_changes WHERE run_id = $(last_run acme)")"
# Whatever writes the row, the name holds and the posted title is never lost: only a write that names posted_as changes
# it. A title written over the job is set aside (a tidy-up of names must not cost what was collected), a write that would
# empty the posted title leaves it, a level written over the job renames nothing.
sql "UPDATE jobs SET title = 'Something Else - R77' WHERE id = '$J101'" >/dev/null
expect "a title written over a job from a careers site neither renames it nor touches the title it was posted under" 'Welder|Welder III' "$(job 101 "j.title || '|' || j.posted_as")"
POSTED="SELECT md5(string_agg(j.id || '=' || j.posted_as, '~' ORDER BY j.id)) FROM jobs j WHERE j.source = 'postings-e2e-acme'"
POSTED_BEFORE=$(sql "$POSTED")
sql "UPDATE jobs SET title = upper(title) WHERE source = 'postings-e2e-acme'" >/dev/null
expect "nor does a statement that rewrites every title: each job keeps its name and the title it was posted under" "0 $POSTED_BEFORE" "$(sql "SELECT count(*) FROM jobs j JOIN occupations o ON o.id = j.occupation_id WHERE j.source = 'postings-e2e-acme' AND j.title <> o.title") $(sql "$POSTED")"
sql "UPDATE jobs SET shift = shift, title = title WHERE id = '$J101'" >/dev/null
expect "a write that gives nothing new changes nothing" 'Welder|Welder III' "$(job 101 "j.title || '|' || j.posted_as")"
sql "UPDATE jobs SET posted_as = NULL, level_word = 'Principal', level_rank = 4 WHERE id = '$J101'" >/dev/null
expect "the posted title cannot be emptied, and a level written over the job does not rename it" 'Welder|Welder III|Principal' "$(job 101 "concat_ws('|', j.title, j.posted_as, j.level_word)")"
sql "UPDATE jobs SET posted_as = '   ' WHERE id = '$J101'" >/dev/null
expect "nor blanked"                        'Welder|Welder III' "$(job 101 "j.title || '|' || j.posted_as")"
expect "a write that names the posted title sets it, as a run does" 'Welder|Welder III - R77' "$(sql "UPDATE jobs SET posted_as = 'Welder III - R77' WHERE id = '$J101'" >/dev/null; job 101 "j.title || '|' || j.posted_as")"
# A snapshot an earlier run journalled may name a career the catalogue has removed since (0084): written back by an
# undo, it leaves the job the career it has and writes the rest, so the run can still be undone.
sql "SELECT posting_job_write('$J101', posting_job_snapshot('$J101') || jsonb_build_object('occupation_id', gen_random_uuid(), 'shift', 'night'))" >/dev/null 2>&1
expect "a snapshot that names a career no longer stored is written without it: the job keeps its career" "Welder|$WELDER|night" "$(job 101 "concat_ws('|', j.title, j.occupation_id, j.shift)")"
ingest load postings-e2e-acme >/dev/null
expect "the next run puts back what the posting says, once" '1 Welder|Welder III|III' "$(sql "SELECT counts->>'jobsChanged' FROM intake_runs WHERE id = $(last_run acme)") $(job 101 "concat_ws('|', j.title, j.posted_as, j.level_word)")"
# A career that is renamed renames its jobs: every job from a careers site, whatever its level, and no other job.
sql "INSERT INTO jobs (company_id, factory_id, occupation_id, title, expires_at) VALUES ('$ACME', '$PLANT', '$WELDER', 'E2E Postings weld shop, nights', now() + interval '30 days')" >/dev/null
sql "UPDATE occupations SET title = 'E2E Postings Fusion Welder' WHERE id = '$WELDER'" >/dev/null
expect "a renamed career renames its jobs, and their posted titles stay" 'E2E Postings Fusion Welder|Welder III' "$(job 101 "j.title || '|' || j.posted_as")"
expect "every one of them, whatever its level" '0 2' "$(sql "SELECT concat_ws(' ', count(*) FILTER (WHERE j.title IS DISTINCT FROM 'E2E Postings Fusion Welder'), count(DISTINCT coalesce(j.level_word, ''))) FROM jobs j WHERE j.occupation_id = '$WELDER' AND j.source LIKE 'postings-e2e-%'")"
expect "a job posted by hand keeps the title its company typed, and has no posted title" 'E2E Postings weld shop, nights|' "$(sql "SELECT title || '|' || coalesce(posted_as, '') FROM jobs WHERE company_id = '$ACME' AND source IS NULL")"
sql "UPDATE occupations SET title = 'Welder' WHERE id = '$WELDER'" >/dev/null
expect "and back again"                     'Welder|Welder III' "$(job 101 "j.title || '|' || j.posted_as")"
ingest load postings-e2e-acme >/dev/null
expect "a run after the career has its name back changes nothing" '0 0 0' "$(counted "$(last_run acme)" jobsChanged jobsAdded jobsClosed | cut -d' ' -f2-)"

# --- Work that is never ours, whatever career's title follows the word ------------------
# The board again: 103, a maintenance technician's posting until now, is titled "Janitorial Maintenance Technician".
# The reader turns such a title away before anything else (data/careers/aliases.json, `notOurs`), so the posting is
# no longer kept, and it leaves as a posting the board took down does: nothing is deleted for it.
expect "the posting stands and its job is open"  'open|Maintenance Technician|1' "$(job 103 "j.status || '|' || j.title")|$(sql "SELECT count(*) FROM intake_records WHERE source = 'postings-e2e-acme' AND source_id = '103' AND gone_run_id IS NULL")"
KEPT=$(sql "SELECT counts->>'kept' FROM intake_runs WHERE id = $(last_run acme)")
boards five
ingest load postings-e2e-acme >/dev/null
RJ=$(last_run acme)
expect "a title that holds such a word is not kept: one fewer, gone at this complete listing, nothing closed yet" "$((KEPT - 1)) 1 0" "$(counted "$RJ" kept gone jobsClosed | cut -d' ' -f2-)"
expect "by the listing's rule, not the catalogue's (its career is still one): it no longer stands in staging" '0|' "$(sql "SELECT count(*) FROM intake_records WHERE source = 'postings-e2e-acme' AND source_id = '103' AND gone_run_id IS NULL")|$(sql "SELECT coalesce(counts->>'dropped', '') FROM intake_runs WHERE id = $RJ")"
expect "its job is open for one listing more, as any posting's that is missed for the first time" 'open' "$(job 103 j.status)"
ingest load postings-e2e-acme >/dev/null
expect "at the second complete listing the job is closed: never deleted, and what was collected is kept" "closed|No longer on the company's careers site|Maintenance Technician|Maintenance Technician" "$(job 103 "concat_ws('|', j.status, j.closed_reason, j.title, j.posted_as)")"
expect "no other job of the board was touched" '0 0 1' "$(counted "$(last_run acme)" jobsAdded jobsChanged jobsClosed | cut -d' ' -f2-)"
expect "and a visitor no longer finds it among the open jobs" '0' "$(req anon GET "/jobs?companyId=$ACME&q=janitorial" | j total)"

# --- A posting read as another career moves its job ---------------------------------------
# The board again: 101, a welder's posting until now, is titled "TIG Welder III". The title names the branch, so the
# same posting is another career's whatever its text (boards.mjs says why it is no longer a production welder): the job moves to
# that career and is named for it, and everything collected of it stays (its number, its level, its skills, its pay).
MIG=$(sql "SELECT id FROM occupations WHERE title = 'TIG Welder'")
WAS=$(job 101 "concat_ws('|', j.id, j.serial, j.level_word, j.pay_min, j.pay_max, (SELECT string_agg(s.name, ', ' ORDER BY s.name) FROM job_skills js JOIN skills s ON s.id = js.skill_id WHERE js.job_id = j.id))")
boards six
ingest load postings-e2e-acme >/dev/null
RW=$(last_run acme)
expect "one posting changed, and its one job: none added, none closed" '1 1 0 0' "$(counted "$RW" changed jobsChanged jobsAdded jobsClosed | cut -d' ' -f2-)"
expect "the job is the TIG welder's now, named for that career, the posted title kept" "TIG Welder|$MIG|TIG Welder III" "$(job 101 "concat_ws('|', j.title, j.occupation_id, j.posted_as)")"
expect "the same job: its number, its level, its pay and its skills are as they were" "$WAS" "$(job 101 "concat_ws('|', j.id, j.serial, j.level_word, j.pay_min, j.pay_max, (SELECT string_agg(s.name, ', ' ORDER BY s.name) FROM job_skills js JOIN skills s ON s.id = js.skill_id WHERE js.job_id = j.id))")"
expect "the line says what changed"          'occupation_id, title' "$(sql "SELECT split_part(detail, 'the posting changed: ', 2) FROM load_log WHERE run_id = $RW AND action = 'changed'")"
OUT=$(req anon GET /jobs/$J101)
expect "its page is the TIG welder's: that career's path, and what the posting names on it or after it" "TIG Welder|career $(sql "SELECT count(*) FROM occupation_skills WHERE occupation_id = '$MIG'")|Flux-Cored Welding, MIG Welding" "$(printf '%s' "$OUT" | j "job.occupationTitle + '|' + o.path.of + ' ' + o.path.skills.length + '|' + o.path.skills.concat(o.path.alsoNamed).filter((x) => x.named).map((x) => x.name).sort().join(', ')")"
expect "its address has the career's new words and the same number" "true" "$(printf '%s' "$OUT" | j "job.href.endsWith('/tig-welder/' + o.job.serial)")"
expect "found as a TIG welder's job and no longer as a welder's" '1 0' "$(req anon GET "/jobs?companyId=$ACME&occupationId=$MIG" | j "jobs.filter((x) => x.id === '$J101').length") $(req anon GET "/jobs?companyId=$ACME&occupationId=$WELDER&limit=100" | j "jobs.filter((x) => x.id === '$J101').length")"
ingest load postings-e2e-acme >/dev/null
expect "the board again changes nothing"     '0 0 0 0' "$(counted "$(last_run acme)" changed jobsChanged jobsAdded jobsClosed | cut -d' ' -f2-)"
# Taken back, run by run (the newest first): the job is the welder's again, as it was posted before.
ingest undo "$(last_run acme)" >/dev/null
ingest undo "$RW" >/dev/null
expect "undone, it is a welder's job again, under the title it had" "Welder|$WELDER|Welder III" "$(job 101 "concat_ws('|', j.title, j.occupation_id, j.posted_as)")"
# --- Where new jobs are ported from: the registry's "states" (migration 0091) ----------------------------------------
# A block of its own: its companies, its boards and its two registries (one that names no states, as the rule was
# before; one that ports new jobs from Texas, with a line that says its own). Lone Star has a factory in Texas and one
# in Nevada; Far West and Silver are in Nevada alone; the fourth line's company (Works) has no factory in Texas either.
scoped() { DATABASE_URL="$DB" node "$ROOT/scripts/ingest/run.mjs" "$@" --registry "$D/scope.json" --feeds "$FEEDS" 2>&1; }
unscoped() { DATABASE_URL="$DB" node "$ROOT/scripts/ingest/run.mjs" "$@" --registry "$D/everywhere.json" --feeds "$FEEDS" 2>&1; }
# How many requests the stand-in has answered for one Ashby board.
asked_board() { curl -s "$FEEDS/_requests" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).filter((r)=>r.path.endsWith('/$1')).length))"; }
# An Ashby board of welders: each posting "id|place; place|pay" (pay as "28-34", or nothing).
scope_board() { # name, postings...
  local name=$1; shift
  node -e '
const [file, ...rows] = process.argv.slice(1);
const jobs = rows.map((row) => {
  const [id, places, pay] = row.split("|");
  const [first, ...rest] = places.split(";").map((place) => place.trim());
  const [low, high] = (pay || "").split("-");
  return { id, title: "Welder", department: "Manufacturing", team: null, employmentType: "FullTime", location: first, secondaryLocations: rest.map((location) => ({ location })),
    publishedAt: "2026-11-20T12:00:00.000+00:00", isListed: true, jobUrl: "https://jobs.ashbyhq.com/scope/" + id,
    descriptionHtml: "<p>You will weld steel frames.</p><h3>Basic Qualifications</h3><ul><li>Experience in MIG welding of carbon steel</li></ul>" +
      (pay ? "<p>Pay range: $" + low + ".00 - $" + high + ".00 per hour.</p>" : "") };
});
require("fs").writeFileSync(file, JSON.stringify({ jobs }));' "$D/feeds/ashby/$name.json" "$@"
}
scope_jobs() { sql "SELECT coalesce(string_agg(j.source_id || ':' || f.state || ':' || j.status, ' ' ORDER BY j.source_id, f.state), '') FROM jobs j JOIN factories f ON f.id = j.factory_id WHERE j.source = 'postings-e2e-$1'"; }
SCOPE_LINES='
    { "slug": "e2e-lone", "employer": "E2E Postings Lone Star", "company": "E2E Postings Lone Star", "system": "ashby", "board": "e2e-lone" },
    { "slug": "e2e-far", "employer": "E2E Postings Far West", "company": "E2E Postings Far West", "system": "ashby", "board": "e2e-far" },
    { "slug": "e2e-none", "employer": "E2E Postings None", "company": "E2E Postings Works", "system": "ashby", "board": "e2e-none" },'
printf '{ "employers": [%s\n    { "slug": "e2e-silver", "employer": "E2E Postings Silver", "company": "E2E Postings Silver", "system": "ashby", "board": "e2e-silver" }\n  ], "leftOut": [] }\n' "$SCOPE_LINES" > "$D/everywhere.json"
printf '{ "states": ["TX"], "employers": [%s\n    { "slug": "e2e-silver", "employer": "E2E Postings Silver", "company": "E2E Postings Silver", "system": "ashby", "board": "e2e-silver", "states": ["NV"] }\n  ], "leftOut": [] }\n' "$SCOPE_LINES" > "$D/scope.json"
OUT=$(node "$ROOT/scripts/ingest/postings/registry.mjs" --check "$D/scope.json" 2>&1)
case "$OUT" in *"New jobs are ported from TX; 1 line says its own (e2e-silver: NV)."*) echo "ok    the registry's check says where new jobs are ported from, and which lines say their own";; *) echo "FAIL  the states in the check: $OUT"; fail=1;; esac
printf '{ "states": ["Texas"], "employers": [], "leftOut": [] }' > "$D/bad-states.json"
OUT=$(node "$ROOT/scripts/ingest/run.mjs" postings --check --registry "$D/bad-states.json" 2>&1)
case "$OUT" in *'"Texas" is not one of the 50 states or DC by its two letters'*) echo "ok    a state that is not two letters fails the check";; *) echo "FAIL  bad states: $OUT"; fail=1;; esac
psql "$DB" -qtA -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
INSERT INTO companies (name) VALUES ('E2E Postings Lone Star'), ('E2E Postings Far West'), ('E2E Postings Silver');
INSERT INTO factories (company_id, name, latitude, longitude, city, state)
SELECT (SELECT id FROM companies WHERE name = c), n, lat, lng, city, st FROM (VALUES
  ('E2E Postings Lone Star', 'E2E POSTINGS LONE STAR MESA VERDE', '30.1000', '-103.9000', 'Mesa Verde Junction', 'TX'),
  ('E2E Postings Lone Star', 'E2E POSTINGS LONE STAR SCOPEVILLE', '40.4000', '-117.5000', 'Scopeville',          'NV'),
  ('E2E Postings Far West',  'E2E POSTINGS FAR WEST',             '40.4500', '-117.5500', 'Farwest Flat',        'NV'),
  ('E2E Postings Silver',    'E2E POSTINGS SILVER GULCH',         '40.3500', '-117.4500', 'Silver Gulch',        'NV')
) AS t(c, n, lat, lng, city, st);
SQL

# Before the rule: jobs are made wherever a factory is, and a place with none waits wherever it is.
scope_board e2e-lone '201|Scopeville, NV|28-34' '202|Mesa Verde Junction, TX|' '208|Nowhere Wells, NV|'
scope_board e2e-far '301|Farwest Flat, NV|'
unscoped postings --only e2e-lone,e2e-far >/dev/null
expect "before the rule: a job in Texas and a job elsewhere; and another company's, elsewhere" '201:NV:open 202:TX:open|301:NV:open' "$(scope_jobs lone)|$(scope_jobs far)"
expect "and a place with no factory waits, though it is outside Texas" 'nowhere wells|NV waiting' "$(sql "SELECT string_agg(place_key || ' ' || status, '; ' ORDER BY place_key) FROM posting_places WHERE source = 'postings-e2e-lone'")"
expect "a source whose registry names no states ports from everywhere" 't' "$(sql "SELECT states IS NULL FROM intake_sources WHERE slug = 'postings-e2e-lone'")"
J201=$(sql "SELECT id FROM jobs WHERE source = 'postings-e2e-lone' AND source_id = '201'")

# With the rule. The board now has: 201 changed (elsewhere, a job of ours), 202 as it was, 203 new and elsewhere, 204 new
# in Texas and elsewhere, 205 new at a place elsewhere with no factory, 206 new in Texas with no factory, 207 new at
# both of those, 208 as it was (elsewhere, no factory, no job).
scope_board e2e-lone '201|Scopeville, NV|30-36' '202|Mesa Verde Junction, TX|' '203|Scopeville, NV|' '204|Mesa Verde Junction, TX; Scopeville, NV|' \
  '205|Nowhere Wells, NV|' '206|Marfa Lights, TX|' '207|Marfa Lights, TX; Nowhere Wells, NV|' '208|Nowhere Wells, NV|'
scope_board e2e-silver '401|Silver Gulch, NV|' '402|Mesa Verde Junction, TX|'
OUT=$(scoped postings)
S1=$(last_run lone)
case "$OUT" in *"new jobs are ported from TX (3 boards): a job already ported from elsewhere is tended as before, and no new job is made there"*"new jobs are ported from NV (1 board)"*) echo "ok    the run says where new jobs are ported from";; *) echo "FAIL  the run's states: $OUT"; fail=1;; esac
expect "listed, set aside as outside Texas with no job of ours, kept; jobs added, changed, closed" 'applied read 8 3 5 1 1 0' "$(counted "$S1" outcome read outside kept jobsAdded jobsChanged jobsClosed)"
expect "new jobs in Texas only: the posting in Texas and elsewhere is one job, in Texas" '201:NV:open 202:TX:open 204:TX:open' "$(scope_jobs lone)"
expect "a posting wholly elsewhere with no job of ours is not staged" '201 202 204 206 207' "$(sql "SELECT string_agg(source_id, ' ' ORDER BY source_id) FROM intake_records WHERE source = 'postings-e2e-lone' AND gone_run_id IS NULL")"
expect "the job that existed elsewhere before the rule follows a change to its posting, and is the same job" "open|3000|3600|$J201" "$(sql "SELECT concat_ws('|', status, pay_min, pay_max, id) FROM jobs WHERE source = 'postings-e2e-lone' AND source_id = '201'")"
expect "it is still seen: its expiry moves with every complete listing" 't' "$(sql "SELECT last_seen_at > now() - interval '5 minutes' AND expires_at > (now() AT TIME ZONE 'UTC') + interval '13 days' FROM jobs WHERE id = '$J201'")"
expect "no place outside Texas waits: the one that did has left the list, and only the place in Texas is on it" 'marfa lights|TX waiting' "$(sql "SELECT string_agg(place_key || ' ' || status, '; ' ORDER BY place_key) FROM posting_places WHERE source = 'postings-e2e-lone'")"
expect "the places of kept postings that are elsewhere are counted, and make nothing" '2 2 1' "$(counted "$S1" placesOutside waiting waitingPlaces | cut -d' ' -f2-)"
case "$OUT" in *"3 at places outside TX with no job of ours; kept 5"*"new jobs are ported from TX: 2 places of kept postings are elsewhere and have no job of ours; they make no new job and do not wait"*) echo "ok    the run's report says both";; *) echo "FAIL  the report under the rule: $OUT"; fail=1;; esac
expect "where a source's new jobs are ported from stands on its row: the file's, or the line's own" 'postings-e2e-far TX; postings-e2e-lone TX; postings-e2e-none TX; postings-e2e-silver NV' "$(sql "SELECT string_agg(slug || ' ' || array_to_string(states, ','), '; ' ORDER BY slug) FROM intake_sources WHERE slug IN ('postings-e2e-lone', 'postings-e2e-far', 'postings-e2e-none', 'postings-e2e-silver')")"
# A line with its own states is ported from those: a new job in Nevada, and its posting in Texas is the one set aside.
expect "a line that says its own states: a new job there, and none in Texas" '401:NV:open|read 2 1 1' "$(scope_jobs silver)|$(counted "$(last_run silver)" outcome read outside jobsAdded | cut -d' ' -f2-)"
# A company with no factory in the states is read while a job from its board is still open, and that job is tended.
expect "no factory in Texas, a job still open: the board is read and the job tended" 'applied read 1 1|301:NV:open' "$(counted "$(last_run far)" outcome read kept)|$(scope_jobs far)"
# One with neither is not read: nothing is asked of its site (the board would not have answered), and its run says so.
expect "no factory in Texas and no open job: not read, and the run's row says so in plain words" 'failed|not read|0|new jobs are ported from TX: we list no factory of E2E Postings Works there and no job from this board is open, so the board is not read for now' "$(sql "SELECT concat_ws('|', state, counts->>'outcome', counts->>'requests', note) FROM intake_runs WHERE id = $(last_run none)")"
expect "nothing was asked of it"            0 "$(asked_board e2e-none)"
case "$OUT" in *"not read for now, no factory where new jobs are ported from and no open job (1): e2e-none"*) echo "ok    the run's summary names the boards that were not read";; *) echo "FAIL  not read in the summary: $OUT"; fail=1;; esac
expect "that line is not one a person has to read each day" 'f' "$(sql "SELECT look FROM load_log WHERE load = 'postings-e2e-none' AND action = 'not read' ORDER BY id DESC LIMIT 1")"

# The same boards again: nothing is new, nothing changes, nothing closes, and what is elsewhere is still set aside.
scoped postings --only e2e-lone >/dev/null
expect "the same board again under the rule: nothing new, changed or closed" 'applied 0 0 5 0 0 0 0 3' "$(counted "$(last_run lone)" new changed same gone jobsAdded jobsChanged jobsClosed outside)"
# The posting behind the job elsewhere leaves the board: gone from one complete listing it stays open, from two it closes.
scope_board e2e-lone '202|Mesa Verde Junction, TX|' '203|Scopeville, NV|' '204|Mesa Verde Junction, TX; Scopeville, NV|' '206|Marfa Lights, TX|'
scoped postings --only e2e-lone >/dev/null
expect "gone from one complete listing: the job elsewhere is still open" '201:NV:open 202:TX:open 204:TX:open' "$(scope_jobs lone)"
scoped postings --only e2e-lone >/dev/null
expect "gone from two complete listings running: closed, as before the rule" "closed|No longer on the company's careers site" "$(sql "SELECT status || '|' || closed_reason FROM jobs WHERE id = '$J201'")"
# It returns: the job that was ours is opened again. It is not made anew, and the other posting there still makes none.
scope_board e2e-lone '201|Scopeville, NV|30-36' '202|Mesa Verde Junction, TX|' '203|Scopeville, NV|' '204|Mesa Verde Junction, TX; Scopeville, NV|'
scoped postings --only e2e-lone >/dev/null
expect "the posting returns: the same job is open again, and no job elsewhere was ever made anew" "open|$J201|201:NV:open 202:TX:open 204:TX:open" "$(sql "SELECT status || '|' || id FROM jobs WHERE source = 'postings-e2e-lone' AND source_id = '201'")|$(scope_jobs lone)"
expect "the run reopened one job and added none" '0 1' "$(counted "$(last_run lone)" jobsAdded jobsReopened | cut -d' ' -f2-)"
# Admin Tools calls the same function when a place is pointed: a place elsewhere that an admin points makes no job either.
sql "INSERT INTO posting_places (source, place_key, city, state, status, factory_id, decided_at) SELECT 'postings-e2e-lone', 'scopeville|NV', 'Scopeville', 'NV', 'pointed', id, now() FROM factories WHERE name = 'E2E POSTINGS LONE STAR SCOPEVILLE'" >/dev/null
expect "pointing a place elsewhere makes no new job; the job already there is left as it is" '0 0 0|201:NV:open 202:TX:open 204:TX:open' "$(sql "SELECT concat_ws(' ', c->>'added', c->>'changed', c->>'closed') FROM posting_apply('postings-e2e-lone', $(last_run lone), 'scopeville|NV') c" 2>/dev/null)|$(scope_jobs lone)"
sql "DELETE FROM posting_places WHERE source = 'postings-e2e-lone' AND place_key = 'scopeville|NV'" >/dev/null

# The other company's last posting leaves its board: its job closes after two complete listings, and then the board,
# with no factory in Texas and no open job, is not read; a factory in Texas brings it back.
scope_board e2e-far
scoped postings --only e2e-far >/dev/null
scoped postings --only e2e-far >/dev/null
expect "its job closes as any job does"      '301:NV:closed' "$(scope_jobs far)"
ASKED=$(asked_board e2e-far)
OUT=$(scoped postings --only e2e-far)
expect "no factory in Texas and no open job left: the board is not read" 'failed|not read|0' "$(sql "SELECT concat_ws('|', state, counts->>'outcome', counts->>'requests') FROM intake_runs WHERE id = $(last_run far)")"
expect "nothing is asked of its site"       "$ASKED" "$(asked_board e2e-far)"
sql "INSERT INTO factories (company_id, name, latitude, longitude, city, state) SELECT id, 'E2E POSTINGS FAR WEST PECOS', '30.2000', '-103.8000', 'Pecos Bend', 'TX' FROM companies WHERE name = 'E2E Postings Far West'" >/dev/null
scope_board e2e-far '302|Pecos Bend, TX|' '303|Farwest Flat, NV|'
scoped postings --only e2e-far >/dev/null
expect "a factory in Texas: the board is read again, and its new job is the one in Texas" 'applied read 2 1 1|301:NV:closed 302:TX:open' "$(counted "$(last_run far)" outcome read outside jobsAdded)|$(scope_jobs far)"
# Undoing a run under the rule takes back what it did, the waiting list included.
scoped undo "$(last_run lone)" >/dev/null; scoped undo "$(sql "SELECT max(id) FROM intake_runs WHERE source = 'postings-e2e-lone' AND state = 'applied'")" >/dev/null
scoped undo "$(sql "SELECT max(id) FROM intake_runs WHERE source = 'postings-e2e-lone' AND state = 'applied'")" >/dev/null
scoped undo "$(sql "SELECT max(id) FROM intake_runs WHERE source = 'postings-e2e-lone' AND state = 'applied'")" >/dev/null
scoped undo "$S1" >/dev/null
expect "undoing the runs made under the rule puts the jobs and the waiting list back as they were before it" '201:NV:open 202:TX:open|nowhere wells|NV waiting|2800' "$(scope_jobs lone)|$(sql "SELECT string_agg(place_key || ' ' || status, '; ' ORDER BY place_key) FROM posting_places WHERE source = 'postings-e2e-lone'")|$(sql "SELECT pay_min FROM jobs WHERE id = '$J201'")"

cleanup
expect "nothing of this run is left behind" '0 0 0 0 0 0 0' "$(sql "SELECT concat_ws(' ', (SELECT count(*) FROM users WHERE email LIKE '%@postings.test'), (SELECT count(*) FROM companies WHERE name LIKE 'E2E Postings %'), (SELECT count(*) FROM factories WHERE name LIKE 'E2E POSTINGS %'), (SELECT count(*) FROM intake_sources WHERE slug LIKE 'postings-e2e-%'), (SELECT count(*) FROM external_references WHERE source LIKE 'POSTINGS_E2E_%'), (SELECT count(*) FROM jobs WHERE source LIKE 'postings-e2e-%'), (SELECT count(*) FROM audit_log WHERE record_name ILIKE 'E2E Postings %'))")"
finish
