import { pgTable, uuid, text, integer, timestamp, pgEnum, index, uniqueIndex, primaryKey, varchar, jsonb, boolean, serial, smallint, doublePrecision, numeric, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
// The column types only the intake tables use (migration 0043), on a line of their own.
import { bigint, bigserial, date } from 'drizzle-orm/pg-core';

// ============================================
// ENUMS
// ============================================

export const importanceEnum = pgEnum('importance', [
  'required',
  'preferred',
  'nice_to_have',
]);

export const entityTypeEnum = pgEnum('entity_type', [
  'companies',
  'factories',
  'occupations',
  'skills',
  // A job that came from a source: one outside id names one job (migration 0054).
  'jobs',
]);

// ============================================
// COMPANIES
// ============================================

export const companies = pgTable(
  'companies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    // Aliases: alternate names, DBAs, abbreviations (e.g., ["SpaceX", "Space Exploration Technologies"])
    aliases: text('aliases').array(),
    // What the company makes, in a few words; shown on its page and filtered on.
    industry: text('industry'),
    description: text('description'),
    headquartersLat: text('headquarters_lat'),
    headquartersLng: text('headquarters_lng'),
    // Web domain (e.g. "ti.com"), used to show the company's logo.
    domain: text('domain'),
    // A curated employer: lists and the map put these first.
    featured: boolean('featured').default(false).notNull(),
    // Short name for the company's page (/companies/tesla); unique when set.
    slug: text('slug'),
    // Migration 0030. The company this one is part of (Bell is part of Textron), and where its headquarters are.
    parentCompanyId: uuid('parent_company_id'),
    headquartersCity: text('headquarters_city'),
    headquartersState: text('headquarters_state'),
    headquartersCountry: text('headquarters_country'),
    // Migration 0061. Which military service the company is (`navy`, `army`, `air-force`,
    // `marine-corps`: shared/military.ts); null for every other company. One company per service.
    service: text('service'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    nameIdx: uniqueIndex('companies_name_idx').on(table.name),
    serviceKey: uniqueIndex('companies_service_key').on(table.service).where(sql`${table.service} IS NOT NULL`),
    // Partial indexes, as migrations 0012 and 0014 made them.
    featuredIdx: index('companies_featured_idx').on(table.featured).where(sql`${table.featured}`),
    slugKey: uniqueIndex('companies_slug_key').on(table.slug).where(sql`${table.slug} IS NOT NULL`),
    industryIdx: index('companies_industry_idx').on(table.industry),
    nameTrgmIdx: index('companies_name_trgm_idx').using('gin', table.name.op('gin_trgm_ops')),
    industryTrgmIdx: index('companies_industry_trgm_idx').using('gin', table.industry.op('gin_trgm_ops')),
  })
);

// ============================================
// FACTORIES
// ============================================

export const factories = pgTable(
  'factories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').references(() => companies.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    specialization: text('specialization'),
    description: text('description'),
    latitude: text('latitude').notNull(),
    longitude: text('longitude').notNull(),
    address: text('address'),
    city: text('city'),
    state: text('state'),
    zipCode: varchar('zip_code', { length: 10 }),
    country: text('country'),
    workforceSize: integer('workforce_size'),
    openPositions: integer('open_positions'),
    // Industry classification: NAICS is a reference taxonomy, not primary UI
    primaryNaics: varchar('primary_naics', { length: 6 }),
    primaryNaicsDescription: text('primary_naics_description'),
    // Data provenance: how many sources attest this factory (denormalized for perf)
    sourceCount: integer('source_count').default(1).notNull(),
    // Pillar's match confidence at export time, 0-100
    confidence: integer('confidence').default(50).notNull(),
    // Migration 0030. workforceSize is the people working at the site; these say what
    // year that figure is for, where it is stated, and anything to know about it
    // ("includes contractors").
    workforceYear: smallint('workforce_year'),
    workforceSource: text('workforce_source'),
    workforceNote: text('workforce_note'),
    // One line on what is made there.
    products: text('products'),
    // The year production started.
    openedYear: smallint('opened_year'),
    // 'operating' | 'under construction'
    status: text('status').default('operating').notNull(),
    // The plant's facts were written from sources (a research file, or an admin), not only a facility list.
    curated: boolean('curated').default(false).notNull(),
    // Migration 0044: the keys that join a plant to public statistics.
    // The coordinates as numbers. The database computes them from the text
    // columns above (the ones the app reads and writes), so they cannot
    // disagree; null where the text is not a latitude or longitude.
    lat: doublePrecision('lat').generatedAlwaysAs(
      sql`CASE WHEN "latitude" ~ '^\\s*[-+]?([0-9]{1,3}(\\.[0-9]*)?|\\.[0-9]+)\\s*$' AND "latitude"::double precision BETWEEN -90 AND 90 THEN "latitude"::double precision END`
    ),
    lng: doublePrecision('lng').generatedAlwaysAs(
      sql`CASE WHEN "longitude" ~ '^\\s*[-+]?([0-9]{1,3}(\\.[0-9]*)?|\\.[0-9]+)\\s*$' AND "longitude"::double precision BETWEEN -180 AND 180 THEN "longitude"::double precision END`
    ),
    // The county the coordinates fall in and that county's metro area, written
    // by scripts/geo/assign-keys.mjs. Null until it has run for the row, and
    // again when the coordinates change (the factories_keys trigger).
    countyFips: text('county_fips').references(() => counties.fips),
    cbsaCode: text('cbsa_code').references(() => metros.code),
    // The 2022 national industry primaryNaics means, when it means exactly
    // one. Kept by the factories_keys trigger; primaryNaics stays as stored.
    naics: varchar('naics', { length: 6 }).references(() => naicsCodes.code),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    countyIdx: index('factories_county_idx').on(table.countyFips),
    cbsaIdx: index('factories_cbsa_idx').on(table.cbsaCode),
    naicsIdx: index('factories_naics_idx').on(table.naics),
    companyIdx: index('factories_company_idx').on(table.companyId),
    stateIdx: index('factories_state_idx').on(table.state),
    cityIdx: index('factories_city_idx').on(table.city),
    nameIdx: index('factories_name_idx').on(table.name),
    nameTrgmIdx: index('factories_name_trgm_idx').using('gin', table.name.op('gin_trgm_ops')),
    specializationIdx: index('factories_specialization_idx').on(table.specialization),
    specializationTrgmIdx: index('factories_specialization_trgm_idx').using('gin', table.specialization.op('gin_trgm_ops')),
    primaryNaicsIdx: index('factories_primary_naics_idx').on(table.primaryNaics),
  })
);

