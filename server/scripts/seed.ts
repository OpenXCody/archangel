import '../loadEnv.js';
import { sql } from 'drizzle-orm';
import { assertSafeToWipe } from '../lib/wipeGuard.js';
import { db } from '../db/index.js';
import { rowsOf } from '../lib/rows.js';
import {
  companies,
  factories,
  occupations,
  occupationLinks,
  occupationAliases,
  skills,
  skillAliases,
  factoryOccupations,
  occupationSkills,
} from '../db/schema.js';
import { FICTIONAL_COMPANIES, REAL_COMPANIES, MAJOR_COMPANIES, MID_TIER_COMPANIES } from './seed-data/companies.js';
import { readCatalogue } from './seed-data/catalogue.js';
import { FACTORY_LOCATIONS, SPECIALIZATION_INDUSTRIES } from './seed-data/factories.js';

/** Rows in batches, so no statement carries more parameters than Postgres takes. */
function chunks<T>(rows: T[], size = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

async function tableExists(name: string): Promise<boolean> {
  const [row] = rowsOf<{ found: boolean }>(await db.execute(sql`SELECT to_regclass(${`public.${name}`}) IS NOT NULL AS found`));
  return Boolean(row?.found);
}

/**
 * The NAICS subsector a sample plant belongs to, from its specialization, so
 * the sample has an industry on every plant as production's data does.
 */
function subsectorFor(specialization: string): string {
  const text = specialization.toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/semiconductor|electronic|computer|chip|sensor|avionic|telecom|instrument/, 'Computer and Electronic Product Manufacturing'],
    [/batter|electrical|motor|transformer|solar|wind|lighting|appliance/, 'Electrical Equipment, Appliance, and Component Manufacturing'],
    [/auto|aero|aircraft|vehicle|truck|rail|ship|engine|rv |powertrain|transmission|space|defense|missile/, 'Transportation Equipment Manufacturing'],
    [/pharma|chemical|polymer|petrochem|coating|paint|plastic resin|fertil|biotech/, 'Chemical Manufacturing'],
    [/refin|petroleum|lubric/, 'Petroleum and Coal Products Manufacturing'],
    [/plastic|rubber|tire/, 'Plastics and Rubber Products Manufacturing'],
    [/food|bever|dairy|meat|agricultur|brew|bak/, 'Food Manufacturing'],
    [/steel prod|steel proc|alumin|foundr|casting|smelt|primary metal/, 'Primary Metal Manufacturing'],
    [/machine|equipment|turbine|robot|tool|hvac|pump|oilfield/, 'Machinery Manufacturing'],
    [/glass|cement|ceramic|brick/, 'Nonmetallic Mineral Product Manufacturing'],
    [/paper|packag|pulp/, 'Paper Manufacturing'],
    [/wood|lumber|timber/, 'Wood Product Manufacturing'],
    [/furniture/, 'Furniture and Related Product Manufacturing'],
    [/textile|apparel|fabric/, 'Textile Mills'],
    [/medical|device|prototyp|r&d|research/, 'Miscellaneous Manufacturing'],
  ];
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? 'Fabricated Metal Product Manufacturing';
}

// ============================================
// SEED FUNCTION
// ============================================

