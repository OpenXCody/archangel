# Bringing in data in bulk

How a mass source becomes companies and plants in the database, with where
each fact came from, and how employers' public postings become jobs. There
are two paths for plants today, and the second is where everything is headed:

- **Research files** (a few hundred curated employers and plants): the
  contract and the employer loader, below. They ship as generated migrations
  inside the site's deploy.
- **Large sources** (tens of thousands of records and up): the intake
  pipeline, next. It runs outside the deploy, keeps what each source said,
  and can be rehearsed and undone.
- **Employers' job postings** come in through the same runner, as sources of
  jobs: "Employers' job postings", below.

## Large sources: the intake pipeline

```
a source's download ──► scripts/ingest/sources/<slug>.mjs   (an adapter: reads, decides nothing)
                                   │
        scripts/ingest/run.mjs  stage ──► intake_records   what the source said, one row per record
                                resolve ─► intake_links     which of our plants each record is
                                   │       intake_review    the ones a person must decide (Admin Tools, Review)
                                apply ───► factories        facts, by one rule (intake_fact_wins)
                                           external_references   the source's id against our record
                                           fact_sources          where each fact came from
                                           intake_changes        before and after: how a run is undone
                                           load_log              one line per decision
```

Migration `0043_intake.sql` holds the tables and the functions that write a
record onto a plant. The runner orchestrates; the database decides, so the
runner and Admin Tools cannot disagree.

### The tables