// ============================================
// OCCUPATIONS
// ============================================

export const occupations = pgTable(
  'occupations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    description: text('description'),
    onetCode: text('onet_code'),
    // Whether the career's path of staged skills has been reviewed by a person:
    // null (no path yet), 'draft' (written, not reviewed) or 'approved'.
    pathStatus: text('path_status'),
    // The career's home: the domain most of its work is in (a skill_domains slug).
    // Curated in data/careers/catalogue.json; a career added by hand may have none.
    homeDomain: text('home_domain').references(() => skillDomains.slug, { onUpdate: 'cascade', onDelete: 'set null' }),
    // Migration 0061. A military career belongs to a service (a company whose `service` is set):
    // null for a civilian career. With it go the service's code for the job ("HT", "15T"), the
    // system that code is in (`navy-rating`, `army-mos`, `afsc`) and the service's own title,
    // without the service in front. The words above the name and the tags are derived (shared/military.ts).
    serviceCompanyId: uuid('service_company_id').references(() => companies.id, { onDelete: 'restrict' }),
    code: text('code'),
    codeSystem: text('code_system'),
    officialTitle: text('official_title'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    titleIdx: uniqueIndex('occupations_title_idx').on(table.title),
    serviceIdx: index('occupations_service_idx').on(table.serviceCompanyId).where(sql`${table.serviceCompanyId} IS NOT NULL`),
    codeKey: uniqueIndex('occupations_code_key').on(table.codeSystem, table.code).where(sql`${table.code} IS NOT NULL`),
    onetIdx: index('occupations_onet_idx').on(table.onetCode),
    titleTrgmIdx: index('occupations_title_trgm_idx').using('gin', table.title.op('gin_trgm_ops')),
    homeDomainIdx: index('occupations_home_domain_idx').on(table.homeDomain),
  })
);

// A ladder, one step at a time: the first career leads to the second
// ("CNC Machine Operator" to "CNC Machinist"). `position` orders the careers
// one career leads to. No chain of links comes back to where it started:
// the catalogue's builder and every write check (server/lib/careers.ts).
export const occupationLinks = pgTable(
  'occupation_links',
  {
    fromOccupationId: uuid('from_occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    toOccupationId: uuid('to_occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.fromOccupationId, table.toOccupationId] }),
    toIdx: index('occupation_links_to_idx').on(table.toOccupationId),
  })
);

// ============================================
// SKILLS
// ============================================

export const skills = pgTable(
  'skills',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    // The name of the skill's domain, written by the taxonomy migration (0042).
    // Kept for a deployment that still reads it; nothing here does. A skill's
    // place is `groupSlug`.
    category: text('category'),
    // The skill group it is in, which fixes its domain (skill_groups).
    groupSlug: text('group_slug').references(() => skillGroups.slug, { onUpdate: 'cascade' }),
    // 1 Fundamentals, 2 Intermediate, 3 Specialization (shared/skillLevels.ts): one
    // level, the same in every career that uses the skill.
    level: smallint('level'),
    // Its place in its group as data/skills/taxonomy.json orders it; a skill
    // added by hand has none and sorts after the rest of its level.
    groupPosition: integer('group_position'),
    // What the skill is and what a person who has it can do.
    description: text('description'),
    // How it is usually learned or shown (on the job, a course, a named credential).
    howLearned: text('how_learned'),
    // The tools, machines or software it is done with: a short list.
    tools: text('tools').array(),
    // A parent skill, from the skill tree the product no longer shows. Merges
    // and cleanups keep it consistent, and GET /api/skills still returns it.
    parentSkillId: uuid('parent_skill_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    nameIdx: uniqueIndex('skills_name_idx').on(table.name),
    nameTrgmIdx: index('skills_name_trgm_idx').using('gin', table.name.op('gin_trgm_ops')),
    categoryIdx: index('skills_category_idx').on(table.category),
    parentIdx: index('skills_parent_idx').on(table.parentSkillId),
    groupIdx: index('skills_group_idx').on(table.groupSlug),
  })
);

// ============================================
// SKILL DOMAINS AND GROUPS (the taxonomy)
// ============================================
// Curated in data/skills/taxonomy.json and loaded by a generated migration
// (scripts/build-taxonomy-sql.mjs, 0042). A domain is a department a large
// manufacturer has; a group is a named set of skills inside one domain.
// `position` is the order they are shown in.

export const skillDomains = pgTable('skill_domains', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  position: integer('position').notNull(),
});

export const skillGroups = pgTable(
  'skill_groups',
  {
    slug: text('slug').primaryKey(),
    domainSlug: text('domain_slug')
      .notNull()
      .references(() => skillDomains.slug, { onUpdate: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    position: integer('position').notNull(),
  },
  (table) => ({
    domainIdx: index('skill_groups_domain_idx').on(table.domainSlug),
  })
);

// ============================================
// JUNCTION: FACTORY_OCCUPATIONS
// ============================================

export const factoryOccupations = pgTable(
  'factory_occupations',
  {
    factoryId: uuid('factory_id')
      .notNull()
      .references(() => factories.id, { onDelete: 'cascade' }),
    occupationId: uuid('occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    headcount: integer('headcount'),
    avgSalaryMin: integer('avg_salary_min'),
    avgSalaryMax: integer('avg_salary_max'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.factoryId, table.occupationId] }),
    factoryIdx: index('factory_occupations_factory_idx').on(table.factoryId),
    occupationIdx: index('factory_occupations_occupation_idx').on(
      table.occupationId
    ),
  })
);

// ============================================
// JUNCTION: OCCUPATION_SKILLS
// ============================================

export const occupationSkills = pgTable(
  'occupation_skills',
  {
    occupationId: uuid('occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    importance: importanceEnum('importance').default('required'),
    // Always the skill's level (skills.level). The database keeps it so: a
    // trigger sets it on every write to this table, and another moves it when
    // a skill's level changes (migration 0042). Whatever is written here is
    // replaced.
    stage: smallint('stage'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.occupationId, table.skillId] }),
    occupationIdx: index('occupation_skills_occupation_idx').on(
      table.occupationId
    ),
    skillIdx: index('occupation_skills_skill_idx').on(table.skillId),
  })
);

// ============================================
// ALIAS TABLES
// ============================================

