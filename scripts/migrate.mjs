// Applies the SQL migrations listed below, once each, and records them in
// `app_migrations`.
//
//   npm run db:migrate                 apply to the database DATABASE_URL names
//   node scripts/migrate.mjs --build   what `npm run build` runs first
//
// Inside a build it applies migrations only when the build is Vercel's
// production build (VERCEL_ENV=production), so a deploy and its schema changes
// ship together. A preview build, or a build on a developer's machine or in
// CI, never changes a database just because it can see one: there the schema
// is changed on purpose, with `npm run db:migrate`.
//
// - No DATABASE_URL: skips quietly.
// - A failing migration fails the build, so the previous deployment stays live.
// - Two runs at once (two builds, or a build and a person) take turns: each
//   migration is applied under a lock, and the second run finds it recorded.
// - Only files named here are run. Migrations 0000-0009 predate this runner
//   and are never re-run; `scripts/create-db.mjs` applies them when it builds
//   a database from nothing.
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { openDatabase } from './lib/db.mjs';

export const MIGRATIONS = ['0010_accounts_jobs.sql', '0011_austin_career_paths.sql', '0012_company_profile.sql', '0013_company_profiles.sql', '0014_company_slugs.sql', '0015_invites.sql', '0016_career_paths_2.sql', '0017_remove_safety_careers.sql', '0018_career_paths_3.sql', '0019_company_descriptions.sql', '0020_password_resets.sql', '0021_industry_careers.sql', '0022_data_cleanup.sql', '0023_remove_legacy.sql', '0024_email_notices.sql', '0025_admin_upkeep.sql', '0026_company_requests.sql', '0027_career_aliases.sql', '0028_indexes_and_checks.sql', '0029_remove_puerto_rico.sql', '0030_depth_and_provenance.sql', '0033_skills_catalogue.sql', '0034_account_purpose.sql', '0035_industries.sql', '0036_industry_stats.sql', '0037_company_domains.sql', '0038_remove_construction_materials.sql', '0039_restore_cement_plants.sql', '0040_texas_employers.sql', '0041_largest_plants.sql', '0042_skill_taxonomy.sql', '0043_intake.sql', '0044_geo_keys.sql', '0045_company_domains_2.sql', '0046_careers_catalogue.sql', '0047_career_lists.sql', '0048_skills_catalogue_2.sql', '0049_skill_taxonomy_2.sql', '0050_skill_makes.sql', '0051_plant_duplicates.sql', '0052_career_paths.sql', '0053_company_careers.sql', '0054_job_postings.sql',
  // The vocabulary pass for reading postings: careers' other names, skills' other names, makes.
  '0056_career_lists_2.sql', '0057_skills_catalogue_3.sql', '0058_skill_makes_2.sql',
  // Military careers. First the skills they need: 66 added to the catalogue, then placed in 11 new groups.
  '0059_skills_catalogue_4.sql', '0060_skill_taxonomy_3.sql',
  // What says a career belongs to a service (columns only), then the four services as companies.
  '0061_career_service.sql', '0062_military_employers.sql',
  // The military careers, then their paths, every one a draft.
  '0063_military_careers.sql', '0064_military_paths.sql',
  // The plants behind employers' postings: the plants we lacked and four employers we did not list (a research file),
  // rows filed under an employer that are another firm's, and the places postings name that are decided by the data.
  '0065_posting_employers.sql', '0066_rows_not_theirs.sql', '0067_posting_places.sql',
  // The domains in a new order, Safety last. No group or skill moves.
  '0068_skill_taxonomy_4.sql',

  // A company's mark set by hand (one table, no rows).
  '0069_company_marks.sql',
  // The trades of the industries the catalogue lacked: the skills, placed in their groups, and their makes;
  '0070_skills_catalogue_5.sql', '0071_skill_taxonomy_5.sql', '0072_skill_makes_3.sql',
  // then the careers, their industries and other names, and every career's path.
  '0073_careers_catalogue_2.sql', '0074_career_lists_3.sql', '0075_career_paths_2.sql',

  // Texas completed hub by hub: Austin and its ring, Houston and Beaumont, Dallas-Fort Worth, San Antonio
  // and the Valley, the rest of Texas (data/employers/texas-hubs.json).
  '0076_texas_hubs.sql',
  // The four services' descriptions, replaced where each is still the file's earlier one.
  '0077_military_employers_2.sql',
  // The military careers' paths again, with the skills the catalogue gained in 0070 (data/careers/military/paths.json).
  '0078_military_paths_2.sql',
  // The places postings name, decided by the data again (data/employers/places.json): GE Aerospace's Evendale, the
  // village its factory filed under Cincinnati stands in, pointed at that factory. Numbered 0081 because 0079 and 0080
  // were taken on other branches first (the list is ordered, not contiguous).
  '0081_posting_places_2.sql',
  // The Texas factories texas-hubs.json left waiting for a location, placed (data/employers/texas-hubs-2.json).
  '0082_texas_hubs_2.sql',
  // The skill groups re-cut to the Atlas's: seven new groups of skills already placed, 27 skills moved, 127 groups renamed.
  '0083_skill_taxonomy_6.sql',
  // Cleaning a plant and preparing food by hand leave the catalogue (Sanitation Technician, Meat Cutter, Slaughterer,
  // Baker), with their jobs and what the postings pipeline kept of them; then the lists and the paths without them.
  '0084_careers_catalogue_3.sql', '0085_career_lists_4.sql', '0086_career_paths_3.sql',
  // A job from a careers site is named by its career's title alone, held by the database; the title its employer posted it
  // under is kept beside it (jobs.posted_as), out of sight.
  '0088_job_names.sql',
  // Where new jobs are ported from (data/employers/boards.json, "states"): a column on a source of jobs, and the two
  // functions that decide a job keeping to it. It closes and deletes nothing. Numbered 0091 because 0083 to 0090 are
  // taken on other branches.
  '0091_new_jobs_in_scope.sql',
  // Six careers employers' postings title apart from the broad ones they stood under (Manufacturing Technician, RF
  // Engineer, Harness Design Engineer, Thermal Engineer, Supplier Quality Engineer, Flight Test Engineer), with their
  // industries, names and paths; welding titles that name a process go to its branch.
  '0092_careers_catalogue_4.sql', '0093_career_lists_5.sql', '0094_career_paths_4.sql',
  // The eight areas rebuilt in November 2026 from postings and curricula (welding, machining, controls, maintenance,
  // electrical, quality, test, engineering): 136 skills and ten groups, J-STD-001 Soldering folded into Through-Hole
  // Soldering and kept as a make, the makes the areas named; then 256 careers (34 created, eight renamed, eleven folded
  // into the career they go to as other names), their industries and names, and their paths.
  '0095_skills_catalogue_6.sql', '0096_skill_taxonomy_7.sql', '0097_skill_makes_4.sql',
  '0098_careers_catalogue_5.sql', '0099_career_lists_6.sql', '0100_career_paths_5.sql',
  // Agent accounts: an account of the kind 'agent', signed in by a token an admin makes, which writes nothing but
  // proposals for an admin to approve or reject.
  '0101_agents.sql',
  // Texas factories found through job postings at sites we lacked, placed (data/employers/texas-hubs-3.json).
  '0102_texas_hubs_3.sql',
  // Makes become tools (data/tools/tools.json): one record per product line, joined to its skills and its company;
  // every job's, company version's and person's make carried to its tool, and the makes tables dropped.
  '0103_tools.sql',

  // The points 0065, 0082 and 0102 took from sources whose answers may not be kept, put right (data/employers/points-replaced.json).
  '0104_points_replaced.sql',
  // Companies described as a whole in place of the one site a Texas research file described (data/companies/descriptions.json).
  '0105_company_descriptions.sql',
  // Four Texas factories employers' postings name, held under companies of their own that are the employers' (an old
  // name, a business bought), moved to the employer (data/employers/texas-hubs-4.json); then the 51 Texas places the
  // postings waited at, decided by the data (data/employers/places.json): 7 pointed at a factory, 44 left.
  '0106_texas_hubs_4.sql', '0107_posting_places_3.sql',
  // Eighteen factories filed under the state across a river or a line from their town's (found by assign-keys).
  '0108_factory_states.sql',
  // Company names the old legal-form rule cut ("Gra" for Graco, "Benjamin Moore &") given back (data/companies/names.json).
  '0109_company_names.sql',
  // A factory request answered "added" keeps the factory it was answered with.
  '0110_company_request_factory.sql',
  // Four Textron factories given their own codes (vehicles, ships), Arctic Cat moved to its own company (data/employers/textron-divisions.json).
  '0111_textron_divisions.sql',
  // Hires, separations, new hires' and stable workers' earnings, age and schooling by industry, for Texas and its four
  // focus areas' metros (data/industries/qwi-2025.json, the Census Bureau's Quarterly Workforce Indicators).
  '0113_industry_hiring.sql',
  // Texas factories that reported to the EPA's Toxics Release Inventory (2023, 2024) or Greenhouse Gas Reporting Program
  // (2023) and that we did not list, read one by one (data/employers/texas-epa-sites.json).
  '0114_texas_epa_sites.sql',
  // Factories filed under Freeport-McMoRan by the town of Freeport, and Phelps Dodge's El Paso refinery under Stellantis,
  // moved to their owners or merged into the row that is them (data/employers/freeport-corrections.json).
  '0115_freeport_corrections.sql',
  // The American Housing Corporation and its Austin factory, read from the company's own pages at the owner's request
  // (data/employers/american-housing.json).
  '0116_american_housing.sql',
  // American Housing's new factory at Southeast Crossing, 7400 Burleson Rd, under construction
  // (data/employers/american-housing-2.json).
  '0117_american_housing_2.sql',
  // Builders FirstSource's truss plants in El Paso and Fort Worth and Celestica's new Fort Worth factory, named by
  // their postings and not listed (data/employers/texas-hubs-5.json).
  '0118_texas_hubs_5.sql',
  // data/employers/places.json again, with the 29 Texas places employers' postings waited at on 2026-12-05: 14 pointed at
  // their factory (most of them 0118's), 15 offices, warehouses and customers' sites left.
  '0119_posting_places_4.sql',
  // New industries: labels an admin gives a company by hand, two at most, said in place of its tags
  // (new_industries, company_new_industries). The first: American Housing is Housing.
  '0120_new_industries.sql', '0121_skills_catalogue_7.sql', '0122_skill_taxonomy_8.sql',
  // A company's own role: a company_careers row with no career and a name of its own, seen in Your company alone.
  '0123_own_roles.sql',
  // Which of a company's roles each of its factories has, and how many people it needs in each: the company's alone.
  '0124_role_factories.sql',
  // A version of a career is a draft until the company publishes it; every version already public stays published.
  '0125_published_roles.sql',
  '0126_experience.sql',
  // The career paths again, after a review of every draft: 14 civilian paths and 14 military paths corrected
  // (data/careers/paths.json, data/careers/military/paths.json), every path still a draft for a person to approve.
  '0127_career_paths_6.sql', '0128_military_paths_3.sql'];

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// One fixed key for pg_advisory_xact_lock. It is taken inside each
// migration's own transaction and released when that ends, so it is safe
// behind a connection pooler (a session lock is not).
const LOCK_KEY = 4127001;