async function seed() {
  assertSafeToWipe('db:seed');
  console.log('Starting database seed...\n');

  try {
    // Clear existing data (in reverse order of dependencies)
    console.log('Clearing existing data...');
    await db.delete(occupationSkills);
    await db.delete(factoryOccupations);
    await db.delete(factories);
    // Careers before companies: a military career belongs to a service, which is a company
    // (occupations.service_company_id, migration 0061), and a service with careers cannot be deleted.
    await db.delete(occupations);
    await db.delete(companies);
    await db.delete(skills);
    console.log('Existing data cleared.\n');

    // Combine all company data
    const allCompaniesData = [
      ...FICTIONAL_COMPANIES.map((c) => ({
        name: c.name,
        description: c.description,
        industries: c.industries,
        lat: null as string | null,
        lng: null as string | null,
      })),
      ...REAL_COMPANIES.map((c) => ({
        name: c.name,
        description: c.description,
        industries: c.industries,
        lat: c.lat,
        lng: c.lng,
      })),
    ];

    // Insert companies
    console.log('Inserting companies...');
    const insertedCompanies = await db.insert(companies).values(
      allCompaniesData.map((c) => ({
        name: c.name,
        description: c.description,
        industry: c.industries[0],
        headquartersLat: c.lat,
        headquartersLng: c.lng,
      }))
    ).returning();
    console.log(`Inserted ${insertedCompanies.length} companies.\n`);

    // Create company lookup map
    const companyMap = new Map(insertedCompanies.map((c, i) => [allCompaniesData[i].name, { id: c.id, industries: allCompaniesData[i].industries }]));

    // The catalogue: skills, careers, ladders and paths, read from the curated files
    // (seed-data/catalogue.ts), so the sample is today's catalogue.
    const catalogue = readCatalogue();

    // A skill's group is written only where the taxonomy's migration has made it:
    // a database built from nothing has them; one older than 0042 does not.
    const storedGroups = (await tableExists('skill_groups'))
      ? new Set(rowsOf<{ slug: string }>(await db.execute(sql`SELECT slug FROM skill_groups`)).map((row) => row.slug))
      : new Set<string>();

    console.log('Inserting skills...');
    const insertedSkills = [];
    for (const batch of chunks(catalogue.skills)) {
      insertedSkills.push(
        ...(await db
          .insert(skills)
          .values(
            batch.map((s) => {
              const placed = s.groupSlug !== null && storedGroups.has(s.groupSlug);
              return {
                name: s.name,
                category: s.category,
                description: s.description,
                howLearned: s.howLearned,
                tools: s.tools,
                groupSlug: placed ? s.groupSlug : null,
                level: placed ? s.level : null,
                groupPosition: placed ? s.groupPosition : null,
              };
            })
          )
          .returning({ id: skills.id, name: skills.name }))
      );
    }
    const skillMap = new Map(insertedSkills.map((s) => [s.name, s.id]));
    console.log(`Inserted ${insertedSkills.length} skills.\n`);

    // Other names of a skill: once each, never another skill's own name.
    const takenSkillNames = new Set(catalogue.skills.map((s) => s.name.toLowerCase()));
    const skillAliasValues: Array<{ aliasText: string; canonicalSkillId: string }> = [];
    for (const s of catalogue.skills) {
      for (const alias of s.aliases) {
        const key = alias.toLowerCase();
        if (takenSkillNames.has(key)) continue;
        takenSkillNames.add(key);
        skillAliasValues.push({ aliasText: alias, canonicalSkillId: skillMap.get(s.name)! });
      }
    }
    for (const batch of chunks(skillAliasValues)) await db.insert(skillAliases).values(batch).onConflictDoNothing();

    console.log('Inserting careers...');
    const insertedOccupations = await db
      .insert(occupations)
      .values(
        catalogue.careers.map((c) => ({
          title: c.title,
          description: c.description,
          homeDomain: c.home,
          pathStatus: catalogue.paths.has(c.title) ? 'draft' : null,
        }))
      )
      .returning();
    const occupationMap = new Map(insertedOccupations.map((o) => [o.title, o.id]));
    console.log(`Inserted ${insertedOccupations.length} careers.\n`);

    // The ladder, each career's next rungs in the file's order.
    const linkValues = catalogue.careers.flatMap((c) =>
      c.leadsTo
        .filter((to) => occupationMap.has(to))
        .map((to, position) => ({ fromOccupationId: occupationMap.get(c.title)!, toOccupationId: occupationMap.get(to)!, position }))
    );
    for (const batch of chunks(linkValues)) await db.insert(occupationLinks).values(batch);

    // Earlier titles folded into a career are its other names: once each, never a career's own title.
    const takenTitles = new Set(catalogue.careers.map((c) => c.title.toLowerCase()));
    const careerAliasValues: Array<{ aliasText: string; canonicalOccupationId: string }> = [];
    for (const c of catalogue.careers) {
      for (const was of c.was) {
        const key = was.toLowerCase();
        if (takenTitles.has(key)) continue;
        takenTitles.add(key);
        careerAliasValues.push({ aliasText: was, canonicalOccupationId: occupationMap.get(c.title)! });
      }
    }
    for (const batch of chunks(careerAliasValues)) await db.insert(occupationAliases).values(batch).onConflictDoNothing();

    // Paths. A line's stage is set by the database to its skill's level (migration 0042).
    console.log('Creating career paths...');
    const occupationSkillValues: Array<{ occupationId: string; skillId: string }> = [];
    const unknownSkills = new Set<string>();
    for (const [title, skillNames] of catalogue.paths) {
      const occupationId = occupationMap.get(title);
      if (!occupationId) continue;
      for (const skillName of new Set(skillNames)) {
        const skillId = skillMap.get(skillName);
        if (skillId) occupationSkillValues.push({ occupationId, skillId });
        else unknownSkills.add(skillName);
      }
    }
    for (const batch of chunks(occupationSkillValues)) await db.insert(occupationSkills).values(batch);
    if (unknownSkills.size > 0) console.log(`Skipped path lines naming skills the catalogue does not have: ${[...unknownSkills].join(', ')}`);
    console.log(`Created ${occupationSkillValues.length} path lines.\n`);

    // A skill's tools, where the tools' migration (0103) has made them: deleting the
    // skills above took their links with them.
    let toolLinks = 0;
    if (await tableExists('tool_skills')) {
      const storedTools = new Map(
        rowsOf<{ id: string; name: string }>(await db.execute(sql`SELECT id, name FROM tools`)).map((row) => [row.name.toLowerCase(), String(row.id)])
      );
      const positions = new Map<string, number>();
      for (const { tool, skills: toolSkillNames } of catalogue.toolSkills) {
        const toolId = storedTools.get(tool.toLowerCase());
        if (!toolId) continue;
        for (const skillName of toolSkillNames) {
          const skillId = skillMap.get(skillName);
          if (!skillId) continue;
          const position = (positions.get(skillId) ?? 0) + 1;
          positions.set(skillId, position);
          await db.execute(sql`INSERT INTO tool_skills (tool_id, skill_id, position) VALUES (${toolId}, ${skillId}, ${position}) ON CONFLICT DO NOTHING`);
          toolLinks += 1;
        }
      }
    }
    console.log(`Linked ${toolLinks} tools to their skills.\n`);

    // Insert factories with intelligent assignment
    console.log('Inserting factories...');

    // Shuffle factory locations to randomize distribution
    const shuffledLocations = [...FACTORY_LOCATIONS].sort(() => Math.random() - 0.5);
    let locationIndex = 0;

    const factoryValues: Array<{
      companyId: string;
      name: string;
      specialization: string;
      description: string;
      latitude: string;
      longitude: string;
      city: string;
      state: string;
      primaryNaicsDescription: string;
      workforceSize: number;
      openPositions: number;
    }> = [];

    // Assign factories to companies based on tier
    for (const [companyName, companyData] of companyMap.entries()) {
      let factoryCount: number;

      if (MAJOR_COMPANIES.has(companyName)) {
        factoryCount = Math.floor(Math.random() * 5) + 4; // 4-8 factories
      } else if (MID_TIER_COMPANIES.has(companyName)) {
        factoryCount = Math.floor(Math.random() * 3) + 2; // 2-4 factories
      } else {
        factoryCount = Math.floor(Math.random() * 2) + 1; // 1-2 factories
      }

      // Get company industries for matching
      const companyIndustryList = companyData.industries || [];

      // Try to find matching locations first, then fall back to any
      const assignedLocations: typeof FACTORY_LOCATIONS = [];

      for (let i = 0; i < factoryCount && locationIndex < shuffledLocations.length; i++) {
        // Try to find a location matching company industry
        let matchingLoc = null;
        for (let j = locationIndex; j < shuffledLocations.length; j++) {
          const loc = shuffledLocations[j];
          const locIndustries = SPECIALIZATION_INDUSTRIES[loc.specialization] || [];
          const hasMatch = companyIndustryList.some(ind => locIndustries.includes(ind));
          if (hasMatch) {
            matchingLoc = loc;
            // Swap to current position
            shuffledLocations[j] = shuffledLocations[locationIndex];
            shuffledLocations[locationIndex] = matchingLoc;
            break;
          }
        }

        // Use current location (either matched or next in queue)
        const loc = shuffledLocations[locationIndex];
        locationIndex++;
        assignedLocations.push(loc);
      }

      // Create factory records
      assignedLocations.forEach((loc, idx) => {
        const shortName = companyName.split(' ')[0].replace(/[,.]/, '');
        const factoryNum = assignedLocations.length > 1 ? ` #${idx + 1}` : '';

        factoryValues.push({
          companyId: companyData.id,
          name: `${shortName} ${loc.city} Plant${factoryNum}`,
          specialization: loc.specialization,
          description: `${loc.specialization} facility located in ${loc.city}, ${loc.state}`,
          primaryNaicsDescription: subsectorFor(loc.specialization),
          latitude: loc.lat.toString(),
          longitude: loc.lng.toString(),
          city: loc.city,
          state: loc.state,
          workforceSize: Math.floor(Math.random() * 1500) + 200,
          openPositions: Math.floor(Math.random() * 100) + 10,
        });
      });
    }

    const insertedFactories = await db.insert(factories).values(factoryValues).returning();
    console.log(`Inserted ${insertedFactories.length} factories.\n`);

    // Create factory-occupation relationships
    console.log('Creating factory-occupation relationships...');
    const factoryOccupationValues: Array<{
      factoryId: string;
      occupationId: string;
      headcount: number;
      avgSalaryMin: number;
      avgSalaryMax: number;
    }> = [];

    for (const factory of insertedFactories) {
      // Each factory gets 5-12 random occupations
      const numOccupations = Math.floor(Math.random() * 8) + 5;
      const shuffledOccupations = [...insertedOccupations].sort(() => Math.random() - 0.5);
      const selectedOccupations = shuffledOccupations.slice(0, numOccupations);

      for (const occupation of selectedOccupations) {
        factoryOccupationValues.push({
          factoryId: factory.id,
          occupationId: occupation.id,
          headcount: Math.floor(Math.random() * 50) + 5,
          avgSalaryMin: Math.floor(Math.random() * 20000) + 35000,
          avgSalaryMax: Math.floor(Math.random() * 30000) + 55000,
        });
      }
    }

    if (factoryOccupationValues.length > 0) {
      await db.insert(factoryOccupations).values(factoryOccupationValues);
    }
    console.log(`Created ${factoryOccupationValues.length} factory-occupation relationships.\n`);

    // Summary
    console.log('='.repeat(50));
    console.log('SEED COMPLETE');
    console.log('='.repeat(50));
    console.log(`Companies: ${insertedCompanies.length}`);
    console.log(`Factories: ${insertedFactories.length}`);
    console.log(`Careers: ${insertedOccupations.length}`);
    console.log(`Skills: ${insertedSkills.length}`);
    console.log(`Path lines: ${occupationSkillValues.length}`);
    console.log(`Tool links: ${toolLinks}`);
    console.log(`Factory-Occupation Links: ${factoryOccupationValues.length}`);
    console.log('='.repeat(50));

    process.exit(0);
  } catch (error) {
    console.error('Seed failed:', error);
    process.exit(1);
  }
}

seed();