export const occupationAliases = pgTable(
  'occupation_aliases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    aliasText: text('alias_text').notNull(),
    canonicalOccupationId: uuid('canonical_occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    aliasIdx: uniqueIndex('occupation_aliases_text_idx').on(table.aliasText),
  })
);

export const skillAliases = pgTable(
  'skill_aliases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    aliasText: text('alias_text').notNull(),
    canonicalSkillId: uuid('canonical_skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    aliasIdx: uniqueIndex('skill_aliases_text_idx').on(table.aliasText),
  })
);

/**
 * A tool: a product line a person would name on a résumé (Siemens NX, Mazak
 * machine tools, Fanuc CNC, J-STD-001), never a model or a release (migration
 * 0103, loaded from data/tools/tools.json). Its company is the company row
 * that makes it (`madeBy`), else the maker's name as text (`companyAs`). In
 * the database the slug and lower(name) are unique, and `kind` is one of
 * machine, control, robot, instrument, software, standard.
 */
export const tools = pgTable(
  'tools',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    madeBy: uuid('made_by').references(() => companies.id, { onDelete: 'set null' }),
    companyAs: text('company_as'),
    aliases: text('aliases').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    slugIdx: uniqueIndex('tools_slug_key').on(table.slug),
    // In the database the index is on lower(name).
    nameIdx: uniqueIndex('tools_name_idx').on(sql`lower(${table.name})`),
  })
);

/**
 * A skill's tools, in the order the skill shows them (migration 0103). (skill_id,
 * tool_id) is unique too: a person's marks, a job's tools and a company version's
 * tools name it, so each is only for a tool of that skill.
 */
export const toolSkills = pgTable(
  'tool_skills',
  {
    toolId: uuid('tool_id')
      .notNull()
      .references(() => tools.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.toolId, table.skillId] }),
    skillIdx: index('tool_skills_skill_idx').on(table.skillId, table.position),
  })
);

// ============================================
// EXTERNAL REFERENCES (Flexible Key-Value)
// Where a record came from. A plant from the EPA's registry has source
// 'EPA_ECHO' and the registry id as externalId. A curated company or plant has
// one row per source address: source 'CURATED', externalId the research file's
// name (or 'admin'), url the address; kept once per record (migration 0030).
// ============================================

export const externalReferences = pgTable(
  'external_references',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    entityType: entityTypeEnum('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    source: text('source').notNull(), // e.g., "O*NET", "NAICS", "BLS", "LinkedIn"
    externalId: text('external_id').notNull(), // e.g., "51-4011.00", "332911"
    url: text('url'), // Optional URL to the source
    createdAt: timestamp('created_at').defaultNow().notNull(),
    // Migration 0043. A source's id names one record of a kind: a second row
    // found carrying an id is marked a duplicate and stands outside that rule.
    // `runId` is the intake run that wrote the id, when one did.
    duplicate: boolean('duplicate').default(false).notNull(),
    runId: bigint('run_id', { mode: 'number' }),
  },
  (table) => ({
    // The crosswalk's rule and its lookup by (source, id). Rows with source 'CURATED' are citations, not ids.
    identityKey: uniqueIndex('external_refs_identity_key')
      .on(table.source, table.entityType, table.externalId)
      .where(sql`${table.source} <> 'CURATED' AND NOT ${table.duplicate}`),
    entityIdx: index('external_refs_entity_idx').on(table.entityType, table.entityId),
    sourceIdx: index('external_refs_source_idx').on(table.source),
    externalIdIdx: index('external_refs_external_id_idx').on(table.externalId),
  })
);

// ============================================
// COMPANY HEADCOUNT BY STATE (migration 0030)
// How many people a company employs in one state, when a source says so.
// ============================================

export const companyStateHeadcounts = pgTable(
  'company_state_headcounts',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    state: text('state').notNull(),
    people: integer('people').notNull(),
    year: smallint('year'),
    source: text('source'),
    note: text('note'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.companyId, table.state] }),
  })
);

// What a bulk load decided, one line per decision (migration 0030). Written by
// the migrations scripts/build-employers-sql.mjs generates; read in SQL.
export const loadLog = pgTable('load_log', {
  id: serial('id').primaryKey(),
  runAt: timestamp('run_at', { withTimezone: true }).defaultNow().notNull(),
  load: text('load').notNull(),
  kind: text('kind').notNull(),
  action: text('action').notNull(),
  look: boolean('look').default(false).notNull(),
  company: text('company'),
  plant: text('plant'),
  detail: text('detail'),
  metres: integer('metres'),
  // Migration 0043: an intake run's lines carry the run, the source's record, our record and the evidence.
  runId: bigint('run_id', { mode: 'number' }),
  sourceId: text('source_id'),
  entityId: uuid('entity_id'),
  evidence: jsonb('evidence'),
});

// A company's mark set by hand (migration 0069): the image as base64 text,
// served by GET /api/companies/:id/mark. `version` is part of its address.
export const companyMarks = pgTable('company_marks', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: text('data').notNull(),
  bytes: integer('bytes').notNull(),
  version: text('version').notNull(),
  setBy: uuid('set_by').references(() => users.id, { onDelete: 'set null' }),
  setAt: timestamp('set_at', { withTimezone: true }).defaultNow().notNull(),
});

// New industries (migration 0120): a short label an admin gives a company by hand, shared by every company it is
// given to. `name` is unique in any letter case (new_industries_name_key, on lower(name)); a label is deleted with
// its last link (the trigger company_new_industries_last). Rules of a name: shared/newIndustries.ts.
export const newIndustries = pgTable(
  'new_industries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    slugKey: uniqueIndex('new_industries_slug_key').on(table.slug),
  })
);

// Which company carries which label, in order: position 0 or 1 (one label at each, checked at the end of the
// transaction), so two at most a company, each once.
export const companyNewIndustries = pgTable(
  'company_new_industries',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    newIndustryId: uuid('new_industry_id')
      .notNull()
      .references(() => newIndustries.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.companyId, table.newIndustryId] }),
    labelIdx: index('company_new_industries_label_idx').on(table.newIndustryId),
  })
);

// ============================================
// INTAKE (migration 0043; scripts/ingest/README.md)
// Sources that come in outside the deploy: a source, its runs, what it said
// (staging), the review queue, what a run changed, where a plant's facts came
// from, and which record was merged into which. The runner
// (scripts/ingest/run.mjs) and the functions in the migration write them;
// the server reads them for Admin Tools and decides queue items.
// ============================================