/**
 * Applies every listed migration the ledger does not have yet, in order.
 * `reapply` runs them all again whatever the ledger says: every migration is
 * written to be safe to repeat, and `scripts/create-db.mjs` relies on that to
 * lay the curated lists over freshly loaded sample data.
 */
export async function applyMigrations(sql, { reapply = false, log = console.log } = {}) {
  await sql`CREATE TABLE IF NOT EXISTS app_migrations (name text PRIMARY KEY, applied_at timestamp DEFAULT now() NOT NULL)`;
  const done = new Set((await sql`SELECT name FROM app_migrations`).map((r) => r.name));
  for (const name of MIGRATIONS) {
    if (done.has(name) && !reapply) continue;
    const text = await readFile(path.join(MIGRATIONS_DIR, name), 'utf8');
    const applied = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
      // Another run may have applied it while this one waited for the lock.
      const [recorded] = await tx`SELECT 1 FROM app_migrations WHERE name = ${name}`;
      if (recorded && !reapply) return false;
      await tx.unsafe(text);
      await tx`INSERT INTO app_migrations (name) VALUES (${name}) ON CONFLICT (name) DO NOTHING`;
      return true;
    });
    if (applied) log(`migrate: ${reapply && done.has(name) ? 'applied again' : 'applied'} ${name}`);
  }
}

