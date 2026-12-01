# Archangel

A workforce map of US manufacturing, live at [o-10.com](https://www.o-10.com).

People explore **Industries → Companies → Factories → Jobs → Careers → Skills** on a map and through pages for each. Every skill sits in a group inside a domain and has one level: Fundamentals, Intermediate or Specialization. A career's path is its skills laid out by those levels. All of the skills are drawn as one wheel, the Atlas of Manufacturing (`/atlas`): five rings from the twelve groups of Fundamentals at the centre out to the rim, with the same tree as a list beside it, and a career can be laid over it. Someone looking for work marks the skills they have, sees which careers are within reach, and applies to jobs. A company's people post jobs and read applicants. Admins look after accounts and data. The whole country is covered; Austin, TX is the first area being filled out in depth.

React, TypeScript, Vite and Tailwind in `client/`; Express and Drizzle in `server/`; PostgreSQL. `CLAUDE.md` describes how the code is laid out and the rules it follows.

## Run it locally

You need Node 20 or later (`.nvmrc`) and PostgreSQL 14 or later, with `psql` on the PATH.

1. Install and configure.

   ```bash
   npm ci
   cp .env.example .env.local     # then set DATABASE_URL and VITE_MAP_TOKEN
   ```

   Use a local database or your own Neon branch, never production's. Without a MapTiler key the map draws on a plain canvas. Mail is off unless its settings are given (see Email); nothing else needs them.

2. Create the database: an empty one, then its schema and sample data (companies, factories, careers and skills).

   ```bash
   set -a; source .env.local; set +a      # puts DATABASE_URL in this shell
   createdb archangel                      # the database DATABASE_URL names
   npm run db:create -- --sample
   ```

   `db:create` builds the schema from nothing: migrations 0000 to 0009 (they predate the migration runner), then the runner's. With `--sample` it then loads the sample data and applies the runner's migrations a second time, because the curated lists in them (career paths, company profiles, the careers typical of an industry, the skill taxonomy) match records by name. It refuses a database that already has tables, and `--sample` refuses one that is not on localhost. Without `--sample` you get the empty schema. `--sample` ends by giving the sample's made-up companies their versions of a few careers (`server/scripts/seed-versions.ts`), so the version page and the employer's editor have something to show; what a real company runs is only ever said by its own people, in the app.

3. Later, to bring the database up to date with new migrations: `npm run db:migrate`. A build does not do this for you (see Deploying).

4. Start it. The page is on http://localhost:5173 and the API on http://localhost:3000 (`WEB_PORT` and `PORT` change them).

   ```bash
   npm run dev
   ```

5. Make yourself an admin. Sign up in the app, then:

   ```bash
   node --env-file=.env.local scripts/make-admin.mjs you@example.com
   ```

   There is no admin key. This is how the first admin exists, here and in production (run it with production's `DATABASE_URL`); after that, admins make admins from Admin Tools → People.

## Checks

Four kinds. Run all of them before merging.

| Check | Command | What it covers |
|---|---|---|
| Static | `npm run typecheck` and `npm run lint` | Types; ESLint with no `any`; `.js` endings on server imports; colours from theme tokens only; the page's inline scripts against the Content-Security-Policy |
| Unit | `npm run test:unit` | The pure functions: pins packed and unpacked, names, industries and a company's industry, paging, LIKE escaping and reading rows, account purpose and View as, when a build migrates, the statistics adapter, the employer loader's generator, the skill taxonomy's check, the Atlas (where each group stands, the wheel's arithmetic, its address, its hues), and the words on screen (a factory is never called a plant). Also that the migration list is in order, and that the skills catalogue, the skill taxonomy, the company domains and the stored logos agree with what was generated from them |
| API | `bash tests/api/accounts.sh`, `jobs.sh`, `seeker.sh`, `admin.sh`, `agents.sh`, `email.sh`, `industries.sh`, `careers.sh`, `versions.sh`, `intake.sh`, `dupes.sh`, `postings.sh`, `military.sh`, `loader.sh`, `catalogue.sh`, `paths.sh` | Accounts, roles, invites, agents and what they propose, records, jobs, applications, reach, the industry pages, and the email and notices people get, end to end over HTTP, including every refusal; and the employer loader, research files in, companies and factories out |
| Pages | `npm run test:ui` | Playwright: the map, Explore and its tabs, the Atlas (the wheel and its list), the header, jobs, sign-in, settings signed out, each kind of record's page, the industry pages, search, the tools a seeker and an employer are each given, a read that gets no answer giving up, and an admin's change reaching the map's panel, on seven device sizes, with no sideways scroll and no crash |

The API suites are local only. They need the dev server running against a database with data in it, and `psql`, `curl` and `node` on the PATH; they create and remove their own accounts and records. `loader.sh`, `catalogue.sh` and `paths.sh` are the exceptions: they need only the database (`DB`), not the server. What the suites share (one request, a check, the refusal of an API that is not on this machine) is in `tests/api/lib.sh`. `military.sh` also holds the header search's rule for a military career, reach between a military and a civilian career, and Profile's "Start with what you have done" with its Undo.

```bash
API=http://localhost:3000/api DB="$DATABASE_URL" bash tests/api/accounts.sh
```

`email.sh` also needs the API to be capturing mail: start it with `EMAIL_OUTBOX=<file>` and give the script the same file as `OUTBOX`, and the same `APP_URL` if the API was given one. `seeker.sh` takes `OUTBOX` too, and skips its email check without it.

`npm run test:ui` uses the dev server that is running (`BASE_URL` points it at another copy); `npm run test:ui:install` fetches the browser once.

CI (`.github/workflows/ci.yml`) runs the static checks in one job and everything else in another, which is one script you can run yourself. Given an empty database on this machine it runs the unit checks, builds the schema from nothing, loads the sample data, builds the app, starts the API and the built page, and runs the seven suites in `tests/api/` and the device suite:

```bash
createdb archangel_ci
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/archangel_ci bash scripts/ci-local.sh
```

A new dependency is proven with a clean install: `npm ci` in a fresh copy of the tree, then `npm run build`. Vercel installs from the lockfile only.

## How data gets in

There is no upload screen. Data arrives five ways. The scripts are in two folders: `server/scripts/*.ts` run under tsx and may import from `server/` and `shared/`; `scripts/*.mjs` are plain Node, import nothing from either, and run without a build (`migrate.mjs` runs inside Vercel's build).

- **Factories and their companies, in bulk**, from the Pillar database (facilities matched across public sources). `server/scripts/import-pillar-bulk.ts` reads Pillar and writes here: it skips facilities already imported (by EPA registry id), reuses a company that exists under the same normalised name or alias, and can be run again safely.

  ```bash
  DATABASE_URL=postgresql://...          # this app's database (the destination)
  PILLAR_DATABASE_URL=postgresql://...   # Pillar (the source)
  IMPORT_LIMIT=50000                     # most rows to pull (default 50000)
  IMPORT_MIN_CONFIDENCE=60               # lowest match confidence to accept (default 60)
  npx tsx server/scripts/import-pillar-bulk.ts
  ```

  Missing industry codes are filled from the EPA's ECHO Exporter by the intake runner's `epa-echo` source, below.

- **Factories listed twice** are merged by migration 0051 where it is certain (one factory and one company) and listed in Admin Tools, Review, where it is not. Before it ships, and after any change to its rules, rehearse it on a copy of production: `node scripts/build-duplicates-sql.mjs --rehearse --out rehearsal.sql`, run the file on one connection, read the summary and the lines marked for a look. It undoes itself.

- **Large public sources**, through the intake runner, outside the deploy: `scripts/ingest/run.mjs` stages what a source says, decides which factory each record is (by the source's own id first), writes ids and facts by rank, and can take a run back. A rehearsal does the whole run in a transaction that is rolled back and prints what it would do.

  ```bash
  node scripts/ingest/run.mjs list
  node scripts/ingest/run.mjs fetch epa-echo                 # one open download from the EPA
  node scripts/ingest/run.mjs rehearse epa-echo <file>       # writes nothing
  node scripts/ingest/run.mjs load epa-echo <file>           # stage, resolve, apply
  node scripts/ingest/run.mjs undo epa-echo <run>
  ```

  On production it is run by hand from GitHub: add the repository secret `INGEST_DATABASE_URL` (Settings, Secrets and variables, Actions) with the production connection string, then Actions, Ingest, Run workflow, with the source and the mode (`rehearse`, then `apply`; `undo` with the run's number). The report is the run's artifact. Matches a run was not sure of wait in Admin Tools, Review. After a load that adds or moves factories, run the same workflow with the source `counties` (`scripts/geo/assign-keys.mjs`: each factory's county and metro area from its coordinates; `rehearse` says what it would write, `apply` writes). `scripts/ingest/README.md` has the design and the adapter's contract.

- **Open jobs, from employers' own public postings**, every day. `data/employers/boards.json` has one line per employer (the company as our data names it, the hiring system, its board), and for an employer left out, why. The runner reads each board politely (the site's robots file first, one user agent that says what it is, a pace, and a full stop at the first refusal), keeps only postings whose title is one of our careers, reads each for its level, place, skills, tools, requirements and pay, and writes it as a job at the factory it names. It stores facts and the link to apply at, never the posting's text.

  ```bash
  node scripts/ingest/run.mjs postings --check                 # the registry is usable
  node scripts/ingest/run.mjs postings --rehearse              # reads every board, changes nothing, says what it would do
  node scripts/ingest/run.mjs postings --only spacex,anduril   # some employers, by their slug in the registry
  ```

  On production it runs by itself: `.github/workflows/postings.yml`, daily at 09:23 UTC, and by hand from Actions, Postings, Run workflow (`apply`, `rehearse`, or `undo` with a run's number). It needs the same repository secret as the Ingest workflow, `INGEST_DATABASE_URL`; until that is set the run says so and ends green. A run ends with its requests by platform, which boards were listed in full, which were cut short and why, and what the day's budget did not reach; the report is the run's artifact, and Admin Tools, Activity shows each employer's latest run, and Review the places postings name where we list no factory of that employer (point one at a factory, or leave it). Adding an employer is a line in `boards.json`. `scripts/ingest/README.md`, "Employers' job postings", has the design; `tests/api/postings.sh` runs the whole of it over made-up boards served on this machine (it needs port 5999, or `FEEDS_PORT`).

- **Researched employers and factories**, with their sources: how many people work at a factory, what it makes, when it opened, which company a company is part of. Research files in `data/employers/` (and our corrections to them, in `corrections.json`) are turned into one migration by `scripts/build-employers-sql.mjs`. The loader decides in SQL, when the migration is applied, which company and which factory each entry already is, and writes every decision to `load_log`. A new file is checked, then rehearsed on a copy of production, before its migration is generated:

  ```bash
  node scripts/build-employers-sql.mjs --check data/employers/*.json
  node scripts/build-employers-sql.mjs --rehearse --out rehearsal.sql data/employers/<file>.json
  node scripts/build-employers-sql.mjs --out migrations/00NN_<name>.sql data/employers/<file>.json
  ```

  `scripts/ingest/README.md` has the shape a file must have, the corrections, the loader's rules and the steps, and how a rehearsal is run (all at once on one connection; it undoes itself). Construction materials (ready-mix and other concrete products, asphalt paving mixtures) and Puerto Rico are not loaded.

- **Curated lists**, as generated migrations. Each is edited as JSON; a `scripts/build-*-sql.mjs` script turns the file into one idempotent SQL migration, which is added to the list in `scripts/migrate.mjs` and so ships with the next deploy:

  | List | File | Script |
  |---|---|---|
  | Career paths | `data/careers/paths.json` | `build-career-paths-sql.mjs` |
  | Web domains for more companies | `data/companies/domains.json`, `data/companies/domains-2.json` | `build-domains-sql.mjs` |
  | Careers, their home domains and ladders | `data/careers/catalogue.json` | `build-careers-sql.mjs` |
  | Careers typical of each industry, and everyday names for careers | `data/careers/industries.json`, `data/careers/aliases.json` | `build-career-lists-sql.mjs` |
  | The skills catalogue | `data/skills/catalogue.json` | `build-skills-sql.mjs` |
  | The skill taxonomy: domains, groups, each skill's group and level | `data/skills/taxonomy.json` | `build-taxonomy-sql.mjs` |
  | Military services, careers and paths | `data/careers/military/*.json` | `build-military-sql.mjs` |

  ```bash
  node scripts/build-career-paths-sql.mjs --check
  node scripts/build-career-paths-sql.mjs data/careers/paths.json data/careers/catalogue.json data/skills/catalogue.json data/skills/taxonomy.json migrations/00NN_career_paths.sql   # never changes a path a person approved
  node scripts/build-military-sql.mjs --check                               # the military employers, careers and paths; --report prints each career's reach
  node scripts/build-military-sql.mjs employers|careers|paths migrations/00NN_….sql
  ```

  Builders whose migrations are all applied and whose lists will not change again are kept in `scripts/history/`, with the lists only they read in `data/history/`: the first career paths (`build-paths-sql.mjs`, `data/history/paths/`, 0011, 0016, 0018), the company profiles and descriptions (`build-company-profiles-sql.mjs`, `build-company-descriptions-sql.mjs`, from `data/companies/profiles.json`, which `scripts/fetch-logos.mjs` still reads: 0013, 0019), the cleanup of November 2026 (`build-cleanup-sql.mjs`, `data/history/cleanup/`, 0022) and the makes of the skills (`build-makes-sql.mjs`, from `data/skills/makes.json`, which the tools' builder still checks `from` against: 0050, 0058, 0072, 0097). Run from the repository's root as before (`node scripts/history/build-makes-sql.mjs`).

  The path, profile and domain migrations match records by exact name, create no companies or careers, and never overwrite a value set by hand or a path a person has approved. A migration that has been applied is not edited: a later change is a change to the JSON and a new generated migration.

  The skill taxonomy puts every skill of the catalogue in one group, every group in one domain, and gives every skill one level (1 Fundamentals, 2 Intermediate, 3 Specialization). Edit `data/skills/taxonomy.json`, check it, then regenerate its migration:

  ```bash
  node scripts/build-taxonomy-sql.mjs --check    # validates the file against the catalogue; writes nothing
  node scripts/build-taxonomy-sql.mjs data/skills/taxonomy.json data/skills/catalogue.json migrations/00NN_skill_taxonomy.sql   # a new file once the latest (0083 today) has been applied
  ```

  The check fails unless every skill of the catalogue is placed exactly once, in a group of 2 to 12 skills, at a level of 1, 2 or 3. When it is applied the migration stops, changing nothing, if the skills in the database are not exactly the ones the file places: a skill an admin has added, renamed, merged or deleted is first brought into the catalogue and the taxonomy. A taxonomy change after 0042 has reached production is a new numbered migration: give the builder its output as the third argument, add the file to the list in `scripts/migrate.mjs`, and point `tests/unit/taxonomy.unit.ts` at it.

  Where each group stands on the Atlas is a second file over the same groups, `data/skills/atlas.json`: the twelve core groups at the centre, the fields, and for every other group its ring, the group it is built on and its field. Only the page reads it (through `shared/atlas.ts`), so it has no migration: edit the file and run `npm run test:unit`, which fails unless every group of the taxonomy is placed exactly once (`tests/unit/atlas-data.unit.ts`). A group added to the taxonomy is placed there in the same change; a change to the core also needs the group's two hue tokens and its `[data-core]` line in `client/src/styles/globals.css`.

  The catalogue's builder restates the whole catalogue in a new migration (`node scripts/build-skills-sql.mjs data/skills/catalogue.json migrations/00NN_skills_catalogue.sql`), and the taxonomy's migration must follow it in `scripts/migrate.mjs`, unless the pass adds, merges, renames and removes no skill (0057 added other names only). The careers' lists, the skills catalogue and the tools each write what a run did to `load_log`: read the `look = true` lines of a rehearsal before a deploy. A skill's tools (the product lines it is run on: one record each, with its kind, its company and its skills) are in `data/tools/tools.json`: `node scripts/build-tools-sql.mjs --check`, then `node scripts/build-tools-sql.mjs data/tools/tools.json data/skills/makes.json data/skills/catalogue.json migrations/00NN_tools.sql`. `data/skills/makes.json` and its builder (`scripts/history/build-makes-sql.mjs`) are the history the tools were made from (each tool's `from`).

  ```bash
  node scripts/build-taxonomy-sql.mjs data/skills/taxonomy.json data/skills/catalogue.json migrations/00NN_skill_taxonomy.sql
  ```

- **Industries and their official statistics.** The 21 industries and a sentence for each are in `data/industries/industries.json`. People employed, establishments and average pay, for the nation and each state, come from the Bureau of Labor Statistics' QCEW: `scripts/ingest/qcew.mjs` downloads a year and writes `data/industries/qcew-<year>.json`, and `scripts/build-industry-stats-sql.mjs` turns both files into a migration. Another year is a new JSON file and a new migration.

  ```bash
  node scripts/ingest/qcew.mjs --year 2025
  node scripts/build-industry-stats-sql.mjs data/industries/industries.json data/industries/qcew-2025.json migrations/00NN_industry_stats.sql
  ```

- **One record at a time**, by an admin: Admin Tools → Add adds a company (with its first factory, from an address the form looks up), a factory, a career or a skill (into a group, at a level); Admin Tools → Records finds one to correct. The record's editor sets a company's website, its mark (an uploaded image, or the automatic one), featured flag, description, parent and headquarters, and a factory's address, people, products and opening year; draft career paths are approved from Admin Tools → Review.

## Logos

A company's logo is found from its website domain (`companies.domain`). The marks are stored in `client/public/logos/` and listed in `client/src/lib/logos.json`, so the page shows them from this site, and shows the lettermark, with no request, for a domain known to have no usable mark. Only a domain that is not in the list (one an admin has just set) is looked up from Google's favicon service. After adding domains to `data/companies/profiles.json`, `data/companies/domains.json`, `data/careers/military/employers.json` or `data/employers/`:

```bash
node scripts/fetch-logos.mjs --sheet /tmp/new-logos.html     # needs curl and ImageMagick
```

It tries the company's own site, then Wikimedia, then the icon services, says what it is in every request, and leaves a site that refuses alone. Unattended, it leaves a mark wider than 2 to 1 on the letter. To decide one by hand: `node scripts/fetch-logos.mjs --look a.com --into <folder> --sheet look.html` shows every mark on offer (`--quick` skips Wikimedia); keep one with `--place`, or cut the symbol out of a logo and place that. `--show a.com,b.com --sheet out.html` shows what is stored. Open the sheet and look at every new mark before committing. Refuse a wrong one with `--none <domain> --note "why"`, or place one by hand with `--place <domain>=<file> --note "where it is from"`; both are kept in `data/companies/logo-decisions.json`, and no later run undoes them.

## Deploying

Vercel builds the `main` branch. The build command is `npm run build`. On Vercel's production build (`VERCEL_ENV=production`) it first applies any migration not yet recorded (`scripts/migrate.mjs`), then type-checks and builds the page. A failing migration fails the build, and the previous deployment stays live. Any other build (a preview, your machine, CI) leaves the database alone even when it can see one; there, `npm run db:migrate` applies migrations on purpose. The API is one serverless function (`api/index.ts`) serving the same Express app as local development; `vercel.json` routes `/api/*` to it and sets cache lifetimes.

Production needs two settings: `DATABASE_URL` and `VITE_MAP_TOKEN`. To send mail it needs three more (see Email).

`vercel.json` also sets the security headers, among them the page's Content-Security-Policy. It names everything the page loads: this site, MapTiler, the favicon service. A new outside host has to be added there or the browser will refuse it. The two inline scripts in `client/index.html` are allowed by their hash; `npm run lint` fails when a script and the policy disagree, and prints the hashes to use.

A migration that removes something is applied before the new code is live, so for the minute or two a build takes the previous deployment runs against the new schema. Remove the code that reads a table in one deploy and the table in the next when that matters.

## Email

Mail is on when `RESEND_API_KEY` and `EMAIL_FROM` are both set (Resend's HTTP API; `EMAIL_FROM` is the sender). `APP_URL` is the address every link in an email starts from; without it links start at `https://www.o-10.com`. With mail off nothing is sent, the app works as before, and an admin passes invite and password reset links on by hand.

Outside production, `EMAIL_OUTBOX=<file>` captures each email as one line of JSON in that file instead of sending it, and counts as on. That is how `tests/api/email.sh` and `scripts/ci-local.sh` read what would have been sent.