export const intakeSources = pgTable('intake_sources', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  publisher: text('publisher'),
  url: text('url'),
  terms: text('terms'),
  howFetched: text('how_fetched'),
  kind: text('kind').default('factory').notNull(),
  // The name the source's ids are kept under in external_references.source.
  refSource: text('ref_source').notNull().unique(),
  // 'known' | 'all'; 'hold' | 'add'; 'empty' | 'ranked'
  scope: text('scope').default('known').notNull(),
  unmatched: text('unmatched').default('hold').notNull(),
  fill: text('fill').default('empty').notNull(),
  rank: smallint('rank').default(50).notNull(),
  ranks: jsonb('ranks').default({}).notNull(),
  // A source of jobs (kind 'job', migration 0054): the hiring system its board runs on, the
  // company as our data names it, and other companies whose plants the same board hires for.
  system: text('system'),
  company: text('company'),
  also: text('also').array(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const intakeRuns = pgTable(
  'intake_runs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    source: text('source')
      .notNull()
      .references(() => intakeSources.slug, { onDelete: 'cascade' }),
    // 'staging' | 'staged' | 'resolved' | 'applying' | 'applied' | 'undone' | 'failed'
    state: text('state').default('staging').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    input: text('input'),
    inputSha256: text('input_sha256'),
    inputBytes: bigint('input_bytes', { mode: 'number' }),
    counts: jsonb('counts').default({}).notNull(),
    timings: jsonb('timings').default({}).notNull(),
    startedBy: text('started_by'),
    note: text('note'),
  },
  (table) => ({
    sourceIdx: index('intake_runs_source_idx').on(table.source, table.id),
  })
);

export const intakeRecords = pgTable(
  'intake_records',
  {
    source: text('source')
      .notNull()
      .references(() => intakeSources.slug, { onDelete: 'cascade' }),
    sourceId: text('source_id').notNull(),
    // The run that first saw it, the run that last saw it new or changed, the run that found it gone.
    firstRunId: bigint('first_run_id', { mode: 'number' }).notNull(),
    changedRunId: bigint('changed_run_id', { mode: 'number' }).notNull(),
    goneRunId: bigint('gone_run_id', { mode: 'number' }),
    // As the source said it, and the adapter's reading of it in our words.
    payload: jsonb('payload').notNull(),
    facts: jsonb('facts').notNull(),
    hash: text('hash').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.source, table.sourceId] }),
    changedIdx: index('intake_records_changed_idx').on(table.changedRunId),
  })
);

// Which of our records each staged record is: a short row beside it, so
// resolving and applying never rewrite what the source said. The database's
// view intake_staged reads the two as one.
export const intakeLinks = pgTable(
  'intake_links',
  {
    source: text('source').notNull(),
    sourceId: text('source_id').notNull(),
    entityId: uuid('entity_id'),
    // 'id' | 'matched' | 'added' | 'review' | 'held' | 'new'
    resolution: text('resolution'),
    resolvedRunId: bigint('resolved_run_id', { mode: 'number' }),
    notIds: uuid('not_ids').array().default([]).notNull(),
    appliedHash: text('applied_hash'),
    appliedRunId: bigint('applied_run_id', { mode: 'number' }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.source, table.sourceId] }),
    entityIdx: index('intake_links_entity_idx').on(table.entityId).where(sql`${table.entityId} IS NOT NULL`),
  })
);

export const intakeLoad = pgTable(
  'intake_load',
  {
    runId: bigint('run_id', { mode: 'number' }).notNull(),
    seq: integer('seq').notNull(),
    sourceId: text('source_id').notNull(),
    payload: jsonb('payload').notNull(),
    facts: jsonb('facts').notNull(),
    hash: text('hash').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.runId, table.seq] }),
  })
);

export const recordMerges = pgTable(
  'record_merges',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    // 'company' | 'factory' | 'career' | 'skill'
    kind: text('kind').notNull(),
    fromId: uuid('from_id').notNull(),
    intoId: uuid('into_id').notNull(),
    fromName: text('from_name'),
    mergedAt: timestamp('merged_at', { withTimezone: true }).defaultNow().notNull(),
    // 'admin' | 'loader' | 'run'
    via: text('via').notNull(),
    runId: bigint('run_id', { mode: 'number' }),
    actorId: uuid('actor_id'),
    note: text('note'),
  },
  (table) => ({
    fromKey: uniqueIndex('record_merges_from_key').on(table.kind, table.fromId),
    intoIdx: index('record_merges_into_idx').on(table.kind, table.intoId),
  })
);

// Two plants an admin said are two plants (migration 0051): not offered as
// one again, by the cleanup or by Admin Tools. `aId` is the lower id.
export const plantsApart = pgTable(
  'plants_apart',
  {
    aId: uuid('a_id')
      .notNull()
      .references(() => factories.id, { onDelete: 'cascade' }),
    bId: uuid('b_id')
      .notNull()
      .references(() => factories.id, { onDelete: 'cascade' }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.aId, table.bId] }),
    bIdx: index('plants_apart_b_idx').on(table.bId),
  })
);

export const factSources = pgTable(
  'fact_sources',
  {
    factoryId: uuid('factory_id')
      .notNull()
      .references(() => factories.id, { onDelete: 'cascade' }),
    // 'industry' | 'address' | 'city' | 'zip' | 'coordinates' | 'headcount' | 'products' | 'opened' | 'status'
    fact: text('fact').notNull(),
    // An intake source's slug, 'admin', or 'curated'.
    source: text('source').notNull(),
    rank: smallint('rank').notNull(),
    asOf: date('as_of'),
    runId: bigint('run_id', { mode: 'number' }),
    sourceId: text('source_id'),
    setBy: uuid('set_by'),
    setAt: timestamp('set_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.factoryId, table.fact] }),
    runIdx: index('fact_sources_run_idx').on(table.runId).where(sql`${table.runId} IS NOT NULL`),
  })
);

export const intakeChanges = pgTable(
  'intake_changes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    runId: bigint('run_id', { mode: 'number' }).notNull(),
    reviewId: bigint('review_id', { mode: 'number' }),
    // 'fact' | 'id' | 'plant' | 'company'
    op: text('op').notNull(),
    entityId: uuid('entity_id').notNull(),
    fact: text('fact'),
    before: jsonb('before'),
    after: jsonb('after'),
    beforeSource: jsonb('before_source'),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
  },
  (table) => ({
    runIdx: index('intake_changes_run_idx').on(table.runId, table.id),
    entityIdx: index('intake_changes_entity_idx').on(table.entityId, table.id),
  })
);