| Table | What it holds |
|-------|---------------|
| `intake_sources` | A source, written from its adapter each time it is staged: slug, name, publisher, where it comes from, its terms in a line, how it is fetched, and its settings (below). |
| `intake_runs` | One load: start, end, state (`staging`, `staged`, `resolved`, `applying`, `applied`, `undone`), the file it read with its SHA-256 and size, its counts and the seconds each stage took. |
| `intake_records` | Raw staging, keyed by (source, the source's own id): `payload` (the source's own columns, as it said them), `facts` (the adapter's reading, in the words below), a hash, and the run that first saw it, last saw it change, and found it gone. Written only by `stage`. |
| `intake_links` | One short row beside each staged record: our record, how it was found (`id`, `matched`, `added`; `review`, `held` and `new` have none yet), the run that decided, the plants an admin said it is not, and the version of the record last applied. The view `intake_staged` reads the two as one. |
| `external_references` | **The crosswalk.** A source's id names at most one of our records of a kind: `external_refs_identity_key` is unique on (source, entity_type, external_id), which is also the index a lookup by (source, id) uses. A record can carry many sources' ids. Rows with source `CURATED` are citations, not ids, and stand outside the rule. A second row found carrying an id when the rule was made is marked `duplicate`: two of our rows for one outside thing. |
| `record_merges` | Merge history: which record was merged into which, when, by an admin, a research file, a cleanup migration or a run (`via`: `admin`, `loader`, `cleanup`, `run`). `record_now(kind, id)` follows it, so an id that pointed at a merged record still resolves; `GET /api/factories/<old id>` answers with a redirect to the plant kept. |
| `fact_sources` | For each plant and fact (`industry`, `address`, `city`, `zip`, `coordinates`, `headcount`, `products`, `opened`, `status`): who says so (a source's slug, `admin`, `curated`, or `merged` for a fact taken from a row merged into this one that had no origin on record), their rank, the day the value is for, the run and the source record that set it. A fact with no row was there before intake. `workforce_source` and `workforce_year` stay what a plant's page shows. |
| `plants_apart` | Pairs of plants an admin said are two plants: never offered as one again, by the cleanup or by Admin Tools. |
| `intake_changes` | What a run changed, one row per change with the values before and after. It is how `undo` works and the history behind `fact_sources`. |
| `intake_review` | A record that may be one of our plants, waiting for a person: the reason, and up to three candidates with the rule that found each and the distance. |
| `load_log` | Still the one home for decisions. A run's lines carry `run_id`, `source_id`, `entity_id` and `evidence`; the employer loader's lines have none of those. |

### The life of a run

1. **fetch** downloads the source's file to a folder outside the repository
   (one request; a refusal is reported, never worked around) and notes beside
   it when it was fetched and the day the source published it.
2. **stage** reads the file once, in a stream. A source read by id
   (`scope: 'known'`) keeps only the records whose id we already hold and
   counts the rest under labels its adapter gives ("manufacturing, active").
   What is kept is compared with staging by hash (`diffRun`): new, changed,
   the same, back, gone. Only new and changed records are sent, by `COPY`, in
   batches of 5,000, each its own transaction; unchanged records are not
   touched. Staging the same file again takes up an unfinished run. No table
   the site reads is written.
3. **resolve** decides which plant each record is. It writes the links, the
   queue and `load_log`: still nothing the site reads.
4. **apply** writes: plants to add (a source that adds), then each record's
   id and facts through `intake_apply_record`, 1,000 records to a
   transaction, so plants are never locked for long. It applies only records
   not yet applied in their present version, which is also what makes an
   apply that stopped safe to start again. A run never deletes a plant or a
   company.
5. **undo** takes a run back, newest run first: each fact is restored where
   the plant still has the value the run gave it (one changed since is kept
   and listed), ids the run wrote are taken back, plants and companies it
   added are removed when nothing has been hung on them, what it queued is
   withdrawn. The run stays in the list, `undone`.

`rehearse` does 2 to 4 inside one transaction, prints the report and rolls
back: the database is exactly as it was. Because that is one transaction,
plants it would change stay locked against other writers for its length
(about a minute for the EPA file); readers are not held up.

### Matching

In order, for each staged record:

1. **By id.** The crosswalk has the source's id for one of our plants: that
   plant, or the one it was merged into.
2. **By rule**, for the rest: the employer loader's own rules through its own
   functions (`pg_temp.el_bare`, `el_words`, `el_share`, `el_refers`,
   `el_metres`, loaded from `scripts/employers-loader.sql`). A company is
   found by exact name or other name, in any letter case. A plant is a
   candidate when it is the company's (or its parent's, or a part of it) with
   the same name within 5 km, a shared telling word within 3 km, or anything
   within 1.5 km; or anyone's within 250 m whose name names the company or
   the site. A record that names no company is known by its own name and
   place: the same name within 5 km, a shared word within 250 m.
   - **Taken**: the best candidate, when the loader would not have marked it
     for a look, no other candidate fits as well, and no other record of the
     run fits the same plant. The id is written when the run is applied.
   - **Queued**: anything the loader would have marked (filed under another
     company or the parent, already described under another name, names with
     nothing in common, far apart), two that fit equally, or two records for
     one plant. It waits in Admin Tools with the reason and the evidence.
   - **No candidate**: held, or added as a new plant, as the source's
     `unmatched` says. Never added: a record with no name, company, state or
     coordinates, Puerto Rico, construction materials (`NOT_COVERED`).
3. A plant that already carries another id of the same source is never a
   candidate, and neither is one an admin said the record is not.

Not carried over from the loader, because they need the whole research file:
`sameAs` and `isNew` from the corrections, "the company's only plant in the
city", moving a plant from one company to another, and merging company rows.
A queue item is where those cases go instead.

### Which value wins

`intake_fact_wins`, one function, in this order:

1. A value an admin typed is never replaced, even when the admin emptied it.
2. An empty fact is filled.
3. A source whose `fill` is `empty` stops there.
4. Otherwise the higher rank wins; at the same rank, the value for the later
   day.

Ranks run 1 to 99: a source has one (`rank`) and may differ by fact
(`ranks: { headcount: 70 }`). An admin's value is 100. A fact with no
`fact_sources` row counts as 80 on a curated plant and 10 on any other.
Admin edits write `fact_sources` (`server/lib/provenance.ts`), and the
migration reads the audit log for the edits made before it existed.

### An adapter

`scripts/ingest/sources/<slug>.mjs` exports:

```js
export const source = { slug, name, publisher, url, terms, howFetched, kind: 'factory',
  refSource,            // the name its ids are kept under in external_references.source
  scope: 'known'|'all', // stage only records whose id we hold, or every record
  unmatched: 'hold'|'add', fill: 'empty'|'ranked', rank, ranks,
  whole };              // false when the file is not the whole registry: an id of ours it lacks is not gone
export const version = 1;        // raise it when the reading changes: every record is read again
export async function* rows(file) {}   // the file's rows, streamed
export function idOf(row) {}           // the source's own id, or null
export function classify(row) {}       // labels a row we do not stage is counted under
export async function read(row, { asOf }) { return { id, payload, facts }; }
export async function fetchFile({ dir, log }) {}   // optional
export async function asOfFile(file) {}            // the day the file is for
```

`facts` may carry: `name`, `company`, `address`, `city`, `state`, `zip`,
`latitude`, `longitude` (as text), `naics`, `industry` (one of the 21 names),
`industryNote` (why the record offers no industry: logged, nothing written),
`people`, `peopleYear`, `peopleSource`, `peopleNote`, `products`, `opened`,
`status`, `url` (the record at the source) and `asOf`. Anything else is kept
with the record and ignored. An adapter decides nothing about the database.

### The EPA ECHO Exporter (`epa-echo`)

The first source. One zip from `echo.epa.gov/files/echodownloads/`, about
450 MB (2.2 GB as one CSV, 3.2 million facilities), refreshed weekly. EPA data
is in the public domain; no key or login; `robots.txt` allows the folder and
asks for 10 seconds between requests, and a fetch is one request. Most of our
plants came from this registry and carry its id (`EPA_ECHO`), so it is read
by id (`scope: 'known'`), fills only what a plant lacks (`fill: 'empty'`) and
adds nothing (`unmatched: 'hold'`).

The industry code written is chosen from the codes the registry lists (in
number order, not importance): only manufacturing codes the product covers
count; the industry most of them name wins, a tie going to the lower number;
within it the first six-digit code. A plant whose record has no usable code
gets none, and a line says why: no code, only codes outside manufacturing, or
construction materials.

### The EPA's TRI and GHGRP (`epa-tri`)

The second source: the sites that report to the EPA's Toxics Release
Inventory (TRI basic data, one CSV per year and state, one line per site and
chemical) and to its Greenhouse Gas Reporting Program (the GHGRP facility
file, one line per site and year), read together. Both carry the site's
Facility Registry Service id, the id our plants carry as `EPA_ECHO`, so the
source keeps its ids under that name too: it is read by id (`scope: 'known'`),
fills only what a plant lacks (`fill: 'empty'`, rank 40, as ECHO) and adds
nothing (`unmatched: 'hold'`). A site it reports that we do not list is a
person's decision, made in a research file
(`data/employers/texas-epa-sites.json`, migration 0114).

Its input is a folder: `fetch epa-tri` writes TRI for the two latest years
the EPA has published and the GHGRP file, for each state in `STATES` (Texas
for now), ten seconds apart, and a `fetched.json` beside them; the runner
reads every CSV in the folder (a TRI file is known by its `TRIFD` column, a
GHGRP file by `facility_id` and `frs_id`) and hashes the folder as one input
(`fileHash`: its files in name order, each after its name).

- **A site** is its latest report, TRI's ahead of GHGRP's. Its own primary
  NAICS code decides whether it is read at all: a site outside manufacturing,
  in construction materials (`NOT_COVERED`) or with no code is dropped, and so
  is a GHGRP-only site whose last report is more than a year older than the
  file's latest (it stopped reporting).
- **Facts**: the code (and its industry), the street, city and ZIP, and the
  point the site reports, each written only where the plant has none. The
  parent company and the years reported are kept with the record, not written.
- **Not the whole registry** (`whole: false`): the files hold only the sites
  that report, so an id of ours they lack is not "gone" (no `load_log` line),
  and the report says how many of our ids the files carry.

Rehearsed on a branch of production on 2026-12-03 (Texas, TRI 2023 and 2024,
GHGRP to 2023, after migration 0114): 1,435 sites read; 960 are plants of ours
by id, staged and applied; 151 plants filled (an industry code on 149 that had
none, an address on 2, a ZIP on 1); nothing queued, held or added; 475 sites
not ours by id counted (417 reported to TRI, 82 to GHGRP).

```bash
node scripts/ingest/run.mjs fetch epa-tri --to /tmp/epa-tri          # behind a proxy: NODE_USE_ENV_PROXY=1
node scripts/ingest/run.mjs rehearse epa-tri /tmp/epa-tri
```

`tests/unit/epa-tri.unit.ts` holds the reading.

### Running it

```bash
node scripts/ingest/run.mjs list
node scripts/ingest/run.mjs fetch epa-echo --to /tmp/epa            # behind a proxy: NODE_USE_ENV_PROXY=1
node scripts/ingest/run.mjs rehearse epa-echo /tmp/epa/echo_exporter.zip
node scripts/ingest/run.mjs load epa-echo /tmp/epa/echo_exporter.zip   # stage, resolve, apply
node scripts/ingest/run.mjs report 12 --all
node scripts/ingest/run.mjs undo 12
```

It reads `DATABASE_URL`, says what it is about to do, and refuses a database
that is not on this machine unless `--yes-this-database <host>` names its
host. `stage`, `resolve <run>` and `apply <run>` run the steps one at a time;
`resolve --again` reconsiders records an earlier run held; `apply --all`
writes every record again after a rule or a rank changed; `forget <source>`
removes a source that has no applied run. Reading needs `unzip` on the PATH.

**On production**, nobody's laptop is involved: the workflow
`.github/workflows/ingest.yml` is started by hand (GitHub, Actions, Ingest,
Run workflow) with a source and a mode (`rehearse`, `apply`, or `undo` with a
run's number), runs the runner against the database named by the repository
secret `INGEST_DATABASE_URL`, and keeps the report as the run's artifact. It
does nothing on a push. Rehearse first and read the report.

`tests/unit/intake.unit.ts` checks the parts that need no database;
`tests/api/intake.sh` runs a made-up source through all of it on a local
database, compares every table before and after, and decides its queue
through the API.

## Employers' job postings

Jobs come in from employers' own public postings through the same runner, as
sources of kind `job`, one per employer, every day.

```
data/employers/boards.json          one line per employer: company, system, board
        │
scripts/ingest/postings/systems/<system>.mjs   an adapter per hiring system: a board becomes postings
        │      scripts/ingest/postings/fetch.mjs   the one way anything is asked of an employer's site
scripts/ingest/postings/read/                  the reading of a posting (career, level, places, skills, tools, requirements, pay)
        │
scripts/ingest/postings/jobs.mjs    stage ──► intake_records   a kept posting: its id, a hash, what was read from it
                                    resolve ► posting_places    the places that wait for a plant (posting_decide)
                                    apply ──► jobs, job_skills, job_tools, external_references   (posting_apply)
                                              intake_changes, load_log
```

Migration `0054_job_postings.sql` holds the tables and the functions, as 0043
does for plants: the runner orchestrates, the database decides, and Admin
Tools calls the same functions.

### What is kept

- **Only what is ours.** A posting is kept when the reader
  (`postings/read/`, below) says it is one of our careers and it names a US
  city and state. Everything else is counted and let go: it is never a row,
  staged or otherwise. Where the text comes with the listing every posting is
  read once, whole. Where a text costs a request the reader is first asked
  about the title alone (`beforeText` in `jobs.mjs`): a title it keeps, or one
  it reaches for the text of (another name for a career, two careers the same
  words spell), is worth the request; a title it refuses outright is never
  asked about, and neither is one whose line in the listing names a place and
  none in the United States. The reader is given every location line the feed
  has, as one line, and the country as the feed writes it where it gives one.
- **Facts and a link.** For a kept posting staging holds its outside id, a
  hash, and what was read: the title, the location line, the department, the
  address to apply at, when it was posted, and the reading (the career and how
  it was matched, the level, the places, the skills and makes with the
  catalogue's term each was matched on, the requirements, the pay). The
  description's text is in the runner's memory while it is read and nowhere
  else: `payload.text` is a hash of it.
- **What the catalogue lacks.** The reader also gives the tool, machine and
  method words a posting asks for that no skill or make matched. A run counts
  them and keeps the thirty commonest, each with how many postings named it,
  in its own row (`intake_runs.counts.unknown`) and its report, by employer.
  They are staged nowhere and are on no job: it is how the catalogue learns,
  not the employer's wording in bulk.
- **Where no place was read.** The same for places: the location lines of the
  postings that could be ours and name no place we read as a US city and
  state, and the lines of a posting kept at its other places that read as
  none, the thirty commonest with how many postings name each
  (`intake_runs.counts.unplaced` and the report's "places named and not
  read"). A line there that is one of the board's sites named by its town
  alone (a Workday tenant's "Evendale") is what a person writes out next on
  the board's line in the registry (`sites`); the rest are abroad, remote or
  a form the reader does not know.
- **Titles turned away.** The titles a board listed that are not one of our
  careers are counted by what the job is (`postings/titles.mjs`, `titleKey`):
  lower case, with the level words, numerals, shift and employment words set
  aside as the reader sets them aside, and requisition numbers and the parts
  that only say where (the posting's own location line, a state, "Remote")
  stripped; a programme or a team in brackets or after a dash is not the job,
  and a bare job word takes its kind from beside it ("Sr. Propulsion
  Technician II - Hawthorne, CA (R1234)" is "propulsion technician";
  "Technician, Composites" is "composite technician"). Each board's part of the
  run's report says how many postings were turned away under how many distinct
  titles, and names the 25 commonest with how many postings each. **The report
  holds titles only**: a title is a heading the employer published; no
  posting's text, id or address is in it. The tally is kept in the runner's
  memory and written into the report the run prints (and `--report` saves, the
  workflow's artifact), and nowhere else: not in staging, not in the run's row,
  so `report <run>` read again later has no such lines. It is how the
  catalogue's gaps are seen: a title a career has no name for, or work the
  catalogue has no career for. `fetch postings-<slug>` (no database) prints
  the same count for the titles that could not be one of our careers on the
  title alone.
- **Read and not kept.** A posting whose text was asked for and which was
  then not kept (not ours once read, or at no US place) is noted in
  `posting_passes`: its id, a hash of its line in the listing and the day.
  Its text is not asked for again while that line stands, until the reading
  changes or the adapter's days have passed.
- **A posting is a job**: a row of `jobs` with `source` (the intake source's
  slug) and `source_id` (the posting's id there), `apply_url` the employer's
  page, `created_by` null, no description. Its `title` is its career's title
  and nothing else ("Welder", "Mechanical Engineer"; no level, no site, no
  shift), held so by the database (migration `0088`: `job_title(career)`, a
  trigger on `jobs`, and one on `occupations` that renames a career's jobs
  with it); the title the employer posted it under is kept as it was
  collected in `posted_as`, which the Jobs search reads and no answer of the
  API gives under that name. What the API gives on every job row is
  `ownName`: the posted title as the company wrote it, or null where it
  says no more than the career (`server/lib/jobRows.ts`). `level_word` and
  `level_rank`,
  `requirements` (one `jsonb` in the reader's words: `yearsMin`, `yearsMax`,
  `education`, `certifications`, `clearance`, `citizenship`, only the keys
  that were said), `last_seen_at`; its skills in `job_skills`, its tools in
  `job_tools`, each beside its skill. A shift is stored as it is shown ("Swing shift"). It expires 14
  days after the last complete listing that included it (see "A listing read
  to its end"), so jobs leave the lists by themselves if runs stop. The API
  refuses to edit or delete one (409), and it is not among the jobs a member
  manages.

### The registry

`data/employers/boards.json`: `employers` (a `slug`, the `employer` as its
board calls itself, the `company` exactly as our data names it, `also` for
other companies we list under their own names whose plants the same board
hires for, the `system`, the `board`'s token or address, optionally a
`ceiling` of requests, `sites`, its own `states` and a `note`) and `leftOut`
(the `employer`, `why`: `refused`, `not verified` or `no adapter`, `what`
refused or is missing, and `when`). Adding an employer is a line. At its top
the file says `states`, where new jobs are ported from (below).

**The lines are in the order they are read, which is the order of priority**:
the employers with factories in Texas first, the largest first (by the people
recorded at their Texas factories, then by how many factories), those that
make machines, transportation equipment, aerospace and defense, semiconductors
and electronics, and electrical and industrial equipment ahead of the other
industries; then the employers with no factory in Texas, which are read for
the jobs already ported; food and drink last. The boards of a platform with a
budget (Workday's) are read after the others, by whose turn it is (below),
and the file's order settles a tie there. A new line goes where its employer
stands in that order.

A line added without its board ever having been asked for says so in its
`note` ("Added unverified on Nov 26, 2026": the twenty Workday boards and one
Ashby board moved in from `leftOut` that day, each left out before only
because the machine that keeps the registry does not ask Workday). A Workday
address of theirs is the board the employer's own indexed pages or site name,
written under `/wday/cxs` with the tenant taken to be the first word of the
host, as it is on every board read so far. The first run from GitHub is the
verification: a board that does not answer is `unreachable` in that run's row
and nothing else happens; a person then corrects the line or moves it back.

`sites` is for a board that names its sites by their town alone and says no
state anywhere: GE Aerospace's Workday tenant writes "Evendale", "Lynn",
"Loves Park" in its list and in a posting's own record (`location`,
`additionalLocations`), and nothing else it answers carries the state. A
person writes each such site out, `{ "Evendale": "Evendale, OH" }`, and the
runner reads a location line that is one of them (in any letter case) as the
place beside it, in the listing and in the posting's record alike, before the
reader sees it. A site not written out has no place: a state is never
guessed, and its name is in the run's report under "places named and not
read" until someone writes it out. A site is written out only where the board
uses that name, and as the town it is in: the check holds each place to
exactly one US city and state written "City, ST", whose city is the site's
name or in it ("Evendale" is "Evendale, OH", never the town a factory there is
filed under). A place in another town's name says why on the line,
`{ "<site>": { "place": "City, ST", "why": "..." } }`.
A whole line the reader reads as states, never a town, is written out the
same way where a person knows the town: Workday's "Wyoming, Michigan, United
States of America" reads as "Texas, Oklahoma, United States" does (no place),
and `{ "Wyoming, Michigan, United States of America": "Wyoming, MI" }` on the
board's line makes it Wyoming, MI.
Where the factory is filed under another town (its mailing town), the place
is pointed at it in `data/employers/places.json` (below), as GE Aerospace's
Evendale is at the factory at 1 Neumann Way we list under Cincinnati. A
posting whose places are only in its own record ("2 Locations") is read again
when the board's sites change; one listed at a site that is written out is
read the first time its site is. GE Aerospace's line writes out the board's
sites where we list a factory of the board's companies; the others wait for a
person. The board also has a site it calls Cincinnati, apart from Evendale,
which we cannot place yet: it is not written out as "Cincinnati, OH", because
while the Evendale factory is filed under Cincinnati its postings would be
taken for that factory's. It is decided in `places.json` once it is known.

```bash
node scripts/ingest/postings/registry.mjs --check     # or: node scripts/ingest/run.mjs postings --check
```

holds the file to its shape and fails on a system no adapter reads. An
employer's source is `postings-<slug>`; its ids are kept under
`POSTINGS_<SLUG>` in `external_references`.

### Where new jobs are ported from

`states` at the top of the registry (`["TX"]`) names the states new jobs are
ported from, for every line; a line that carries its own `states` is ported
from those instead (the owner's "unless otherwise stated"). Two-letter codes
of the 50 states and the District of Columbia; the check holds them. A
registry that names none ports from everywhere, as before.

**It looks forward only.** Nothing already ported is closed or removed for it.
For a place outside the states the rule is "keep what is there, add nothing":

- a job of ours that already exists there is tended exactly as before: brought
  in line with its posting, closed only when its posting is gone from two
  complete listings, reopened if it returns, expiring as before;
- no new job is made there, and no place there waits for a person (a place
  outside the states that waited leaves the list at its source's next run,
  journalled, so undoing the run puts it back);
- a posting with places inside and outside the states is kept with all of
  them, and becomes new jobs at the places inside only;
- a posting none of whose places is inside the states, and that we hold no job
  for, is not kept: it is counted (`outside` on the run) and let go, it is not
  among the lines no place was read in, and where the listing says its place
  its text is never asked for (each text is a request). A posting whose places
  are only in its own record (Workday's "2 Locations") is asked for once, and
  noted in `posting_passes` like any other read and not kept.

**Which boards are read.** A board is read while its company (the line's
company and `also`, with the companies recorded as parts of them) has a
factory in the states, or a job from that board is still open anywhere
(`boardStanding` in `jobs.mjs`; open by its status, so a job past its expiry
is still tended and comes back with the next complete listing that includes
it). A company with neither is not read for now: its line stays in the
registry, nothing is asked of its site, and each run leaves a row that says so
in plain words (outcome `not read`, a line in `load_log` that is not marked
for a look, and the run's summary names the boards). It is read again from
the first run after the company has a factory in the states.

**Where the rule lives.** The runner writes each line's states onto its
source's row at every run (`intake_sources.states`, null for everywhere;
`scopeSource`), and the database decides by them: migration
`0091_new_jobs_in_scope.sql` restates `posting_resolve` and `posting_apply` as
0054 wrote them with the rule and nothing else (a place outside the states
stands in the plan only where its outside id already names a job), so it
holds wherever a job is decided: a run, a place pointed in Admin Tools, a
place decided by `places.json`. `posting_decide` is untouched (the generated
posting-places migrations restate it). The migration itself closes and
deletes nothing; it gives every source of jobs that exists when it is applied
the states the registry has in this change (Texas), so the rule holds from
then on and not only from each source's next run. The runner refuses to run a
registry that names states against a database that has not had it. What the
runner itself leaves out (a posting wholly outside, a board not read) saves
requests and staging; the database would make no job of them either.

One limit: where a listing names only a posting's first site and its other
sites are in its own record (Oracle, iCIMS portals and SuccessFactors career
sites), a posting listed outside the states is not asked about, so a second
site of it inside them is not seen. Workday says "2 Locations" in its listing
for such a posting, and its text is asked for.

### The adapters

One per hiring system. Each gives the board's listing a request at a time
(`async *pages(board, tools, from)`: a page is `{ postings, next }`, `next`
being where the listing carries on, null after the last page) and, where the
list has no text, `text(board, posting)`:

| System | A board is | Requests for a run |
|--------|------------|--------------------|
| `greenhouse`, `lever`, `ashby` | its token | 1: the whole board with text |
| `successfactors` | the address of its feed | 1: every posting with text (John Deere) |
| `successfactors-site` (SAP SuccessFactors career sites) | the career site's host | 1 per page of the site's own search (10 to 100 postings), then 1 per posting that could be ours and is new or changed |
| `jibe` (iCIMS career sites) | the career site's host | 1 per 100 postings, text included |
| `icims` (iCIMS career portals, `<name>.icims.com`) | the portal's host | 1 per page of the portal's own search (20 to 50 postings), then 1 per posting that could be ours and is new or changed |
| `oracle` | `<host>/<site number>` | 1 per 100 postings, then 1 per posting that could be ours and is new or changed |
| `workday` | its address under `/wday/cxs` | 1 per 20 postings (narrowed to the United States where the board offers that filter), then 1 per posting that could be ours and is new or changed |

Plus one request per host per run for its robots file. A run reads each
page's postings, texts included, before it asks for the next page. A posting
whose text costs a request is asked for only when its title could be ours and
its line in the listing (title, places, path) is new or has changed, or its
reading is 30 days old (60 for Workday: `rereadDays`); `--again` reads every
one again (after the reader changed). Where the registry names the states new
jobs are ported from, a text is also not asked for when the listing says the
posting's place and none of it is in them, unless a job of ours stands behind
the posting ("Where new jobs are ported from", above). An adapter decides nothing: a field the
feed states on its own (Lever's and Ashby's pay, a shift, full-time) is
passed as a hint and used where the text says nothing.

A Jibe posting at more than one site (`multipleLocations`) names the others
in `additional_locations`, each with its own city, state, street and
country. The adapter reads every site, the job's own first: a site whose
country is not the United States is left out and the others are kept, so a
posting listed first in Ontario and also in Illinois is kept in Illinois, and
one abroad at every site is abroad. Each site is a line of `locations`
("Normal, Illinois", as the feed writes it), once each, and its street joins
`address`; a posting at one site reads exactly as it did before. Each place
is a job of its own (`<posting id>@<place key>`), so a posting already kept
at its first site keeps that job and gains one at each other site.

Two adapters read web pages, where the system publishes no feed a robot may
read: `successfactors-site` (the listing is `/search/?startrow=<n>`, as a
table or as tiles, and a posting's text is its page; a place is written
"City, Region, CC, postal code" and the country it names is passed on, so
"Bangalore, KA, IN, 560066" is abroad and not in Indiana, while a line that
does not say, "Lafayette, IN", is left to the reader; the feed under
`/services/` is disallowed by these sites' robots files and is never asked
for, and no keyword is sent, which some of them disallow too) and `icims`
(the listing is `/jobs/search?pr=<page>`, a place is written `US-CT-Groton`,
and a posting's text is the schema.org data on its page). They ask the
fetcher for pages (`accept: 'html'`), so a challenge page in place of the
listing is a refusal and not a changed shape. Both take 60 texts a board a
run, as Oracle does. A site whose robots file disallows its search (Lam
Research's) or that answers 403 (Gulfstream's) is left out like any other.

### The fetcher's manners

One user agent that says what it is
(`ArchangelPostings/1.0 (+https://www.o-10.com; …)`), no browser imitation,
nothing private. Each host's robots file is read once per run and obeyed (the
group naming us, else `*`; the longest rule wins; a `Crawl-delay` up to 30
seconds is kept, a longer one leaves the employer for a person). A host with
no robots file (any answer but 200, 403, 429 or a server error) is taken to
allow. Requests to one host are at least a second apart: 1.5 for Oracle, two
for Jibe (five where its robots file asks, as Rivian's and Panasonic's do),
for iCIMS portals and for SuccessFactors career sites, four for Workday. A
platform with a budget is paced as one site: its requests keep that distance
whichever of its tenants they are for, the robots files included, so one
Workday board after another is still four seconds apart. An employer has a
ceiling of 400 requests a run, and Oracle, iCIMS portals and SuccessFactors
career sites of 60 texts a board a run: postings past either wait for the next
run, staged as they were.

**A platform's budget.** Every Workday board is a tenant of one platform, and
the platform turns a busy robot away (it reset the scout after about 870
requests in an hour, and answered 429 to a first request the same day). So
the platform has a budget for the whole run, across all of its boards: 300
requests (`budget` in `systems/workday.mjs`; `--budget <n>` for another
number), four seconds apart whichever board they are for, twenty minutes. The
boards without a budget are read first, in the registry's order. Then the
budget is spent by one rule (`inTurn` in `jobs.mjs`): **the board that has
waited longest since its last turn goes first, and a board that has never had
a turn goes before all of those**. A turn is a run that read the board's
listing to the end, or had at least half of the run's budget (`wasTurn`); the
registry's order, which is the order of priority, settles a tie, so it is the
order among the boards never read. So no listing, however long, is
taken up twice before every other board has had its turn: the first board in
line has the whole budget before it, its run reaches the end of its listing
or spends the budget, which is a turn either way, and it goes to the back of
the line, while every board behind it moves up at each run. With n boards a
board waits n runs at the very most, and that only if every other listing is
longer than a whole budget. A listing that was cut is still taken up where it
stopped, when its turn comes round. The board the budget ran out on after
less than half of it has had no turn and keeps its place ahead of every board
that did; so does a board that was refused or did not answer part way, at the
cost of the few requests it makes. A run notes the budget its
platform had (`counts.budget`), which is what makes a cut run a turn.
(Before November 26, 2026 a cut listing went first, then a board a week past
its last whole listing, then one never read: Northrop Grumman's listing was
cut at 300 requests run after run and taken up first at each, and for two
days no other Workday board was read. `tests/unit/postings-scope.unit.ts`
replays those two days both ways.) A board the budget did not reach has no
run that day and is said in the summary; it is a source all the same (every
line of the registry is registered when a run starts), so Admin Tools lists
it as not run yet. The workflow reads Workday's boards alone three more times
a day (`postings --system workday`), each run with the same budget: 1,200
requests a day at most, never more than 300 in an hour. The registry has 32
Workday boards since November 26, 2026. Listing the twelve it had before was
about 930 requests; the twenty added have never been listed, so how long a
pass over all 32 takes is known only from their first runs (each run's row
says the requests it made). The texts, which took most of the budget while
boards were first read in, are now asked for only where a posting could be
ours and is in the states, or its places are only in its own record, or a job
of ours stands behind it.

**Workday boards are not narrowed to the states.** The adapter narrows a
board to the United States by the board's own country filter (`countryFacet`)
and no further. Narrowing by the board's site filters would be safe for our
jobs under one condition, which the runner can check (a narrowed listing only
ever replaces a narrowed one, or starts when the board holds no open job, so
no job we hold can look gone because of the filter), but what such a filter
returns cannot be established from the two saved boards alone, and nothing is
asked of Workday from the machine that keeps this code: whether a site filter
also matches a posting's additional sites, whether the list of sites a board
offers is complete, and how the new boards name their sites (a site named by
its town alone reads as no state, and a narrowed listing would hide exactly
the postings whose site a person still has to write out under `sites`). A
wrong guess would lose Texas postings silently on the boards just added. So
every board is listed as before and the rule above is applied to what comes
back; the turn rule is what keeps one board from taking the budget.

**The stop rule.** A 401, 403 or 429, a challenge page, or a connection reset
ends that employer for the run. It is written to the run (`refused`, with what
refused) and nothing is asked again, with these headers or any others. A 429
or a reset also ends every other employer on that platform for the run. A
site that does not answer, or answers a server error, is `unreachable`: tried
again the next run. A feed whose shape changed is `failed`, for that employer
only, and says what was missing.

### Which plant

`posting_decide`, for each kept posting at each place it names:

1. the place an admin pointed at a plant (`posting_places`);
2. the company's plant in that city and state. "The company" is the registry's
   company and `also`, found by exact name or other name in any letter case,
   and the companies recorded as parts of them; the job is filed under the
   company the plant is filed under;
3. of several there: the one whose street address the posting's words carry,
   else the one whose name they carry (the words of the plant's name that are
   not the company's, the city's or generic), else the one with the most
   people. With none of those to choose by, the order the plant merge keeps a
   row in (`plant_keeps`): the plant written from sources, then the one placed
   in a county, then the one with more facts, then the older (the id settles
   what is left), so the choice is the same every run. That last case is
   marked for a look, and its `load_log` line says how the plant was chosen.
   The posting's words are what staging keeps: its title, location line,
   street address and department;
4. none in that city: the company's nearest plant in the state within 10 km of
   the city's centre, the centre being the middle of every plant we list there
   (no outside geocoder). Marked for a look. Never for a place set aside as no
   plant (`left`, by a person or by the data), and never for a posting another
   of whose places has its plant by rule 1 to 3: the near rule is a fallback
   for a posting that has no plant otherwise, not a second job at whatever
   plant stands nearest a town in its list;
5. none: the posting waits, and its place goes on the list an admin sees. A
   plant is never added and a state is never guessed.

Since migration 0091 a place outside the states new jobs are ported from
("Where new jobs are ported from", above) is weighed only where a job of ours
already stands at it: any other makes no job by rules 1 to 4 and does not
wait by rule 5.

A place can also be decided ahead of a run, by the data rather than by a
person: see "Places decided by the data", below. A `left` place makes no job by
rule 4 (since migration 0067, `scripts/posting-decide.sql`); a plant of the
company in that very city still wins by rule 2, so a factory added later in a
town set aside (Blue Origin's Hutto) takes its postings with nobody's hand in
it.

A posting at several places is a job at each place that has a plant, and one
job at a plant: where two of its places come to the same plant (the plant's
own city and a town beside it, or a place an admin pointed there), the place
that is the plant's by rule stands and the other makes nothing. One outside
id is one job: `<posting id>@<place key>`.

Pay is kept as the posting states it, a band across an employer's levels
included. A band whose top is more than four times its bottom is a misprint
in the posting (one read "$30 - $389hour") and no pay is said.

### Places decided by the data

`data/employers/places.json` decides places the research has looked at, so
nobody presses a button for each: `point` for a plant we list under another
town's name (Anduril's postings say Quonset; the plant's address is North
Kingstown), with the plant by its company and exact name, as a research file
names it or (`stored: true`) as the stored row is named, and `plantCity` where
the name alone does not tell it; `leave` for a place that is not a plant, with
its `kind` (an office, a laboratory, a warehouse, a test range). Every entry
says `why` and where it was read. A place whose plant is now in that town (a
research file added it) needs no entry: the next run finds it.
`scripts/build-posting-places-sql.mjs` checks the file (`--check`: every
employer is in the registry, every pointed plant is named exactly once in the
research files or is marked `stored`, no place twice) and generates the
migration (`0067_posting_places.sql` first, `0081_posting_places_2.sql`,
which points GE Aerospace's Evendale, and `0107_posting_places_3.sql` now,
which decides the 51 Texas places that waited on production on 2026-12-01,
after `0106_texas_hubs_4.sql` moves four of the factories they name to their
employers). The migration writes `posting_places`
rows as Admin Tools does, with `decided_at` set and no `decided_by`. A place a
person decided is never changed: one with `decided_by` set, and one a person
pointed, left or took back before (Admin Tools writes an audit line by the
person for each; taking a decision back is a decision too), and a row a person
writes while the migration runs is not overwritten. A pointed plant is found
only among the employer's own companies (`posting_companies`) and in the
place's state; one that is not found is said with `look = true` and the place
keeps waiting. An employer whose postings have never been run on that database
has its source written first, exactly as the runner writes it (`sourceOf` in
`postings/registry.mjs`; an existing source is never changed), so its places
are decided all the same. It writes the audit line a person's decision writes,
with no person named (History reads "The data"), and `load_log` (load
`posting-places`). It also replaces `posting_decide` with
`scripts/posting-decide.sql` (the two near-rule limits above). Then it brings
the jobs in line with the data as it stands, as Admin Tools does when a person
points a place: for each employer with an applied run, `posting_resolve` and,
for every place whose postings would now be placed otherwise than their jobs
are, `posting_apply` with that place (which closes nothing and moves no
last-seen day), journalled under that run, so undoing the run takes them back
too. A job still on a plant that is not the employer's afterwards is said with
`look`; the next run closes or moves it. Run twice, it writes nothing. A change
to the decisions is a change to the file and a new generated migration (the
builder's `--out`).

Taking back a place the data decided is not on a screen yet: Review lists only
the places that wait. Until it is, a wrong decision of the data is put right in
the file and a new generated migration, or by a person in SQL.

**What counts, where the research has to judge.** A site that is both an
office and a workshop (a headquarters, an engineering campus) is a plant only
when what the company sells is built there now: GM's Global Technical Center
(the Celestiq is assembled on the campus), Hermeus El Segundo (Quarterhorse
aircraft are built there), Apptronik's Austin building (its robots). A shop
that builds prototypes, pilot units or racing parts of a product made at scale
elsewhere does not make one: Ford Allen Park, Lucid Newark, Rivian Irvine. An
engine or vehicle test site is a plant when the company files it with OSHA as
manufacturing, with its own crew there (Relativity Space at Stennis, 336414,
227 people; Rocket Lab at Stennis, 336412, 50 people); one it files as research
and development (541715) is not (Hermeus at Jacksonville, "Hermeus - HEAT", 22
people). Rocket Lab's Stennis stand is left out only because no source read
gives its own position.

### A listing read to its end

A posting is gone only against a listing that was read to its end
(`counts.complete` on the run). A listing that was refused part way, that
stopped answering, or that the budget or a ceiling cut is no evidence of what
it did not list: what it did list is staged and its jobs are added and
corrected, but nothing is marked gone, no job is closed, and no job's last
sighting is moved. This holds for every system (`tests/api/postings.sh`
refuses a two-page board on its second page, twice, and nothing closes). A
run that listed nothing at all is `refused`, `unreachable` or `failed` and
stages nothing.

Where the system allows it (Workday: an offset), a listing that was cut is
taken up at the next run where it stopped, two pages back, so that postings
which left since do not hide the ones that followed them. Where it stopped
and the ids of ours it had shown are kept on the cut run
(`counts.resume = { next, seen }`); the run that reaches the end counts as
present everything the listing showed over all of its runs. Any other system
starts its listing again.

A job from a source expires 14 days after the last complete listing that
included it. Fourteen because a board on a budgeted platform waits for its
turn while the others have theirs (a pass over all of Workday's boards takes
more than a day, and a listing longer than a run's budget takes a turn for
each budget's worth): an expiry shorter than the slowest cycle would take a job off the
lists between two listings that both had it. The
other boards are listed in full daily, so for them 14 days is how long jobs
stay if runs stop altogether.

### The life of a posting

A posting that changed is read again and its job corrected. One that is
missing from a complete listing is marked; when the next complete listing
still does not have it, its job is closed (`closed_reason`: "No longer on the
company's careers site"); if it returns, the job reopens. A posting that no
longer names a place closes the job there at once. A job is never deleted by
a run. A job that is as it should be is not written, except for the day it
was last seen, which a complete listing moves once a day.

**What a run compares.** `posting_apply` writes a job only where the job as
it stands (`posting_job_snapshot`) differs from what its posting says
(`posting_job_wanted`). The posting's title is compared with `posted_as`,
never with the job's name: the snapshot's `title` is `posted_as`, and the
write (`posting_job_write`) puts the posting's title there and leaves the
name to the trigger. So an employer who rewords a posting changes `posted_as`
and, of what a reader sees, only the opening's own name, which is read from
it; a level that changes changes `level_word` and
`level_rank`, and the job's name stays its career's; a posting read as
another career than before moves the job to that career, and the name
follows. What was collected is all kept on the job for the day the postings
are consolidated into standards: `posted_as`, `level_word` and `level_rank`,
`requirements`, `job_skills` and `job_tools`. Only a write that names
`posted_as` changes it (the trigger `jobs_title_is_career`, migration 0088):
a title written over a job from a careers site is set aside for the job's
name and the posted title stays, and a write that would empty or blank it
leaves it. A snapshot written back by an undo may name a career the
catalogue has removed since; the job then keeps the career it has and the
rest is written, so a run from before the removal can still be undone.

**A posting read as another career.** A change to `data/` can make a title
another career's without a word of the posting changing ("production welder"
became a name of MIG Welder, and John Deere's "Production Welder" postings,
jobs named Welder until then, are MIG Welders). When that reaches the job
depends on what a text costs. A feed that gives every posting's text at every
run (Greenhouse, Lever, Ashby, Jibe, SuccessFactors's feed) is read again at
every run, so the job moves at the first run after the change: the record is
staged as changed, `posting_apply` writes `occupation_id`, the name follows,
and everything else of the job stays as it was. Where a text costs a request
(Workday, Oracle, iCIMS, a SuccessFactors career site) an unchanged posting
is taken as it was read last, so the job moves when its listing changes, when
the adapter's days have passed (30 unless it says otherwise), or at a run
with `--again`, which reads every posting anew.

**A posting that is no longer ours.** What the reader keeps can change under
a posting that has not: a career leaves the catalogue, a name is taken back
from a career, a word is put on the list of those that make a title not ours
(`data/careers/aliases.json`, `not` and `notOurs`).
- *Its title is turned away now.* The reader is asked about the title at
  every run, before a text is asked for and before a posting is taken as it
  was read last time, so the posting is not kept from the first run after the
  change, and no text is asked for. It then leaves like a posting the board
  took down: marked gone at the next listing read to its end, its job closed
  at the one after. Nothing is deleted for it.
- *Its career is gone from the catalogue.* A staged reading names its career
  by title, and `posting_decide` would find no one to give the job to. Such a
  reading is never taken as it stands (`stillACareer` in `jobs.mjs`): the
  posting is read again like a new one. Read as another career, it is staged
  as that. Otherwise it is taken out of what stands in that very run, whether
  or not the listing reached it or was read to its end (`dropped`: the one
  thing a cut listing does take away, since it is the catalogue and not the
  listing that says so); the run's row counts these apart (`counts.dropped`)
  and the report says "staged as a career that is no longer one of ours". One
  whose title could still be a career and whose text was left for a later run
  stands as it was until it is read. The catalogue's own migration does the
  same from the other side: a career it removes goes with its jobs (those
  from careers sites with their outside ids), the staged postings read as it
  and the places only they were waiting on (a removed career that has an application,
  is somebody's goal or has anything else attached that would go with it,
  such as a company's version, is kept, with a line in `load_log`).

`undo <run>` takes a run back, newest first: a job it added is removed (closed
instead, if anyone applied), a job it changed, closed or reopened is put back
as it was, staging, the notes of postings read and not kept, and the waiting
list are put back as they stood. With every run undone and the source
forgotten, every table is as it was (`tests/api/postings.sh` compares them
all).

### Running it

```bash
node scripts/ingest/run.mjs postings --check                  # the registry alone
node scripts/ingest/run.mjs fetch postings-spacex             # read one board, count it and its titles turned away; no database
node scripts/ingest/run.mjs rehearse postings-spacex          # everything, rolled back
node scripts/ingest/run.mjs postings --rehearse               # every employer, rolled back
node scripts/ingest/run.mjs postings [--only spacex,boeing]   # every employer, one run each
node scripts/ingest/run.mjs postings --system workday         # only the boards on the systems named
node scripts/ingest/run.mjs report 31 --all
node scripts/ingest/run.mjs undo 31
```

Behind a proxy, Node's fetch needs `NODE_USE_ENV_PROXY=1`. `--feeds
http://127.0.0.1:<port>` sends every request to a local server standing in for
the feeds (`tests/api/postings/feeds.mjs --dir <folder>`), for the suite and
for runs over saved boards; `--registry <file.json>` is another registry,
`--budget <n>` another budget for a platform that has one.

`postings` ends with what the run did as a whole: its requests by platform
(against the budget where there is one), the boards listed in full, the ones
cut short and why (and whether each is taken up there or started again), the
ones the budget did not reach, and the ones not read for now (no factory
where new jobs are ported from and no open job); then a line per employer and
each run's report. Before it reads anything it says where new jobs are ported
from. A day's run of every employer is under an hour: twenty minutes of it
is Workday's budget, and about a quarter of an hour the listings of the other
boards (Cargill's 77 pages of SuccessFactors search, two seconds apart, are
the longest). While boards are first read in, their texts add up to half an
hour more: the 27 employers added in November 2026 took 29 minutes the first
time (962 requests, 700 of them texts), with no refusal. A run of Workday's
boards alone is about twenty minutes.

**On production** the workflow `.github/workflows/postings.yml` runs every
employer daily (09:23 UTC), Workday's boards alone three more times a day
(03:23, 15:23, 21:23 UTC), and by hand, against `INGEST_DATABASE_URL`, and
keeps the report as an artifact. Without the secret it says so and ends
green. A refusal or a site that does not answer is recorded and is not a red
run; a changed feed is. Admin Tools, Activity shows each employer's latest run
(read, kept, new, changed, closed, waiting; what refused; a listing read in
part) and "Postings
with no plant": point a place at a plant and every posting naming it becomes a
job there at once, or leave it.

`tests/unit/postings.unit.ts` checks the registry, the fetcher against a
local server that plays each refusal, a platform's budget, a listing cut and
taken up again, and every adapter against a reduced copy of what its system
answered (`tests/fixtures/postings/`; the two that read web pages against
made-up postings in the pages' shape); `tests/unit/postings-scope.unit.ts`
checks where new jobs are ported from (the registry's states and a line's
own, what a board is turned into under the rule, a board that is not read),
whose turn the budget is, and migration 0091 against the functions it
restates; `tests/api/postings.sh` runs made-up boards, written as an employer
writes a posting, through all of it with the reader that ships, the rule
included (new jobs in the states only, a job elsewhere tended, closed and
reopened as before, a board not read, a line with its own states).

### One row for one plant

Two rows can turn out to be one plant: two spellings of one registry
record, a plant a source and a research file both described. Merging them is
the database's own work (`scripts/plant-merge.sql`, in migration 0051), so a
migration, Admin Tools and a run do it by one rule.

- `plant_keeps(a, b)` says which row stays: the one written from sources
  (`curated`); else the one with a headcount; else the one placed in a county
  (its coordinates agree with its state); else the one with more facts filled
  in; else the older; else the lower id. Its name is the name that stays.
- `plant_merge(keep, gone, via, actor, load, why, look, run, evidence)` folds
  one row into the other. The kept row keeps its name, company, place and
  every fact it has, and takes the other's where its own are empty: address
  (also over a post office box, unless the kept row is curated), city, ZIP,
  industry name and code, people with their year, source and note, what it
  makes, year opened (`plant_merge_takes` lists them). Never a fact an admin
  emptied, and never the status: every row has one. It is curated if either
  was. Each fact's `fact_sources` row follows the fact. Jobs, careers recorded
  at the plant, citations, outside ids, staged records, matches waiting in the
  queue and what an admin said the plant is not all move; an id both rows
  carried is held once and is no longer marked `duplicate`. It writes
  `record_merges` and one `load_log` line (which row was kept and why, what was
  taken, what moved). It refuses a curated plant merged into one that is not
  (`PM409`): that merge is made the other way round. A request to add a plant
  names a company and a place, never a plant row, so there is nothing of
  theirs to move.
- A run does not merge plants yet: `undo` has no way to bring a merged row
  back. When it does, it calls this function with `via => 'run'`.

**The cleanup** (`migrations/0051_plant_duplicates.sql`, load
`plant-duplicates`) is generated by `scripts/build-duplicates-sql.mjs` from
`plant-merge.sql`, the employer loader and `scripts/plant-duplicates.sql`. It
names no id: it finds every outside id more than one live plant carries and
decides pair by pair, in SQL, on the database it runs on. A pair is merged
when it is certainly one plant *and* certainly one company; anything else is
left for a person, with the reason.

*One plant*, in this order: within 5 km and the street addresses agree; within
5 km and the names are one name; within 100 m; within 1.5 km when one name
says only the company and the place; further than 5 km (one row's coordinates
are wrong) only when the street addresses agree exactly and the names do not
disagree, and that merge is marked for a look. Never rows filed under two
states, and never two rows both written from sources.

*One company*: the same row; or two rows whose names are the same but for
legal endings, one being known by the other's name, or the same words but for
abbreviation, plural, spacing and punctuation ("A & L Labs", "A & L
Laboratories"); or one recorded as part of the other; or one whose name begins
with the other's ("Bunge", "Bunge Oils") unless both have a profile of their
own. The merged plant is filed under the company a curated row was written
under, else the part before its parent, else the one with a profile, else the
one with more plants. A company row of the same name left with nothing (no
plants, people, jobs, requests, domain, featured flag, description,
headquarters, headcounts, citations, parts) is merged in by the loader's
company merge, its name kept as another name; any other row left without
plants is said so and left.

*Named for.* Two companies that nothing on record ties together are still
settled in one case: the plant is certain by an address or a name (never by
nearness or a shared spot alone), and both rows' names begin with the name of
one of the two companies and not the other's ("AMSTED RAIL CO INC" under
Amsted Rail and under Amsted Industries). The plant is filed under the
company it is named for, which is the loader's own rule for a stranger's row
that names a company. Never when both companies have a profile; never when
the company that would be left has a profile and the named one has none (a
plant is not taken off a profiled company's page onto a bare row); and never
when a row written from sources stands under the other company. Every such
merge is marked for a look (`evidence.company = 'named for'`), and the other
company row is left exactly as it is, said so when it is left without plants.

Any other rows under two companies that nothing ties together (a predecessor
and a successor, a joint venture and a parent, a landlord and a tenant) are
never merged, however plainly the plant is one: which company it belongs to
is for a person.

Then plants of one company on one spot (coordinates equal to three decimal
places) with no id in common: merged only when the names are the same plant by
the loader's own rule (`el_bare`) and the street addresses do not disagree.
Two buildings of one site stay two rows. References to a plant that no longer
exists are removed (one whose plant was merged follows it). The two steps
repeat until a pass merges nothing, so a second application changes nothing
and writes nothing.

Reading it: `SELECT * FROM load_log WHERE load = 'plant-duplicates' AND look`
(merges across two company rows or placed far apart, company rows merged or
left without plants, every pair left for review, the summary). The pairs left
are listed in Admin Tools, Review, "Factories listed twice"
(`GET /api/admin/plants/pairs?list=id`): Merge, with the row to keep chosen
there, or Two plants. The quality table's Duplicates count opens the plants
of one company on one spot the same way (`list=spot&state=TX`).

Rehearse it on a copy of production before it ships, and again whenever the
rules change:

```bash
node scripts/build-duplicates-sql.mjs --rehearse --out rehearsal.sql   # --all for every line
```

Run `rehearsal.sql` all at once on one connection. It does the whole cleanup,
returns the summary and the lines marked for a look, and undoes everything
before it returns. Changing a rule is a change to `scripts/plant-duplicates.sql`
and, once 0051 has been applied to production, a new generated migration
(`--out migrations/00NN_....sql`): the cleanup is safe to run again.
`tests/api/dupes.sh` checks the merge, the cleanup on rows shaped like
production's, and the Admin Tools routes; `tests/unit/dupes.unit.ts` that the
migration is what the three files build.

### The research files through this pipeline

`data/employers/*.json` would be a source like any other: an adapter whose
`rows` are the plants of a file (company fields carried on each), `idOf` the
file's name with the company and plant (`texas-electronics/Samsung Austin
Semiconductor/Samsung Austin Semiconductor`), `scope: 'all'`,
`unmatched: 'add'`, `fill: 'ranked'`, rank 80. What has to be built first:

- company facts (aliases, domain, description, headquarters, parent, people
  by state): `intake_apply_record` writes plant facts only;
- the loader's company merge and its move of a plant between companies, as
  decisions a run can make and undo (`record_merges` and `intake_changes`
  are ready for them; two plant rows are merged by `plant_merge`, above);
- `corrections.json` (`sameAs`, `isNew`, `setAside`) read by the adapter, so
  a correction becomes a fact on the record instead of an edit to the SQL;
- `curated = true` and the `CURATED` citations, set when a record's source is
  a research file.

Until then the next research file loads as the last did: the steps below.

## Research files: the contract and the employer loader

```
a source's download            scripts/ingest/<source>.mjs (an adapter)
        │                                  │
        └──────────────►  data/employers/<brief>.json   (the contract, below)
                                           │      + data/employers/corrections.json
                          scripts/build-employers-sql.mjs
                                           │
                     a rehearsal on a copy of production  ──►  read it
                                           │
                          migrations/00NN_<name>.sql  (in scripts/migrate.mjs)
```

An **adapter** here is a script that reads one source's download and writes
contract-shaped JSON. It decides nothing about the database. Everything that
depends on what the database already holds (is this company there under
another name, is this plant that row) is decided by the loader's SQL when it
runs, because production cannot be seen from here.

Statistics that are not about one company or plant (employment in an industry
in a county, pay for a career) do not go through the contract: their adapter
writes rows for a table of their own, as a generated migration
(`scripts/ingest/qcew.mjs` is the first).

## The contract

One JSON file per source or research brief, in `data/employers/`.

```json
{
  "brief": "texas-electronics",
  "retrieved": "2026-11-18",
  "source": { "name": "…", "publisher": "…", "url": "https://…", "licence": "…" },
  "companies": [
    {
      "name": "Samsung Austin Semiconductor",
      "alsoKnownAs": ["Samsung Austin Semiconductor LLC"],
      "parent": "Samsung Electronics",
      "domain": "samsung.com",
      "industry": "Semiconductors",
      "description": "Makes logic chips for phones, cars and computers.",
      "headquarters": { "city": "Austin", "state": "TX", "country": "US" },
      "stateEmployees": { "state": "TX", "count": 4500, "year": 2024, "source": "https://…", "note": null },
      "sources": ["https://…"],
      "plants": [
        {
          "name": "Samsung Austin Semiconductor",
          "city": "Austin", "state": "TX", "address": "12100 Samsung Blvd", "zip": "78754",
          "latitude": 30.37324, "longitude": -97.63608,
          "subsector": "Computer and Electronic Product Manufacturing", "naics": "334413",
          "products": "Logic chips on 200 mm and 300 mm wafers",
          "employees": 4500, "employeesYear": 2024, "employeesSource": "https://…", "employeesNote": null,
          "opened": 1997, "status": "operating",
          "sources": ["https://…"]
        }
      ]
    }
  ]
}
```

- **Nothing is invented.** A figure with no source is `null`. A headcount
  needs `employeesSource` (the loader drops one without) and should carry its
  year; it is the people working at that site, never a company total divided
  up. A table that carries no date (an economic development corporation's list
  of major employers) gives no year: a dated filing for the site wins over it.
- **An OSHA Form 300A figure** is written only when the hours the filing
  reports come to 1,000 to 3,000 a person; otherwise the other year's filing
  when it passes, else none (a figure on hours that do not fit is not a
  headcount: 649 hours a person, 6,697, or 364 hours in all). Hours of exactly
  2,080 a person are an estimate and say so in `employeesNote`. A site whose
  only filing is a headquarters or an office is not loaded on it: it waits in
  the file's `held`, with why, until a source puts production there.
- `name` is how a person says it ("Lockheed Martin", not "LOCKHEED MARTIN
  CORP"). A subsidiary that hires under its own name is its own company with
  `parent` set.
- `alsoKnownAs` are the **exact** names the company may already be stored
  under. They find and merge rows, so a name that belongs to a different
  company must not be listed.
- A plant needs `name`, `city`, `state`, numeric `latitude` and `longitude`
  (of the plant, not the town) and a `subsector`, one of the 21 in
  `SUBSECTORS` (`scripts/build-employers-sql.mjs`). `status` is `operating`,
  `under construction`, `announced` or `closed`; the last two are not loaded.
- The point comes from a source whose terms let it be kept: the Census
  Bureau's geocoder (an answer for the same house number and street), a
  county's own address points, the EPA registry's facility at the address, or
  the row the plant fills. The ArcGIS World Geocoding Service forbids storing
  an answer asked for without a paid token (`forStorage`), so its points are
  never written; it may say which public point is right, never be one, and
  neither is a building OpenStreetMap's search finds. A plant with no public
  point waits in the file's `unplaced` (`texas-hubs.json` holds thirteen so).
  `tests/unit/points.unit.ts` fails on a research file or a correction whose
  `sources` or `coordinatesFrom` name the World Geocoder, Esri, Nominatim,
  Photon or OpenStreetMap (`FORBIDDEN` in `scripts/build-points-sql.mjs`); a
  government's own service on ArcGIS software (Williamson County's address
  locator, a state's address points) is that government's data and passes.
  The points `posting-employers.json` took from the World Geocoder are put
  right by migration 0104 (below).
- A site counts as a factory as CLAUDE.md says ("What counts as
  manufacturing"): aircraft and engine overhaul on the operator's own site,
  filed under 336411 to 336413, does; a crew inside another's site (a hangar on
  a military base, a maintenance team in a manufacturer's factory), a
  warehouse, an office or a site filed under services does not.
- Not loaded either, and logged as such: a plant in Puerto Rico, and
  construction materials, which are not manufacturing here (NAICS 32732
  ready-mix, 32733 concrete pipe, brick and block, 32739 other concrete
  products, and 324121 asphalt paving mixtures: `NOT_COVERED`). A cement
  plant (32731) is loaded. Both were taken off the map and do not come back through a
  file.
- Anything else in a file (a `rank`, notes, `unplaced`, `held`) is for people
  and is left behind.
- `source` (file level) says what the file was made from: name, publisher,
  address, licence. A research brief may leave it out; an adapter never does.

## Corrections

`data/employers/corrections.json` is laid over the files when the SQL is
built, so a file can be delivered again without losing them. Keyed by the
company's name in the file; every entry says `why`.

| Key | What it does |
|-----|--------------|
| `addAlsoKnownAs`, `dropAlsoKnownAs` | names to add to or take out of `alsoKnownAs` |
| `setAside: [{ name, withPlant, renameTo }]` | a different company that has one of this company's names is renamed (it is known by one of its plants) |
| `rename`, `set` | the name to load it under; company fields to replace |
| `dropPlants` | plants to leave out |
| `plants: { "<plant>": { … } }` | plant fields to replace; `sameAs` names the existing plant this one is (its exact name, within 25 km); `isNew: true` says no existing plant is this one |

## Rows that are not an employer's (`not-theirs.json`)

A research file can move a stored row only by describing the plant under its
true company (`sameAs`), which writes that plant from sources. A row filed
under an employer that is not its plant at all is moved by
`data/employers/not-theirs.json` instead: each row by its id, with the company
it is filed under today (`from`), its stored name, and either `to`, the company
the research names as its owner today (found by exact name or by exactly one
other name, created bare when there is none), or `mergeInto`, the id of the
row that is the same plant written twice (folded into it by `plant_merge`).
A row moves only when the research names its owner and it is a working plant
the product covers. A dealer, an office, a warehouse, a cell site, ready-mix
concrete or asphalt paving (outside coverage), a demolished plant, or a
business sold long ago whose owner today nobody sourced is never given a
company of its own name, which would put it on the map as a factory under a
firm that does not exist: such a row is in `leftInPlace`, with `leftBecause`,
and nothing is built from it; it stays where it is until the owner decides.
The check refuses a `to` whose own `why` says the row is one of those.
`scripts/build-not-theirs-sql.mjs` checks the file (`--check`) and generates
the migration (`0066_rows_not_theirs.sql`), which decides in SQL: a row is moved
or merged only while it still carries the file's name and is filed under
`from`; a row that is not there, or is no longer as the file says, is left and
said once with `look = true` (load `not-theirs`); a row written from sources
(curated) is not moved and is said the same way. A move is a line on the
plant's History with no person named, as an admin's change of company reads.
Nothing is deleted. A job filed under the employer at a moved row is put right
by the places migration that follows (0067, above). Run twice, the migration
writes nothing.

## Points put right (`points-replaced.json`)

`posting-employers.json` placed thirteen plants at the ArcGIS World Geocoding
Service's answer for their address (the nine of Rocket Lab, Hermeus's two,
Apptronik's, and Relativity's Wormhole, which cites no geocoder but was placed
by it). Migration 0065 is generated from the file and applied, so neither is
edited, and loading another file cannot replace a point: `el_apply` keeps one
of two points by their order, not their source. So
`data/employers/points-replaced.json` names each plant with `was` (the point
0065 wrote) and either the point of an allowed source, with its `source` and
`coordinatesFrom` (the Census Bureau's geocoder for the same house number and
street, else the EPA registry's facility at the address, by `registryId`), or
`left`, why no allowed source places it. `scripts/build-points-sql.mjs` checks
it against the research file (`--check`: the plant exists and holds `was`, the
new point is the Census geocoder's or the registry's and within a kilometre of
the old, and every plant of the research file that names the World Geocoder is
listed), rehearses it (`--rehearse --out rehearsal.sql`, rolled back, the
decisions printed) and generates `0104_points_replaced.sql`, which decides in
SQL (load `points-replaced`): a row is found by a citation 0065 wrote for that
plant alone, and its point changes only while it is still the point 0065
wrote and no admin set it (`fact_sources`); otherwise it is left and said once
with `look = true`. A plant left keeps its point and is said with
`look = true`: Geost (3855 W River Rd, Tucson) and the Integration and Control
Facility at Wallops, which neither the Census geocoder nor the registry
places. A changed point is a line on the factory's History with no person
named, the new source is cited, and the county is cleared (the
`factories_keys` trigger): run `scripts/geo/assign-keys.mjs` after it. Every
citation of the World Geocoder then leaves `external_references`. Run twice,
it writes nothing. `checked` records the file's four other citations of
services on ArcGIS software (Vermont's E911 address points, MassGIS's parcels,
Tempe's permits, the Texas Geographic Information Office's parcels): a
government's own data, which `tests/unit/points.unit.ts` lets through while it
holds every research file to the rule.

`texas-hubs-2.json` (0082) and `texas-hubs-3.json` (0102) placed others the
same way, from the World Geocoder, Esri's imagery or OpenStreetMap through
Nominatim: an entry of theirs names its research file and load (`research`,
`load`; `posting-employers.json` and `posting-employers` when it names none),
and its row is found by a citation that load wrote for it alone, or, when its
only citations are an OSHA table it shares, by those and its name and company
as written. A plant whose point came from an allowed source and that names a
forbidden one only beside it is in `namedOnly`, with `pointFrom` and `why`,
and nothing is done to it. In all: 41 plants, 22 given the Census geocoder's
or the registry's point, 19 left for a person, 5 named only.

`places.json`, `not-theirs.json` and `points-replaced.json` are not research
files: the employer loader does not read them (`NOT_RESEARCH` in
`scripts/build-employers-sql.mjs`).

## What the loader decides (scripts/employers-loader.sql)

**Company.** Found by exact name, in any letter case: its name or one of its
`alsoKnownAs`, against a row's name or a row's `aliases`. Rows found under
several names are merged into one (plants, jobs, members, requests, sources
move; a mark set by hand goes with the row merged away, as in an admin's merge),
named as the file names it, the other names kept as aliases. A row to be merged
away that carries anything else that would go with it (a version of a career)
stops the migration, changing nothing, and says to merge the two in Admin Tools
first: the loader's merge does not carry it (`el_merge_guard`, which
`scripts/build-employers-sql.mjs` puts around the load). Created
when there is none. Never a partial or similar name; and a name that is
another company or a parent in any research file is never used as an alias,
whatever a file says. Then: domain (kept when the row has one), industry and
description (the fuller of the two; a company `data/companies/descriptions.json`
describes as a whole is loaded with that description, whatever a file says:
`scripts/build-descriptions-sql.mjs`), headquarters, parent (created bare when
missing), a slug, people in a state, sources. It becomes a featured employer
when it has a profile (a web domain or a description); a company a file only
names is loaded and left unfeatured.

**Plant.** Candidates, best first; a row is taken by one plant per file:

1. the row the corrections name (`sameAs`);
2. a row of the company (or its parent, or a company that is part of it)
   with the same name, within 5 km;
3. one whose name shares a telling word ("Giga", "Refinery"), within 3 km;
4. any other row of the company within 1.5 km (an already curated plant only
   when its name does not mark it as another unit of the site);
5. a row of any other company within 250 m whose name names this company or
   this site;
6. when the file has one plant of the company in a city: a bare row of the
   company in that city within 3.5 km.

Otherwise the plant is inserted. A row found under the parent or an unrelated
company moves to the company. The first time a row is curated the file's
facts replace what it had; after that each fact keeps the fuller of the two
(a value over none, the newer headcount, the longer text), so two files that
describe one plant leave the same row whichever loads first. Finally, plants
filed under a parent whose names begin with the company's name move to it.

Every decision is a line in `load_log` (`look = true` on the ones worth
reading: merges, moves, matches far off, inserts beside another plant or far
from any).

## Adding a source, step by step

1. Write the adapter (or the research file) and put its output in
   `data/employers/`. Record the source in the file.
2. `node scripts/build-employers-sql.mjs --check data/employers/*.json`
   Fix what it says: values of the wrong shape, a name listed as another name
   for a company of its own, one plant in two files.
3. Rehearse on a copy of production (a Neon branch):
   `node scripts/build-employers-sql.mjs --rehearse --schema migrations/0030_depth_and_provenance.sql --out rehearsal.sql data/employers/<file>.json`
   Run `rehearsal.sql` all at once on one connection. It does the whole load,
   returns a summary and the decisions to read, and undoes everything before
   it returns: the database is as it was, committed or rolled back. `--all`
   lists every decision. `--schema` is for a copy that does not yet have a
   schema migration the loader needs; leave it out otherwise.
4. Read the report. A wrong merge is an entry in `corrections.json`
   (`dropAlsoKnownAs`); a company left split shows under "similar"
   (`addAlsoKnownAs`); a plant inserted beside the row that is it takes
   `sameAs`. Rehearse again.
5. `node scripts/build-employers-sql.mjs --out migrations/00NN_<name>.sql data/employers/<file>.json`,
   add the file to the list in `scripts/migrate.mjs`, and run
   `DB=… bash tests/api/loader.sh`.

6. Rows the research found filed under the wrong company go in
   `data/employers/not-theirs.json`, places an employer's postings name in
   `data/employers/places.json`; each has its builder and its migration
   (above), generated after the research file's, in that order. Rehearse the
   three together on the copy: `DATABASE_URL=… node scripts/migrate.mjs`, then
   again (the second run must change nothing), then `posting_decide` for each
   employer to see where its postings land.
7. A load that adds or moves plants is followed by the counties
   (`scripts/geo/assign-keys.mjs`; on production, the Ingest workflow's
   `counties` source).

A fact already loaded is corrected in Admin Tools or by a cleanup migration,
not by loading the file again: a second load keeps the fuller fact.

## Sources worth doing next

Checked on 2026-11-18 from a script behind a proxy (no browser).

| Source | What it would add | Reachable | Notes |
|--------|-------------------|-----------|-------|
| **OSHA Injury Tracking Application, Form 300A summaries** (osha.gov/Establishment-Specific-Injury-and-Illness-Data) | A headcount for about 300,000 establishments a year: the "annual average number of employees" each reports, with name, address, NAICS and year. The research files in this folder took most of their figures from it by hand. | Yes: one CSV per year, public domain | The best next adapter for the intake pipeline (`fill: 'ranked'`, a rank for `headcount` above the registry's). Self-reported, covers the whole establishment (offices included), and has no coordinates: it needs a match on company and address, which the matcher does not have yet, and a geocoder for what is new. |
| **EPA Facility Registry Service** (national combined file) and **ECHO exporter** | Names, addresses, coordinates and NAICS for regulated sites. Most plants came from it; `external_references` keeps each plant's registry id. | Yes: zip downloads, public domain | **Done for the ECHO Exporter**: the `epa-echo` source of the intake pipeline, above, which replaces `scripts/enrich-naics.mjs`. It fills industry codes on plants we hold; the manufacturing facilities it lists that we do not are counted in every run's report and not added. |
| **EPA Toxics Release Inventory**, basic data files | What a plant handles and releases, by chemical and year, keyed by the same registry id | Yes: one CSV per year (about 60 MB), public domain | Says what is made only indirectly. Worth a table of its own (plant, year, chemical, pounds) rather than the contract. |
| **State WARN notices** (Texas Workforce Commission) | Layoffs and closures by site, with the number of people: a check on a headcount and the way to learn a plant has closed | Not by script: the page answers 202 with no body (a browser check) | Download the spreadsheet by hand into `data/`, then an adapter. Covers only sites that cut 50 or more jobs. |
| **Economic development lists** (the governor's office, regional and city corporations' major-employer tables) | Headcounts by site, as the region states them | Pages reachable; each is its own format | Research briefs, as now, rather than adapters: there is no common shape. |
| **BLS Occupational Employment and Wage Statistics** | Pay for a career, nationally and by state and metro area | The files answer 403 to a script; the public API (api.bls.gov) answers | Belongs on careers, in a table keyed by O*NET/SOC code and area, not in the contract. Download the yearly file by hand, or page the API (registration lifts its daily limit). |
| **Census County Business Patterns** | Establishments by size class and employment by industry and county | Yes: zip per year, public domain | Context for an industry in a place; the same kind of table as the industry employment statistics. Joins on `county_fips`. |
| **QCEW by county and industry** (the files the adapter already reads, one per subsector) | People, establishments and pay for each of the 21 industries in each county | The files are the documented open-data ones, but see the note under the adapter | 21 times the rows of the county file, a large share withheld. `industry_county_stats` already takes them (`industry_code` a subsector). |

## Official statistics: the QCEW adapter

How many people work in an industry is not a fact about one company or plant,
so it does not go through the contract. Its path:

```
data.bls.gov (one CSV per industry, per year)
        │      scripts/ingest/qcew.mjs
data/industries/qcew-<year>.json
        │      scripts/build-industry-stats-sql.mjs   (+ data/industries/industries.json)
migrations/00NN_industry_stats.sql  (in scripts/migrate.mjs)   ──►   industry_profiles, industry_stats
```

**The adapter** (`scripts/ingest/qcew.mjs`) reads the Bureau of Labor
Statistics' Quarterly Census of Employment and Wages: open data, no key.
(Checked 2026-11-19: `data.bls.gov/robots.txt` disallows everything to every
robot, and `www.bls.gov` answered a script 403, so the Bureau's own page on
these files, which presents them as made for programs to read, could not be
read again to settle it. The 2025 county figures were therefore built with
`--from`, out of the file fetched on 2026-11-18, with no new request. Whether
the adapter may fetch by itself is the owner's call: until it is made,
download the files in a browser and use `--from`.)

- `node scripts/ingest/qcew.mjs` takes the latest complete year: it starts at
  last year and walks back, three years at most. `--year 2025` names the year.
  `--from <dir>` reads files already downloaded (`<dir>/<code>.csv`, with
  `31_33.csv` for manufacturing as a whole) instead of fetching them, and
  `--retrieved 2026-11-18` says which day that was. Behind a proxy, Node's
  fetch needs `NODE_USE_ENV_PROXY=1`.
- The file for manufacturing as a whole also holds every county, so the same
  run writes `data/industries/qcew-<year>-counties.json`: manufacturing as a
  whole in each county (`county` is the five-digit FIPS code), the same three
  figures, a withheld one `null`. Nothing by industry at county level yet.
  `--counties-only` writes only that file and needs only `31_33.csv`. It
  reaches the database through `scripts/build-geo-sql.mjs` (below).
- It reads one file per industry: the 21 subsectors listed in
  `data/industries/industries.json`, and `31-33` for manufacturing as a whole.
  From each it keeps the private-sector annual averages, all establishment
  sizes, for the nation (`US`) and for each state the app knows:
  `establishments`, `employment` and `avgAnnualPay` (dollars).
- A figure the Bureau withheld is `null`, never zero.
- A year is complete when the nation's figure is published and at least 50
  of the state rows (the states and the District of Columbia) are there. An
  industry with no file or no national row for that year stops the run.
- It writes `data/industries/qcew-<year>.json`: the source, the year and the
  day it was retrieved, then one row per line, so a later year's file diffs
  against this one. It touches no database.

**The builder** (`scripts/build-industry-stats-sql.mjs`) turns the industries
file and one year's statistics into one migration:

```bash
node scripts/build-industry-stats-sql.mjs data/industries/industries.json data/industries/qcew-<year>.json migrations/00NN_industry_stats.sql
```

- Each industry's name and sentence go into `industry_profiles`; the figures
  go into `industry_stats`, keyed by state, industry and year, with the
  source's name and address on every row.
- It refuses statistics for an industry that is not listed, a state that is
  not a two-letter code or `US`, and a file that names no year.
- The migration is safe to run again and deletes nothing. Another year is a
  new JSON file and a new generated migration, added to the list in
  `scripts/migrate.mjs`; the year before stays in the table.

`tests/unit/industries.unit.ts` checks the adapter's reading and the stored
file; `tests/api/industries.sh` checks the pages that read the tables.

## Geography and industry keys

A plant joins to public statistics through four keys on its row
(`factories`, migration 0044): `lat` and `lng` (its coordinates as numbers),
`county_fips`, `cbsa_code` (its metro area) and `naics` (a clean six-digit
2022 code). Behind them are four small reference tables.

```
census.gov (county list, metro delineation, NAICS 2022 and its concordances)
        │      scripts/geo/build-reference.mjs        downloads stay outside the repository
data/geo/counties.json, data/geo/metros.json,
data/industries/naics-2022.json, data/industries/naics-concordance.json
        │      scripts/build-geo-sql.mjs   (+ scripts/geo/keys-schema.sql, data/industries/qcew-<year>-counties.json)
migrations/0044_geo_keys.sql   ──►   counties, metros, naics, naics_concordance, industry_county_stats, the columns on factories

census.gov (county boundaries, 1:500,000; kept outside the repository)
        │      scripts/geo/assign-keys.mjs   against a database, outside the build
factories.county_fips, factories.cbsa_code   (and naics, brought up to date)
```

**The reference lists.** `node scripts/geo/build-reference.mjs --fetch`
downloads the Census Bureau's files into the system's temporary folder
(`--dir <folder>` names another; without `--fetch` it reads what is there) and
writes the four JSON files, each with its sources and the day they were
retrieved. What it keeps:

- `counties.json`: every county and county equivalent of the 50 states and
  the District of Columbia (3,144; Connecticut as its planning regions), with
  its metro area and a point inside it.
- `metros.json`: the metropolitan and micropolitan areas those counties are in.
- `naics-2022.json`: manufacturing only (31-33), from the sector down to the
  national industry, each code with its parent. The three-digit level is the
  product's 21 industries (a unit check holds the two together).
- `naics-concordance.json`: other forms of a code that mean exactly one 2022
  national industry: a shorter 2022 code with one industry under it, and a
  six-digit code of the 2017, 2012 or 2007 edition that went whole to one
  2022 industry. A code that was split is left out: nothing says which part
  a plant is.

**The migration** is generated: `node scripts/build-geo-sql.mjs --out
migrations/0044_geo_keys.sql` (a unit check fails when the file and the lists
disagree). It adds the tables and columns, loads the lists, loads one year of
county statistics, and brings every plant's `naics` up to date in one
statement. A later year of county statistics alone is `--stats-only
data/industries/qcew-<year>-counties.json --out migrations/00NN_....sql`.

**What keeps the keys right.**

- `lat` and `lng` are generated columns: the database computes them from the
  text `latitude` and `longitude` the app reads and writes, so no write path
  can leave them behind. Text that is not a plain number, or not a latitude
  or longitude, gives NULL.
- `naics` follows `primary_naics` by a trigger (`factories_keys`):
  `naics_2022(stored)` is the code itself when it is a 2022 national
  industry, else what the concordance says, else NULL. `primary_naics` is
  never changed.
- `county_fips` and `cbsa_code` are written by the script below. The same
  trigger clears them when a plant's coordinates change (unless the same
  statement sets them), so a plant that moved has no county rather than its
  old one until the next run.

**The county script.**

```bash
DATABASE_URL=... node scripts/geo/assign-keys.mjs --fetch            # says what it would write
DATABASE_URL=... node scripts/geo/assign-keys.mjs --apply            # writes
DATABASE_URL=... node scripts/geo/assign-keys.mjs --apply --remote --report keys.json   # a database not on this machine
```

- It reads every plant, finds the county its coordinates fall in (point in
  polygon against the Bureau's boundary file, with a grid so each point is
  tried against two or three counties, not 3,200: `scripts/geo/lib/locate.mjs`)
  and writes only the rows whose keys would change. A run after a run writes
  nothing; a plant added, moved or corrected since the last run is picked up.
  44,279 plants are located in under a second.
- Before anything is written the boundary file is checked against the county
  list: every listed county must be drawn, and must hold its own inside point.
- `--boundaries <zip>` names the file; otherwise it is looked for in the
  system's temporary folder and downloaded there with `--fetch`. It is never
  committed.
- A database that is not on this machine is refused without `--remote`.
  Without `--apply` nothing is written.
- A point in no county but within 2 km of one (`--near-km`) is given to the
  nearest: the boundaries are drawn at the shoreline, and a plant on a pier
  is still in its county. These are counted apart.
- Left without a county, and listed (`--report <file>` writes every one):
  coordinates that are not usable numbers; a point outside every county; a
  point in a county the product does not cover; and a point in a county of
  another state than the one the plant is filed under. In the last case one
  of the two is wrong, usually the state (a river town filed under the state
  across the river), and the list says how far the point is from the stored
  state. Correct the plant in Admin Tools; the next run places it.
- A plant filed under no state is placed by its coordinates alone and listed:
  its county says which state it is in.
- It also runs the `naics` statement, so a change to the reference tables
  reaches the plants, and lists the stored codes that are not one industry.

New and edited plants get their county on the next run, not at write time:
the boundaries are a 12 MB file that does not belong in the website's
function. Run the script after every load that adds or moves plants (it is
written to be a step of the intake runner) and after a batch of corrections.

`tests/unit/geo.unit.ts` checks the geometry (inside, outside, on a border,
holes, islands, Alaska across the 180th meridian, just offshore), the
readers, the lists, the roll-up and the migration; `tests/api/industries.sh`
checks the keys and the county's figures; `tests/api/admin.sh` checks the
quality table (`GET /api/admin/quality`) that counts how many plants have
each key.

## Reading a posting (`postings/read/`)

An employer's job posting is read by rules over the curated vocabulary in `data/` and nothing else: no network, no file after the vocabulary is loaded, no clock, no model. A run is cheap, repeatable and every match says what it matched on.

```js
import { loadVocabulary, readPosting } from './postings/read/index.mjs';
const vocab = loadVocabulary(root);               // once per run: careers, their names and paths, skills, tools
const reading = readPosting({ employer, title, location, department, text, country }, vocab);   // text: HTML or plain; country only where the feed has one
// { career: { title, how: 'title' | 'other name' | 'close', matched } | null,
//   level: { word, rank: 1..4 } | null, places: [{ city, state }],
//   skills: [{ name, on }], tools: [{ skill, tool, on }],
//   requirements: { yearsMin, yearsMax, education, certifications, clearance, citizenship, shift, employmentType },
//   pay: { min, max, period: 'hour' | 'year' } | null, unknown: [{ phrase }] }
```

`career` is null when the posting is not one of the careers, and then nothing else is read: four postings in five are refused on their title alone. 9,215 postings read in under four seconds on one core.

**What it knows, and where.** Careers, their former titles and other names: `data/careers/catalogue.json` (`title`, `was`) and `aliases.json`, less the names `aliases.json` takes back (`not`: "not a name of this career", whether it was an everyday name or a former title; the lists migration deletes the same name from `occupation_aliases`, so the file, the database and the reader agree). The words that make a title not ours whatever career it also names: `aliases.json`, `notOurs` (a one-line `why` and `words`; they load into no table, and `scripts/build-career-lists-sql.mjs --check` holds their shape and that no career is named with one). Paths: `data/careers/paths.json`. Skills, their other names and tools: `data/skills/catalogue.json`; groups: `taxonomy.json`; makes: `makes.json`. A name the reader should know is added there, never in the reader. What the reader holds itself is how English and postings work: level and shift words, job words ("technician", "engineer"), words that say nothing ("manufacturing", "process"), the fields that are not ours (software, finance), headings, state names, certificates, and a short list of three-letter codes that also mean something else.

**The career** (`title.mjs`, `career.mjs`, `decide.mjs`). A wrong career is worse than a missed posting.
- Before anything else, a title that holds a word of work that is never ours is turned away, whatever career's name stands beside the word: "Janitorial Maintenance Technician", "General Laborer - Sanitation", "Grounds Maintenance Technician", "Production Operator - Food Service", "Production Operator - Kill Floor". The words are data (`notOurs.words`, forty of them): the janitor's and the housekeeper's in their spellings (janitor, janitorial, custodian, custodial, housekeeper, housekeeping, house keeper, house keeping, porter), cleaning a food plant (sanitation, sanitor, sanitization, sanitizing, hygiene), the grounds (groundskeeper, groundskeeping, grounds keeper, grounds keeping, grounds maintenance, grounds and maintenance, grounds and building, landscaping, landscaper, landscape, lawn care, lawn maintenance), feeding people (cafeteria, canteen, catering, culinary, food service, foodservice, food prep, food preparation), and the work of the careers that left the catalogue under a general title (meat cutter, meat cutting, butcher, kill floor, slaughter, deboning). A word is looked for whole, anywhere in the title (in brackets, after a dash or a comma), a plural counting as its singular; a misspelling is not found, and cannot be listed. A posting's department is read for the same words once its title has been taken for a career: a "Production Operator" filed under Sanitation, or a "Maintenance Technician" under Custodial Services, is that department's work. A word that stands inside a phrase the list excepts (`notOurs.exceptIn`: "proving grounds") is that phrase's and is not counted, so a "Proving Grounds Maintenance Technician" is a maintenance technician. Left off on purpose, because factory work is titled with them: building and facilities ("Facilities Maintenance Technician" at a fab is a maintenance technician), cleaning, cleaner and clean ("Cleaning Room Operator" is a foundry's casting finisher; a cleanroom is a place; a parts cleaner runs a wash line), kitchen, bakery, deli, store and market (they stand in factories' and companies' names), lawn and harvest (mowers and harvesters are built), and grounds by itself. The list costs a posting now and then: a maker of food-service equipment that titles its jobs "... - Food Service Division" is turned away, the lesser harm.
- The title is cut into parts at dashes, commas, colons and brackets; level, shift, employment words, requisition codes and aircraft designations are set aside. A part that holds a job word is the job; the others are a site, a programme or a team.
- A part is a career when its words are a career's title or another name (`how: 'title' | 'other name'`); when a name ends it and the words before it leave it what it is, or a name opens it with a word or two after; when it is a name said backwards ("Technician, Composites"); with "technician" for "mechanic"; or with a skill's short name spelled out ("AFP Operator"). These are `'close'`.
- Refused on the title: managers, supervisors, directors, leads, interns, students, recruiters, buyers, planners; any title that names software, IT, data, security, sales, finance, EHS or construction; a word that changes the job before the name ("Field", "Service", "Supplier").
- A name that ends in no job word ("welding", "CNC", "quality assurance") is for search, not for titles. An initialism ("Assembly ME") counts only if the text spells the career out.
- A trade and its branch are told apart by a name in `data/`. The catalogue has Welder (stick, MIG, flux-cored and TIG, in all positions) and MIG Welder (one wire process on a production line): a "Production Welder" is the MIG Welder because `aliases.json` lists "production welder" under it (with "production MIG welder" and "MIG production welder"; "TIG production welder" is listed under TIG Welder), and before that name was there the title ended in "welder" and was read as the trade. Such a name is **a trade's general name** (`generalNameOf` in `career.mjs`: words that leave a trade what it is, "production", "certified", before the trade's own title, listed as another career's name), and it says the branch only while nothing else does. (1) A word of the title that, with the trade's word, is a name says the kind and is the reading, wherever it stands: "Production Welder - TIG", "(GTAW)", ", Aluminum TIG" and "Welder, Production (TIG)" are the TIG Welder, "Production Welder - Stick/Flux Core" and "- Pipe Shop" the Welder, "Production Welder, Aerospace" the Aerospace Welder. (2) It is no rival to a name inside the title that says the kind, and ends a title only after plain words: "Production Stick Welder", "Production Pipe Welder" and "Robotic Production Welder" are read by the trade, as they were before the name existed. (3) A text that asks for something only the whole trade does (one telling skill of the trade's path that the branch's path has not: TIG or stick welding, pipe) makes the posting the trade's, read as the trade's own title would be; a skill most careers share (a forklift) does not. John Deere's postings say "various welding processes" and stay the MIG Welder. Beyond that the reader does not choose between Welder, MIG Welder and TIG Welder from the processes a text names, but for the one case under "Two careers" where the text speaks for the branch alone.
- A one-word name ("operator", "mechanic") matches only alone or after a plain word ("Production"); machinist, welder and electrician stay themselves after anything. A title that opens with "Systems", "Process", "Product", "Design" takes no word before it: a "Fluid Systems Engineer" is not a systems engineer.
- **The text can refuse.** Another name made only of words any job could carry ("manufacturing specialist", "design engineer", "mechanic") needs two skills of the career's path in the text (three for an engineer); a former title needs one; an engineer's title with words around it needs one. A skill most careers share counts half. In a software department, or under a text full of software's words, two path skills are needed whatever the title.
- **Two careers.** Where the same words spell two careers ("Test Automation Engineer", "Assembler / Machine Operator", "Reliability Engineer" beside "Product Reliability Engineer"), the one whose path's skills the text names is taken, with at least two more than the other; where it is even the answer is null.

**Skills and tools** (`text.mjs`, `vocabulary.mjs`, `skills.mjs`).
- The text becomes lines, each knowing its part of the posting (duties, required, preferred, about, benefits, legal, physical); an unbroken paragraph is cut at its inline headings. Only lines that ask for something are read.
- A skill is found by its name or another name; by its name without its tail ("Torque Wrench Use" as "torque wrenches", "CNC Milling" as "CNC mills"); by a code ("GD&T", "5S"); and, only on the matched career's path or with a second tool of the same skill, by a tool. Words are compared whole, with plurals and -ing set aside, and written together or apart ("lock-out / tag out"). No term runs across a comma.
- Another name that is its skill's name with a telling word left out names a subject wider than the skill ("Injection Molding" for Injection Molding Machine Operation, "Electrical Design" for Electrical Controls Design, "Brazing" for Torch Brazing, "Machine Safety", "Compressed Air"; and one word in -ing the name does not have, "Indicating"). It is right for a person's search and too little in a posting, so it is the skill only with a neighbour: the skill on the career's path, another skill of its group named in the posting, or a tool of it, or a named tool of it. A name that leaves out only the doing ("3D CAD" for 3D CAD Modeling) or one side of an "and" ("Scripting" for Data Analysis and Scripting) is the skill. The rule reads the catalogue's own names; it holds no list.
- A short code needs a neighbour: two letters ("UT", "PT") a word of the same kind in the same line; three letters the skill's long form, its place on the career's path, another skill of its category, or a posting that names two other skills of the catalogue; the codes that are also something else ("SPI", "CIP", "DOE") another skill of their own group.
- A term several skills share ("PLC", "CAD", "FMEA") goes to the one the posting also names, else the one on the path, else the first of one group, else nowhere.
- A named tool (`data/tools/tools.json`) is read by its name and its other names, for each of its skills, and by the name of each make it was made from (`from`), for that make's skill only: "Siemens" beside a CNC control is Sinumerik, beside a PLC Siemens SIMATIC PLCs. It is written as its maker writes it and is not the employer's own name. It goes to its skill the posting names (the same line first), else to its one skill on the career's path, else nowhere; an everyday word or a few capitals ("Siemens", "NI") only beside its skill; and a plain English word ("Then", "Star", "Flow", "Brown", "Vega", "Atom") only on its skill's own line and never as the first word of a sentence. A reading says `tools: [{ skill, tool, on }]`, the tool by its name; migration 0103 restated the readings staged before it from makes to tools.
- `unknown` holds up to eight codes and names per posting that nothing matched, from requirement lines: the catalogue's next pass.

**Facts** (`facts.mjs`). Places from the location field in each feed's form ("Bastrop, TX", "US-TX-Austin", "United States-Utah-Salt Lake City", "City, Region, CC, postcode", a Workday site written "Auburn AL USA" or "Saint George UT US 1"); a part that only says there are more places ("Dallas, Multiple Locations, TX") is not the city; in every form, what stands where the town would and is none is no place: a building or a site of the employer's ("Fab 6", "Site", the word plant with whatever follows it: "Plant", "Plant 3", "Plant A", "Plant Fremont"), a way of working or a kind of site ("Hybrid", "Onsite", "Off-site", "Client Site", "Nationwide", "Telework", "Home Office", "HQ", "Factory", "Warehouse"), the country ("United States TX USA"), and a state's name, which is a town's only beside another state's two letters ("Delaware, OH", "US-OH-Delaware", "Indiana PA USA"); Plant City, Florida, the one town that begins with the word, is a town; a line of states' names alone ("Texas, Oklahoma", "Indiana, Ohio, Michigan", "USA - Texas - Oklahoma") is no place, and neither is Workday's "City, State, Country" with a state's name for the city ("Wyoming, Michigan, United States of America" is written as "Texas, Oklahoma, United States" is, and nothing in the line tells the town from the state: a board that names a site so has it written out on its line's `sites`), but for the two cities named as a state beside their own ("New York, New York", "Washington, District of Columbia"; the District in any spelling, "D.C." or "DC 20001", is DC); this costs every town named for a state written beside a state's full name: our data has factories in a town called Washington in twelve states, and "Washington, Missouri, United States" or "Washington, Pennsylvania, United States of America" is no place, so a board with such a site has it written out on its line's `sites` once a run lists it among the places named and not read; a city between two states is the first one's ("Arizona, Phoenix, Nevada" is Phoenix, Arizona), each state settled in the order it is written; a ZIP code after a state's letters is left off ("Dallas, TX 75201"); a Workday site whose town carries the employer's word for its business ("W Chester AEROSPACE OH US") is read as a town so named, which no factory is in, and waits for a person; a town alone ("Evendale") is no place, since it says no state (the registry's `sites` write such a site out before the reader sees it); the text only when the field is empty; remote and abroad are no place. A posting that carries a `country` other than the United States has no place whatever its location looks like ("Amsterdam, NH" is North Holland): an adapter passes the feed's country where it has one, and leaves it out where it has none. Years: the first requirement stated, a range as min and max. Education: the least that qualifies. Certificates by name (NADCAP is a company's, not a person's). Clearance by the level named. A U.S. citizen where citizenship is required; a U.S. person where the export rules are cited. Pay as dollars and a period; where a band is given per level the title's level picks it, and with no level the span.

**Measured.** `tests/fixtures/postings/gold.json` is 528 hand-labelled postings in reduced form: title, department, location, a few lines, the labels. 480 were drawn from employers' boards (half a naive word match would keep, half it would refuse): half was tuned on; half was not looked at until the reader was done. 48 were added to the tuning half on 2026-11-26: 20 titles of cleaning and food preparation work, turned away since those careers left the catalogue; 24 for the words that make a title not ours (20 that hold one beside a career's own name and are turned away though their lines name that career's skills, each of which the reader keeps with the list set aside; four that hold a word left off the list on purpose and are kept); and four "Production Welder" titles of John Deere's board, each a MIG Welder. Those 48 have lines written by hand (what such a posting asks for; no posting was fetched for them). `tests/unit/postings-read.unit.ts` holds the figures as a floor and names every trap. The labels are as they were written, but for two: the two "Production Welder" postings the sample already held (one in each half) were labelled Welder and are labelled MIG Welder since the decision that a production welder is the MIG welder (`relabelled` in the file). The floor was raised once after the vocabulary pass below, and for the tuning half by what the added postings add (their places, and the eight kept). On the fixture as it stands: of the held-out half's 240 postings 67 are kept, none with a wrong career and none that is plainly not ours, 13 of ours are refused where refusing is not accepted, and every place is read; of the tuning half's 288, 85 are kept, none wrong and none not ours, 7 of ours are refused, and 286 places are read. On the labelled lines of the held-out half, of the skills read 89 in 100 are ones the lines ask for, and of those they ask for 78 in 100 are read (96 and 85 on the tuning half). The held-out half was also read with its postings' whole texts when the vocabulary pass was done: no wrong career among 62 kept, nothing kept of 127 that are plainly not ours, and 11 of 84 of ours refused where refusing is not accepted (17 before the pass); those texts are not kept, so that reading is not repeated here.

**The vocabulary pass** (migrations 0056 to 0058). What the reader misses is mostly a name `data/` does not have, so a pass over the vocabulary is how recall rises: names from the postings' own titles and the words nothing matched (`unknown`), each added to the file that owns it, checked on all the saved postings (every posting a name newly keeps is read; a name that brings in a wrong one is dropped), and loaded by that file's builder as a new generated migration.
- Careers' other names, `data/careers/aliases.json`, `scripts/build-career-lists-sql.mjs`: a career's `aliases` are added; a career's `not` are names taken back from it, deleted from that career only. Each name added, removed or not added (it belongs to another career) is a line in `load_log` (load `career-lists`).
- Skills' other names, `data/skills/catalogue.json`, `scripts/build-skills-sql.mjs`: the migration restates the whole catalogue, so on a database that holds it already it adds the new names and nothing else. It says in `load_log` (load `skills-catalogue`) each name added, and with `look = true` anything a restated catalogue put back: a name stored for another skill, a skill it renamed, merged or removed, a description or tools line corrected by hand since.
- Makes, `data/skills/makes.json`, `scripts/history/build-makes-sql.mjs` (history since 0103 made them tools): a make is added to its skill; one already stored keeps its id and the marks people put on it. `load_log` (load `skill-makes`) has each make added and, with `look = true`, a spelling or an order the file put back. Since 0103 the makes are tools (`data/tools/tools.json`, `scripts/build-tools-sql.mjs`, load `tools`), and a name the reader should know is a tool's other name.
The catalogue's former skill names (`was`) are stored as other names and the reader does not read them: read whole they raise what is found and lower what is right (many are the short names of finer skills folded into broader ones). Promoting the good ones to `aliases` is the next pass.

**Known limits.** A title a career has no name for is refused: the list of names to add is the way to raise what is kept. A tool is read only by the names `tools.json` gives it: one it lacks ("Jama" for Jama Connect) is not read until it is added there as another name. A shortened name with no neighbour is not read even where it is right ("pressure testing" for Proof Pressure and Leak Testing).