/**
 * Whether a run started by `npm run build` should touch the database, and
 * why not when it should not.
 */
export function buildDecision(env, cwd) {
  if (env.VERCEL_ENV === 'production') return { run: true };
  if (env.VERCEL_ENV) {
    return { run: false, why: `this is a ${env.VERCEL_ENV} build, not production` };
  }
  // Vercel builds in /vercel/path0 and sets VERCEL=1. With no VERCEL_ENV
  // there is no telling production from preview. Every build migrated before
  // this rule existed, and shipping code without its schema is worse than
  // migrating from a preview, so it migrates and says how to narrow it.
  if (env.VERCEL || cwd.startsWith('/vercel/')) {
    return {
      run: true,
      why: 'this looks like a Vercel build but VERCEL_ENV is not set, so production cannot be told from preview. Migrating, as every build used to. Turn on "Automatically expose System Environment Variables" in the project settings to limit this to production',
    };
  }
  return { run: false, why: "this is not Vercel's production build" };
}

async function main() {
  const inBuild = process.argv.includes('--build');
  if (inBuild) {
    // Decided before looking for a database, so a build's log always says
    // which kind of build it took itself for.
    const decision = buildDecision(process.env, process.cwd());
    if (!decision.run) {
      console.log(`migrate: ${decision.why}, so the database is left alone. \`npm run db:migrate\` applies migrations on purpose.`);
      return;
    }
    if (decision.why) console.warn(`migrate: ${decision.why}.`);
    else console.log("migrate: this is Vercel's production build.");
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log('migrate: DATABASE_URL is not set, skipping.');
    return;
  }

  const sql = openDatabase(url, { max: 1, connect_timeout: 15, onnotice: () => {} });
  try {
    await applyMigrations(sql);
    console.log('migrate: database is up to date.');
  } catch (err) {
    console.error('migrate: FAILED', err);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// Run only when started as a script, not when create-db.mjs imports the list.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