export const intakeReview = pgTable(
  'intake_review',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    source: text('source').notNull(),
    sourceId: text('source_id').notNull(),
    runId: bigint('run_id', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    candidates: jsonb('candidates').default([]).notNull(),
    // 'waiting' | 'same' | 'different' | 'withdrawn'
    status: text('status').default('waiting').notNull(),
    entityId: uuid('entity_id'),
    skippedAt: timestamp('skipped_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    waitingKey: uniqueIndex('intake_review_waiting_key').on(table.source, table.sourceId).where(sql`${table.status} = 'waiting'`),
  })
);

// ============================================
// FACTORY_REVIEW (written by a script since removed, which the epa-echo intake replaced)
// A factory lands here when EPA has no NAICS for it, or only a
// non-manufacturing one. Resolution: 'keep' | 'quarantine' | 'not_a_factory'.
// There is no screen for it: rows are read and resolved in SQL.
// ============================================

export const factoryReview = pgTable('factory_review', {
  factoryId: uuid('factory_id').primaryKey().references(() => factories.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  naics: text('naics'),
  naicsAll: text('naics_all'),
  sicAll: text('sic_all'),
  epaName: text('epa_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at'),
  resolution: text('resolution'),
});

// Factories removed from the live table but kept for audit/restore.
export const factoriesQuarantine = pgTable('factories_quarantine', {
  id: uuid('id').primaryKey(),
  reason: text('reason').notNull(),
  quarantinedAt: timestamp('quarantined_at').defaultNow().notNull(),
  row: jsonb('row').notNull(),
  externalRefs: jsonb('external_refs'),
  occupationLinks: jsonb('occupation_links'),
});

// ============================================
// ACCOUNTS (migration 0010)
// A user is one account. Roles are relationships, not account types:
// an employer is a user with an active company membership; an admin has isAdmin.
// ============================================

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(), // stored lower-cased
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    isAdmin: boolean('is_admin').default(false).notNull(),
    homeZip: varchar('home_zip', { length: 10 }),
    about: text('about'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    // Migration 0024. Notice emails (applications, company access) can be turned off;
    // the *_seen_at columns are when the person last opened the page that shows that news.
    emailNotices: boolean('email_notices').default(true).notNull(),
    applicationsSeenAt: timestamp('applications_seen_at', { withTimezone: true }),
    applicantsSeenAt: timestamp('applicants_seen_at', { withTimezone: true }),
    accessSeenAt: timestamp('access_seen_at', { withTimezone: true }),
    // Migration 0025. When the person became an admin; the longest-standing admin is the first admin.
    adminSince: timestamp('admin_since', { withTimezone: true }),
    // Migration 0034. What the person said the account is for: 'work' or 'hire'; null when they have not said (server/lib/purpose.ts).
    purpose: text('purpose'),
    // Migration 0101. 'person', or 'agent': an account that signs in with a token (agentTokens) and only proposes.
    kind: text('kind').default('person').notNull(),
  },
  (table) => ({
    emailIdx: uniqueIndex('users_email_idx').on(table.email),
  })
);

// Migration 0101. A token an agent signs in with (Authorization: Bearer). Only its SHA-256 is stored;
// `lanes` are the kinds of change it may propose (server/lib/proposals.ts).
export const agentTokens = pgTable(
  'agent_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    label: text('label').notNull(),
    lanes: text('lanes').array().notNull().default(sql`'{}'::text[]`),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => ({
    hashIdx: uniqueIndex('agent_tokens_hash_idx').on(table.tokenHash),
    userIdx: index('agent_tokens_user_idx').on(table.userId),
  })
);

export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(), // sha256 of the cookie value
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
  },
  (table) => ({
    userIdx: index('sessions_user_idx').on(table.userId),
  })
);

export const companyMembers = pgTable(
  'company_members',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').default('member').notNull(), // 'owner' | 'member'
    status: text('status').default('requested').notNull(), // 'requested' | 'active' | 'declined'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    // Migration 0024: when an admin approved or declined the request, and who.
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.companyId, table.userId] }),
    userIdx: index('company_members_user_idx').on(table.userId),
  })
);

// ============================================
// JOBS AND APPLICATIONS (migration 0010)
// A job is one opening for one career (occupation) at one factory.
// ============================================

/** What a posting asks for, as facts: only the keys that were said. */
export interface JobRequirements {
  yearsMin?: number;
  yearsMax?: number;
  education?: string;
  certifications?: string[];
  clearance?: string;
  citizenship?: string;
}

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    serial: serial('serial').notNull(), // human-readable job number
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    factoryId: uuid('factory_id')
      .notNull()
      .references(() => factories.id, { onDelete: 'cascade' }),
    occupationId: uuid('occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    // Null only on a job from a source whose posting does not say.
    employmentType: text('employment_type').default('full-time'),
    shift: text('shift'),
    payMin: integer('pay_min'), // cents
    payMax: integer('pay_max'), // cents
    payPeriod: text('pay_period').default('hour').notNull(), // 'hour' | 'year'
    applyUrl: text('apply_url'), // set = apply on the company's own site
    status: text('status').default('open').notNull(), // 'draft' | 'open' | 'closed'
    closedReason: text('closed_reason'),
    postedAt: timestamp('posted_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    // Migration 0054. A job that came from an employer's public posting: the intake source it
    // came from and the posting's id there (both null on a job a member posted), the level its
    // posting's title states, what it asks for as facts ({ yearsMin, yearsMax, education, certifications,
    // clearance, citizenship }, only the keys that were said) and when the employer's site last
    // listed it. The runner keeps such a job in step with the site; it is not edited here.
    source: text('source'),
    sourceId: text('source_id'),
    levelWord: text('level_word'),
    levelRank: smallint('level_rank'),
    requirements: jsonb('requirements').$type<JobRequirements>(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    // True where the posting gives no date: postedAt is then the day it was first seen.
    undated: boolean('undated'),
    // Migration 0088. A job from a source is named for its career: `title` is the career's title,
    // with no level, held by the database (job_title and the trigger jobs_title_is_career). The
    // title its employer posted it under is kept here as it was collected, and follows the
    // posting: the Jobs search matches it, no route selects it and no screen shows it. Null on a
    // job a member posted, whose title is the one the company typed.
    postedAs: text('posted_as'),
  },
  (table) => ({
    serialIdx: uniqueIndex('jobs_serial_idx').on(table.serial),
    companyIdx: index('jobs_company_idx').on(table.companyId),
    factoryIdx: index('jobs_factory_idx').on(table.factoryId),
    occupationIdx: index('jobs_occupation_idx').on(table.occupationId),
    statusIdx: index('jobs_status_idx').on(table.status),
  })
);

export const jobSkills = pgTable(
  'job_skills',
  {
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    required: boolean('required').default(true).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.jobId, table.skillId] }),
    skillIdx: index('job_skills_skill_idx').on(table.skillId),
  })
);

// A tool a job's posting names, beside the skill it was read with (migration 0103).
// The database ties (skill_id, tool_id) to tool_skills.
export const jobTools = pgTable(
  'job_tools',
  {
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id').notNull(),
    toolId: uuid('tool_id').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.jobId, table.skillId, table.toolId] }),
    toolIdx: index('job_tools_tool_idx').on(table.toolId),
  })
);

// A place an employer's postings name where we list no plant of that employer (migration 0054):
// 'waiting' for a person, 'pointed' at a plant by an admin, or 'left'.
export const postingPlaces = pgTable(
  'posting_places',
  {
    source: text('source')
      .notNull()
      .references(() => intakeSources.slug, { onDelete: 'cascade' }),
    placeKey: text('place_key').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    status: text('status').default('waiting').notNull(),
    factoryId: uuid('factory_id'),
    runId: bigint('run_id', { mode: 'number' }),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.source, table.placeKey] }),
  })
);

// A posting whose text was read and which was not kept (migration 0054): remembered by its id and a hash of its
// line in the listing, so that its text is not asked for again while that line stands.
export const postingPasses = pgTable(
  'posting_passes',
  {
    source: text('source')
      .notNull()
      .references(() => intakeSources.slug, { onDelete: 'cascade' }),
    sourceId: text('source_id').notNull(),
    listing: text('listing').notNull(),
    readOn: date('read_on').notNull(),
    runId: bigint('run_id', { mode: 'number' }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.source, table.sourceId] }),
  })
);

export const applications = pgTable(
  'applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // applied | reviewing | interview | offer | hired | declined | withdrawn
    status: text('status').default('applied').notNull(),
    note: text('note'),
    employerNote: text('employer_note'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    statusChangedAt: timestamp('status_changed_at').defaultNow().notNull(),
  },
  (table) => ({
    jobUserIdx: uniqueIndex('applications_job_user_idx').on(table.jobId, table.userId),
    userIdx: index('applications_user_idx').on(table.userId),
  })
);

// ============================================
// A PERSON'S OWN SKILLS AND GOALS (migration 0010)
// ============================================

export const userSkills = pgTable(
  'user_skills',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    status: text('status').default('held').notNull(), // 'learning' | 'held'
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.skillId] }),
    skillIdx: index('user_skills_skill_idx').on(table.skillId),
  })
);

/**
 * The tools a person has run for a skill on their list (migration 0103). The
 * database ties each row to the person's holding of the skill, (user_id,
 * skill_id) in user_skills, and to a tool of that skill, (skill_id, tool_id)
 * in tool_skills, both ON DELETE CASCADE: taking the skill off the list takes
 * its tools with it, and a mark can only be for one of that skill's tools.
 */
export const userSkillTools = pgTable(
  'user_skill_tools',
  {
    userId: uuid('user_id').notNull(),
    skillId: uuid('skill_id').notNull(),
    toolId: uuid('tool_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.skillId, table.toolId] }),
    toolIdx: index('user_skill_tools_tool_idx').on(table.toolId),
  })
);

/**
 * A person's background (migration 0126): the roles they have held, each what they were
 * called, the career it is where there is one, the employer (a company we list, or its name
 * as written), the factory, the years, and the skills and tools it took (server/lib/experience.ts).
 */
export const userExperiences = pgTable(
  'user_experiences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    occupationId: uuid('occupation_id').references(() => occupations.id, { onDelete: 'set null' }),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'set null' }),
    employer: text('employer'),
    factoryId: uuid('factory_id').references(() => factories.id, { onDelete: 'set null' }),
    startedYear: integer('started_year'),
    endedYear: integer('ended_year'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index('user_experiences_user_idx').on(table.userId),
  })
);

export const userExperienceSkills = pgTable(
  'user_experience_skills',
  {
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => userExperiences.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
  },
  (table) => ({ pk: primaryKey({ columns: [table.experienceId, table.skillId] }) })
);

export const userExperienceTools = pgTable(
  'user_experience_tools',
  {
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => userExperiences.id, { onDelete: 'cascade' }),
    toolId: uuid('tool_id')
      .notNull()
      .references(() => tools.id, { onDelete: 'cascade' }),
  },
  (table) => ({ pk: primaryKey({ columns: [table.experienceId, table.toolId] }) })
);

export const userGoals = pgTable(
  'user_goals',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    occupationId: uuid('occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.occupationId] }),
    occupationIdx: index('user_goals_occupation_idx').on(table.occupationId),
  })
);

// ============================================
// A COMPANY'S VERSION OF A CAREER (migration 0053)
// How a career is done at one company, kept as changes against the standard
// (occupation_skills) and never as a copy of it: the skills it adds, the
// standard's skills it leaves out, and the tools it runs. Read and written
// through server/lib/versions.ts. Nothing here is ever written by a seed for
// a real company or by a migration.
// ============================================

// One version per company and career; one with no changes still says the
// company hires for the career. `origin` is where it came from: 'member',
// 'admin', or (a later round) 'source'. A row with no career and a `title` is the
// company's own role (migration 0123): every skill on it is the company's own.
export const companyCareers = pgTable(
  'company_careers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    // Null for the company's own role (migration 0123): a role that is no career of the catalogue, named by `title`.
    occupationId: uuid('occupation_id').references(() => occupations.id, { onDelete: 'cascade' }),
    title: text('title'),
    // When the company last published it (migration 0125); null for a draft, seen in Your company alone.
    publishedAt: timestamp('published_at', { withTimezone: true }),
    origin: text('origin').default('member').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyCareerKey: uniqueIndex('company_careers_company_career_key').on(table.companyId, table.occupationId),
    occupationIdx: index('company_careers_occupation_idx').on(table.occupationId),
  })
);

// Which of a company's roles each of its factories has, and how many people it needs in it (migration 0124): the
// company's own model of its workforce, seen by the company alone. A factory merged away takes its lines to the one
// kept (a trigger on factories); any other delete takes them with it.
export const companyRoleFactories = pgTable(
  'company_role_factories',
  {
    companyCareerId: uuid('company_career_id')
      .notNull()
      .references(() => companyCareers.id, { onDelete: 'cascade' }),
    factoryId: uuid('factory_id')
      .notNull()
      .references(() => factories.id, { onDelete: 'cascade' }),
    people: integer('people'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.companyCareerId, table.factoryId] }),
    factoryIdx: index('company_role_factories_factory_idx').on(table.factoryId),
  })
);

// A version's changes to the skills: `change` is 'added' or 'left_out'. A
// change that no longer applies (the standard dropped a skill that was left
// out, or took up one that was added) stays stored and is not read.
export const companyCareerSkills = pgTable(
  'company_career_skills',
  {
    companyCareerId: uuid('company_career_id')
      .notNull()
      .references(() => companyCareers.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    change: text('change').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.companyCareerId, table.skillId] }),
    skillIdx: index('company_career_skills_skill_idx').on(table.skillId),
  })
);

// The tools the company runs for a skill on the version's path (migration 0103). In
// the database (skill_id, tool_id) references tool_skills, ON UPDATE CASCADE ON
// DELETE CASCADE: only that skill's tools.
export const companyCareerTools = pgTable(
  'company_career_tools',
  {
    companyCareerId: uuid('company_career_id')
      .notNull()
      .references(() => companyCareers.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id').notNull(),
    toolId: uuid('tool_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.companyCareerId, table.skillId, table.toolId] }),
    toolIdx: index('company_career_tools_tool_idx').on(table.toolId),
  })
);

// ============================================
// INVITES (migration 0015)
// ============================================

// A one-time sign-up link for an email address. `role` is 'user' | 'employer'
// | 'admin'; an employer invite names its company. Only the token's sha256 is
// stored. Pending means not accepted and not expired; one pending per email.
export const invites = pgTable(
  'invites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(), // stored lower-cased
    role: text('role').notNull(), // 'user' | 'employer' | 'admin' (checked in SQL)
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    acceptedAt: timestamp('accepted_at'),
    acceptedBy: uuid('accepted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => ({
    pendingEmailIdx: uniqueIndex('invites_pending_email_idx')
      .on(table.email)
      .where(sql`${table.acceptedAt} IS NULL`),
  })
);

// ============================================
// PASSWORD RESETS (migration 0020)
// ============================================

// A one-time link an admin creates for a person who cannot sign in. Using it
// sets a new password and ends all of that person's sessions. Only the
// token's sha256 is stored. Usable means not used and not expired; a new link
// replaces the person's unused one.
export const passwordResets = pgTable(
  'password_resets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => ({
    userIdx: index('password_resets_user_idx').on(table.userId),
  })
);

// Careers typical of an industry (a NAICS manufacturing subsector, named as
// factories.primary_naics_description names it). Curated in
// data/careers/industries.json. It says what kind of work an industry has; it
// does not say that a given plant employs it (factory_occupations says that).
export const industryOccupations = pgTable(
  'industry_occupations',
  {
    industry: text('industry').notNull(),
    occupationId: uuid('occupation_id')
      .notNull()
      .references(() => occupations.id, { onDelete: 'cascade' }),
    // Order within the industry: its own careers first, then those found everywhere.
    rank: integer('rank').notNull(),
    // True for careers found in plants of every industry (maintenance, controls, quality).
    common: boolean('common').default(false).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.industry, table.occupationId] }),
    occupationIdx: index('industry_occupations_occupation_idx').on(table.occupationId),
  })
);

// ============================================
// NOTICES (migration 0024)
// ============================================

// The history of an application: one row when it is made, one for every stage
// the company moves it to, one when the applicant withdraws.
export const applicationEvents = pgTable(
  'application_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    // Who did it; null when that is not known or the person is gone.
    byUser: uuid('by_user').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => ({
    applicationIdx: index('application_events_application_idx').on(table.applicationId, table.at),
  })
);

// Keeps notice emails from flooding anyone: one row per thing being limited,
// with when its current window began and how many were sent in it
// (see server/lib/notices.ts).
export const noticeLog = pgTable('notice_log', {
  key: text('key').primaryKey(),
  windowStart: timestamp('window_start', { withTimezone: true }).defaultNow().notNull(),
  count: integer('count').default(1).notNull(),
  // Only so the row goes when the person or the job does.
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'cascade' }),
});

// ============================================
// COMPANY REQUESTS (migration 0026)
// ============================================

// A person asks for a company that is not in the data to be added, or a member
// asks for a missing plant of their company (`companyId` is then set). An
// admin answers it (see server/routes/companyRequests.ts).
export const companyRequests = pgTable(
  'company_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Set when the request is for a plant of a company already in the data.
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    website: text('website'),
    place: text('place').notNull(),
    status: text('status').default('requested').notNull(), // 'requested' | 'added' | 'declined'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    // The company the person was given access to when the request was met.
    addedCompanyId: uuid('added_company_id').references(() => companies.id, { onDelete: 'set null' }),
    // Migration 0110. The factory a request for a factory was answered "added" with.
    addedFactoryId: uuid('added_factory_id').references(() => factories.id, { onDelete: 'set null' }),
  },
  (table) => ({
    userIdx: index('company_requests_user_idx').on(table.userId),
    statusIdx: index('company_requests_status_idx').on(table.status),
    addedFactoryIdx: index('company_requests_added_factory_idx').on(table.addedFactoryId).where(sql`${table.addedFactoryId} IS NOT NULL`),
  })
);

// ============================================
// AUDIT LOG (migration 0025)
// ============================================

// One row for every change an admin makes. `kind` is what was changed
// ('company' | 'factory' | 'career' | 'skill' | 'person' | 'access' |
// 'invite') and `recordId` which one; both names are kept as text so a line
// still reads after the record or the admin is gone. `detail` holds a short
// before and after (see server/lib/audit.ts).
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull(),
    kind: text('kind').notNull(),
    recordId: uuid('record_id'),
    recordName: text('record_name').notNull(),
    action: text('action').notNull(),
    detail: jsonb('detail'),
  },
  (table) => ({
    atIdx: index('audit_log_at_idx').on(table.at),
    recordIdx: index('audit_log_record_idx').on(table.kind, table.recordId, table.at),
  })
);

// ============================================
// INDUSTRIES (migrations 0035, 0036)
// ============================================

// What each of the 21 manufacturing industries makes, in one sentence.
// Curated in data/industries/industries.json. `name` is the title a plant
// carries in factories.primary_naics_description; the page address (slug)
// lives with the list in shared/industry.ts.
export const industryProfiles = pgTable(
  'industry_profiles',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    summary: text('summary').notNull(),
  },
  (table) => ({
    nameKey: uniqueIndex('industry_profiles_name_key').on(table.name),
  })
);

// Official statistics by industry and place (scripts/ingest/qcew.mjs), one
// row per year. `state` is 'US' for the nation or a two-letter code;
// `industryCode` is a NAICS subsector, or '31-33' for manufacturing as a
// whole. A figure the source withheld is null, never zero.
export const industryStats = pgTable(
  'industry_stats',
  {
    state: text('state').notNull(),
    industryCode: text('industry_code').notNull(),
    year: integer('year').notNull(),
    establishments: integer('establishments'),
    employment: integer('employment'),
    avgAnnualPay: integer('avg_annual_pay'),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.state, table.industryCode, table.year] }),
    industryIdx: index('industry_stats_industry_idx').on(table.industryCode, table.year),
  })
);

// ============================================
// GEOGRAPHY AND INDUSTRY REFERENCE (migration 0044)
// ============================================

// Metropolitan and micropolitan areas (core based statistical areas).
// Reduced from the Census Bureau's delineation file into data/geo/metros.json.
export const metros = pgTable('metros', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  // 'metropolitan' | 'micropolitan'
  kind: text('kind').notNull(),
});

// Every county and county equivalent of the 50 states and the District of
// Columbia, by its five-digit FIPS code. data/geo/counties.json.
export const counties = pgTable(
  'counties',
  {
    fips: text('fips').primaryKey(),
    name: text('name').notNull(),
    state: text('state').notNull(),
    // The metro area the county belongs to; null for a county in none.
    cbsaCode: text('cbsa_code').references(() => metros.code),
  },
  (table) => ({
    stateIdx: index('counties_state_idx').on(table.state),
    cbsaIdx: index('counties_cbsa_idx').on(table.cbsaCode),
  })
);

// The 2022 NAICS codes for manufacturing: the sector ('31-33'), the 21
// subsectors the product calls industries, and every code under them down to
// the six-digit national industry. `parent` is the code one level up.
// data/industries/naics-2022.json.
export const naicsCodes = pgTable(
  'naics',
  {
    code: text('code').primaryKey(),
    title: text('title').notNull(),
    // 2 sector, 3 subsector, 4 industry group, 5 industry, 6 national industry.
    level: smallint('level').notNull(),
    parent: text('parent').references((): AnyPgColumn => naicsCodes.code),
  },
  (table) => ({
    parentIdx: index('naics_parent_idx').on(table.parent),
  })
);

// Other forms of a code that mean exactly one 2022 national industry: a
// shorter code with one industry under it ('only'), or a code of an earlier
// edition that went whole to one industry ('2017', '2012', '2007').
// data/industries/naics-concordance.json.
export const naicsConcordance = pgTable('naics_concordance', {
  fromCode: text('from_code').primaryKey(),
  code: text('code')
    .notNull()
    .references(() => naicsCodes.code),
  basis: text('basis').notNull(),
});

// Official statistics by industry and county, one row per year: the county
// sibling of industry_stats (scripts/ingest/qcew.mjs). `industryCode` is
// '31-33' for manufacturing as a whole. A figure the source withheld is null,
// never zero; a county with no row had nothing to count.
export const industryCountyStats = pgTable(
  'industry_county_stats',
  {
    countyFips: text('county_fips')
      .notNull()
      .references(() => counties.fips),
    industryCode: text('industry_code').notNull(),
    year: integer('year').notNull(),
    establishments: integer('establishments'),
    employment: integer('employment'),
    avgAnnualPay: integer('avg_annual_pay'),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.countyFips, table.industryCode, table.year] }),
  })
);

// Migration 0113. Who an industry hires and what they earn, from the Census
// Bureau's Quarterly Workforce Indicators (scripts/ingest/qwi.mjs), over four
// quarters (`quarters`, ending in `year`): for a state (`place` its code) or a
// metro area (`place` its CBSA code), by subsector. Hires and separations a
// quarter; average monthly earnings of stable workers and of stable new hires;
// the share of jobs held by people aged 55 and over, and of people aged 25 and
// over with a bachelor's degree or more. A figure not published is null.
export const industryHiringStats = pgTable(
  'industry_hiring_stats',
  {
    place: text('place').notNull(),
    // 'state' | 'metro'
    placeKind: text('place_kind').notNull(),
    industryCode: text('industry_code').notNull(),
    year: integer('year').notNull(),
    quarters: text('quarters').notNull(),
    jobs: integer('jobs'),
    hires: integer('hires'),
    separations: integer('separations'),
    monthlyEarnings: integer('monthly_earnings'),
    newHireMonthlyEarnings: integer('new_hire_monthly_earnings'),
    aged55Share: numeric('aged_55_share', { precision: 4, scale: 3 }),
    bachelorsShare: numeric('bachelors_share', { precision: 4, scale: 3 }),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.place, table.industryCode, table.year] }),
    industryIdx: index('industry_hiring_stats_industry_idx').on(table.industryCode, table.year),
  })
);

// Migration 0101. A change an agent (or an admin) proposes, for an admin to approve or reject
// (server/lib/proposals.ts). `change` is the exact body the admin's own write for the kind takes;
// `before` the record as it stood when proposed.
export const proposals = pgTable(
  'proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenId: uuid('token_id').references(() => agentTokens.id, { onDelete: 'set null' }),
    lane: text('lane').notNull(),
    kind: text('kind').notNull(),
    targetKind: text('target_kind'),
    targetId: uuid('target_id'),
    change: jsonb('change').notNull(),
    before: jsonb('before'),
    why: text('why').notNull(),
    evidence: jsonb('evidence'),
    status: text('status').default('open').notNull(), // open | approved | rejected | stale | withdrawn
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    reason: text('reason'),
    appliedAuditId: uuid('applied_audit_id').references(() => auditLog.id, { onDelete: 'set null' }),
  },
  (table) => ({
    statusIdx: index('proposals_status_idx').on(table.status, table.createdAt),
    authorIdx: index('proposals_author_idx').on(table.authorId, table.createdAt),
    targetIdx: index('proposals_target_idx').on(table.targetKind, table.targetId),
  })
);
