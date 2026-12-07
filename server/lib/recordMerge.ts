import { eq, sql } from 'drizzle-orm';
import { companies, occupations, skills } from '../db/index.js';
import { inTransaction, recordAudit, type Actor, type Transaction } from './audit.js';
import { NOT_FOUND, RecordRefusal, attachedTo, type Attached, type RecordKind } from './records.js';
import { LADDER_LOCK, MAX_LEADS_TO, ladderFrom } from './careers.js';
import { rowsOf } from './rows.js';
import { recordMerged } from './provenance.js';
import { mergeTools } from './tools.js';
import { mergeVersionSkills, moveVersions } from './versions.js';
import { mergePlants } from './plantPairs.js';
import { notAnEmployerHere } from './military.js';
import { moveNewIndustries } from './newIndustries.js';

/**
 * Merging one record into another of its kind. A company, a career or a
 * skill follows the row moves of the data cleanup
 * (scripts/build-cleanup-sql.mjs), in one transaction, and writes its line in
 * the audit log. A plant is merged by the database (plant_merge, migration
 * 0051), which keeps the kept row's facts and takes the other's where its
 * own are empty: see plantPairs.ts.
 */

export interface MergeResult {
  kept: { id: string; name: string; href: string };
  merged: { id: string; name: string };
  /** What now points at the kept record instead. */
  moved: Attached;
  /** Plants: the facts the kept row took from the other. */
  took?: string[];
}

/**
 * Merge `fromId` into `intoId`: everything that pointed at the first points
 * at the second, the first's name is kept as another name for the second
 * (a plant has no other names: the merge history keeps it), and the first is
 * deleted. Throws RecordRefusal. Given `outer`, inside that transaction (an approved proposal).
 */
export async function mergeRecords(kind: RecordKind, fromId: string, intoId: string, actor: Actor, outer?: Transaction): Promise<MergeResult> {
  if (fromId === intoId) throw new RecordRefusal(400, 'Choose a different record to merge into.');
  // A plant is merged by the database's own function, the one the cleanup and intake call (plantPairs.ts).
  if (kind === 'factory') {
    const merged = await mergePlants(fromId, intoId, actor, outer);
    return { kept: { ...merged.kept, href: `/factories/${merged.kept.id}` }, merged: merged.merged, moved: merged.moved, took: merged.took };
  }
  const table = kind === 'company' ? sql`companies` : kind === 'career' ? sql`occupations` : sql`skills`;
  const nameColumn = kind === 'career' ? sql`title` : sql`name`;

  return inTransaction(outer, async (tx) => {
    // Both rows are held, in one order, so two merges cannot cross.
    const locked = rowsOf<{ id: string; name: string }>(
      await tx.execute(sql`SELECT id, ${nameColumn} AS name FROM ${table} WHERE id IN (${fromId}, ${intoId}) ORDER BY id FOR UPDATE`)
    );
    const from = locked.find((row) => row.id === fromId);
    const into = locked.find((row) => row.id === intoId);
    if (!from) throw new RecordRefusal(404, NOT_FOUND[kind]);
    if (!into) throw new RecordRefusal(404, 'The record to merge into was not found.');
    // A military career and a civilian one are two things: merged, the goals, jobs, industries and ladder of the
    // one would become the other's, and a military career has none of them.
    if (kind === 'career') {
      const sides = rowsOf<{ id: string; military: boolean }>(
        await tx.execute(sql`SELECT id, service_company_id IS NOT NULL AS military FROM occupations WHERE id IN (${fromId}, ${intoId})`)
      );
      const military = (id: string) => Boolean(sides.find((side) => side.id === id)?.military);
      if (military(fromId) !== military(intoId)) {
        throw new RecordRefusal(409, 'A military career and a civilian career are not merged into one another.');
      }
    }
    const moved = await attachedTo(tx, kind, fromId);
    let href = `/${kind === 'career' ? 'occupations' : 'skills'}/${intoId}`;
    // A company's new industries: what the kept company carried before and after, and what it had no room for.
    let labels: Awaited<ReturnType<typeof moveNewIndustries>> = null;

    if (kind === 'company') {
      const [gone] = await tx.select().from(companies).where(eq(companies.id, fromId)).limit(1);
      // A military service is one company. Its careers go to the kept company, which becomes
      // the service; two different services are never one company.
      const [keptService] = await tx.select({ service: companies.service }).from(companies).where(eq(companies.id, intoId)).limit(1);
      if (gone.service && keptService?.service && keptService.service !== gone.service) {
        throw new RecordRefusal(409, 'These are two different military services. They cannot be merged.');
      }
      // A service has no factories, jobs, members, requests or versions of careers (`notAnEmployerHere`): a company
      // that has any is not merged with one, whichever way, or the service would take them.
      if (Boolean(gone.service) !== Boolean(keptService?.service)) {
        const employerId = gone.service ? intoId : fromId;
        const serviceName = gone.service ? gone.name : (locked.find((row) => row.id === intoId)?.name ?? 'This company');
        const employer = await attachedTo(tx, 'company', employerId);
        const [asked] = rowsOf<{ n: number }>(await tx.execute(sql`SELECT COUNT(*)::int AS n FROM company_requests WHERE company_id = ${employerId}`));
        const held = ['factories', 'jobs', 'members', 'requests', 'versions'].some((key) => Number(employer[key] ?? 0) > 0) || Number(asked?.n ?? 0) > 0;
        if (held) throw new RecordRefusal(409, notAnEmployerHere(serviceName));
      }
      await tx.execute(sql`UPDATE occupations SET service_company_id = ${intoId} WHERE service_company_id = ${fromId}`);
      await tx.execute(sql`UPDATE factories SET company_id = ${intoId} WHERE company_id = ${fromId}`);
      await tx.execute(sql`UPDATE jobs SET company_id = ${intoId} WHERE company_id = ${fromId}`);
      await tx.execute(sql`UPDATE invites SET company_id = ${intoId} WHERE company_id = ${fromId}`);
      // A person with a row at both keeps the stronger one (access over a request).
      await tx.execute(sql`
        UPDATE company_members y SET status = 'active', decided_at = x.decided_at, decided_by = x.decided_by
        FROM company_members x
        WHERE x.company_id = ${fromId} AND y.company_id = ${intoId} AND y.user_id = x.user_id
          AND x.status = 'active' AND y.status <> 'active'`);
      await tx.execute(sql`
        UPDATE company_members x SET company_id = ${intoId} WHERE company_id = ${fromId}
          AND NOT EXISTS (SELECT 1 FROM company_members y WHERE y.company_id = ${intoId} AND y.user_id = x.user_id)`);
      // Requests for a plant of the company, the companies that are part of it, its people by state and its sources.
      await tx.execute(sql`UPDATE company_requests SET company_id = ${intoId} WHERE company_id = ${fromId}`);
      await tx.execute(sql`UPDATE company_requests SET added_company_id = ${intoId} WHERE added_company_id = ${fromId}`);
      await tx.execute(sql`UPDATE companies SET parent_company_id = ${intoId} WHERE parent_company_id = ${fromId} AND id <> ${intoId}`);
      await tx.execute(sql`
        UPDATE company_state_headcounts x SET company_id = ${intoId} WHERE company_id = ${fromId}
          AND NOT EXISTS (SELECT 1 FROM company_state_headcounts y WHERE y.company_id = ${intoId} AND y.state = x.state)`);
      await tx.execute(sql`
        DELETE FROM external_references x WHERE x.entity_type = 'companies' AND x.entity_id = ${fromId} AND x.source = 'CURATED'
          AND EXISTS (SELECT 1 FROM external_references y WHERE y.entity_type = 'companies' AND y.entity_id = ${intoId} AND y.source = 'CURATED' AND y.url = x.url)`);
      await tx.execute(sql`UPDATE external_references SET entity_id = ${intoId} WHERE entity_type = 'companies' AND entity_id = ${fromId}`);
      // People's backgrounds: a role held there was held at the kept company.
      await tx.execute(sql`UPDATE user_experiences SET company_id = ${intoId} WHERE company_id = ${fromId}`);
      // Its versions of careers go to the kept company.
      await moveVersions(tx, 'company', fromId, intoId);
      // Its new industries go to the kept company where it has room (two at most), after its own, in their order.
      // The rest go with the merged company, and a label nobody carries then goes with them (migration 0120).
      labels = await moveNewIndustries(tx, fromId, intoId);
      const taken = labels ? labels.after.length - labels.before.length : 0;
      if (taken > 0) moved.newIndustries = taken;
      else delete moved.newIndustries;
      // The slug is unique: the row that is going gives it up before the kept row can take it.
      await tx.delete(companies).where(eq(companies.id, fromId));
      // The kept company takes whatever profile it lacks, and remembers the old name.
      const [kept] = rowsOf<{ slug: string | null }>(
        await tx.execute(sql`
          UPDATE companies c SET
            domain = COALESCE(c.domain, ${gone.domain}),
            description = COALESCE(NULLIF(btrim(c.description), ''), ${gone.description}),
            industry = CASE WHEN c.industry IS NULL OR lower(btrim(c.industry)) IN ('', 'manufacturing') THEN COALESCE(${gone.industry}, c.industry) ELSE c.industry END,
            featured = c.featured OR ${gone.featured},
            service = COALESCE(c.service, ${gone.service}),
            slug = COALESCE(c.slug, ${gone.slug}),
            parent_company_id = COALESCE(c.parent_company_id, NULLIF(${gone.parentCompanyId}::uuid, c.id)),
            headquarters_state = CASE WHEN c.headquarters_city IS NULL THEN ${gone.headquartersState} ELSE c.headquarters_state END,
            headquarters_country = CASE WHEN c.headquarters_city IS NULL THEN ${gone.headquartersCountry} ELSE c.headquarters_country END,
            headquarters_city = COALESCE(c.headquarters_city, ${gone.headquartersCity}),
            aliases = (
              SELECT array_agg(DISTINCT a) FROM unnest(COALESCE(c.aliases, '{}') || ${sql.param(gone.aliases ?? [], companies.aliases)}::text[] || ARRAY[${gone.name}]::text[]) AS a
              WHERE lower(a) <> lower(c.name)
            ),
            updated_at = now()
          WHERE c.id = ${intoId}
          RETURNING c.slug`)
      );
      href = `/companies/${kept?.slug ?? intoId}`;
    } else if (kind === 'career') {
      const k = intoId;
      const m = fromId;
      await tx.execute(sql`UPDATE occupation_skills x SET occupation_id = ${k} WHERE occupation_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM occupation_skills y WHERE y.occupation_id = ${k} AND y.skill_id = x.skill_id)`);
      await tx.execute(sql`UPDATE user_goals x SET occupation_id = ${k} WHERE occupation_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM user_goals y WHERE y.occupation_id = ${k} AND y.user_id = x.user_id)`);
      await tx.execute(sql`UPDATE industry_occupations x SET occupation_id = ${k} WHERE occupation_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM industry_occupations y WHERE y.occupation_id = ${k} AND y.industry = x.industry)`);
      await tx.execute(sql`UPDATE factory_occupations x SET occupation_id = ${k} WHERE occupation_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM factory_occupations y WHERE y.occupation_id = ${k} AND y.factory_id = x.factory_id)`);
      await tx.execute(sql`UPDATE jobs SET occupation_id = ${k} WHERE occupation_id = ${m}`);
      // A role in someone's background that was the merged career is the kept one (its title stays as they wrote it).
      await tx.execute(sql`UPDATE user_experiences SET occupation_id = ${k} WHERE occupation_id = ${m}`);
      // Companies' versions of the merged career become versions of the kept one.
      await moveVersions(tx, 'career', m, k);
      // The ladder: the kept career leads where the merged one led, and is led to by what led to it.
      // A link between the two would point the career at itself, and one the kept career already has
      // would repeat it: both go with the merged row. So does one that would close a ladder on itself.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LADDER_LOCK})`);
      const onward = rowsOf<{ id: string; position: number }>(
        await tx.execute(sql`SELECT to_occupation_id AS id, position FROM occupation_links WHERE from_occupation_id = ${m} AND to_occupation_id <> ${k} ORDER BY position`)
      );
      const back = rowsOf<{ id: string; position: number }>(
        await tx.execute(sql`SELECT from_occupation_id AS id, position FROM occupation_links WHERE to_occupation_id = ${m} AND from_occupation_id <> ${k} ORDER BY position`)
      );
      await tx.execute(sql`DELETE FROM occupation_links WHERE from_occupation_id = ${m} OR to_occupation_id = ${m}`);
      for (const link of onward) {
        // After the kept career's own, up to the most a career leads to.
        if (await ladderFrom(tx, link.id, k)) continue;
        await tx.execute(sql`
          INSERT INTO occupation_links (from_occupation_id, to_occupation_id, position)
          SELECT ${k}, ${link.id}, COALESCE((SELECT MAX(position) FROM occupation_links WHERE from_occupation_id = ${k}), 0) + 1
          WHERE (SELECT COUNT(*) FROM occupation_links WHERE from_occupation_id = ${k}) < ${MAX_LEADS_TO}
          ON CONFLICT DO NOTHING`);
      }
      for (const link of back) {
        if (await ladderFrom(tx, k, link.id)) continue;
        await tx.execute(sql`
          INSERT INTO occupation_links (from_occupation_id, to_occupation_id, position)
          SELECT ${link.id}, ${k}, ${link.position}
          WHERE (SELECT COUNT(*) FROM occupation_links WHERE from_occupation_id = ${link.id}) < ${MAX_LEADS_TO}
          ON CONFLICT DO NOTHING`);
      }
      await tx.execute(sql`UPDATE occupation_aliases SET canonical_occupation_id = ${k} WHERE canonical_occupation_id = ${m}`);
      await tx.execute(sql`INSERT INTO occupation_aliases (alias_text, canonical_occupation_id) VALUES (${from.name}, ${k}) ON CONFLICT (alias_text) DO NOTHING`);
      await tx.execute(sql`UPDATE occupations o SET
          path_status = COALESCE(o.path_status, (SELECT path_status FROM occupations WHERE id = ${m})),
          description = COALESCE(NULLIF(btrim(o.description), ''), (SELECT description FROM occupations WHERE id = ${m})),
          home_domain = COALESCE(o.home_domain, (SELECT home_domain FROM occupations WHERE id = ${m}))
        WHERE o.id = ${k}`);
      await tx.delete(occupations).where(eq(occupations.id, m));
    } else {
      const k = intoId;
      const m = fromId;
      // Companies' versions: what they say of the merged skill, read against the paths as they still are.
      await mergeVersionSkills(tx, m, k);
      // A role in someone's background that took the merged skill took the kept one.
      await tx.execute(sql`INSERT INTO user_experience_skills (experience_id, skill_id) SELECT experience_id, ${k} FROM user_experience_skills WHERE skill_id = ${m} ON CONFLICT DO NOTHING`);
      await tx.execute(sql`DELETE FROM user_experience_skills WHERE skill_id = ${m}`);
      await tx.execute(sql`UPDATE occupation_skills x SET skill_id = ${k} WHERE skill_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM occupation_skills y WHERE y.skill_id = ${k} AND y.occupation_id = x.occupation_id)`);
      await tx.execute(sql`UPDATE job_skills x SET skill_id = ${k} WHERE skill_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM job_skills y WHERE y.skill_id = ${k} AND y.job_id = x.job_id)`);
      // The merged skill's tools, and the marks people put on them, are set aside while their skills move.
      const toolsMoving = await mergeTools(tx, m, k);
      // A person who marked both keeps the stronger mark (held over learning).
      await tx.execute(sql`UPDATE user_skills y SET status = 'held' FROM user_skills x
        WHERE x.skill_id = ${m} AND y.skill_id = ${k} AND y.user_id = x.user_id AND x.status = 'held'`);
      await tx.execute(sql`UPDATE user_skills x SET skill_id = ${k} WHERE skill_id = ${m}
        AND NOT EXISTS (SELECT 1 FROM user_skills y WHERE y.skill_id = ${k} AND y.user_id = x.user_id)`);
      // A tool the kept skill lacks moves to it; one it has stays, and takes the marks, jobs and versions.
      await toolsMoving.restore();
      await tx.execute(sql`UPDATE skills SET parent_skill_id = ${k} WHERE parent_skill_id = ${m} AND id <> ${k}`);
      await tx.execute(sql`UPDATE skills SET parent_skill_id = NULL WHERE id = ${k} AND parent_skill_id = ${m}`);
      await tx.execute(sql`UPDATE skill_aliases SET canonical_skill_id = ${k} WHERE canonical_skill_id = ${m}`);
      await tx.execute(sql`INSERT INTO skill_aliases (alias_text, canonical_skill_id) VALUES (${from.name}, ${k}) ON CONFLICT (alias_text) DO NOTHING`);
      // The kept skill keeps its own group and level. Path rows that moved to it
      // take its level: the database sets occupation_skills.stage on every write
      // (migration 0042).
      await tx.execute(sql`UPDATE skills s SET
          description = COALESCE(NULLIF(btrim(s.description), ''), (SELECT description FROM skills WHERE id = ${m}))
        WHERE s.id = ${k}`);
      await tx.delete(skills).where(eq(skills.id, m));
    }

    // The history: an id that pointed at the record that is gone still leads to this one.
    await recordMerged(tx, { kind, fromId, intoId, fromName: from.name, actorId: actor.id });
    await recordAudit(tx, {
      actor,
      kind,
      recordId: intoId,
      recordName: into.name,
      action: 'merged',
      detail: {
        merged: { id: fromId, name: from.name },
        ...(Object.keys(moved).length > 0 ? { moved } : {}),
        ...(labels && labels.after.length > labels.before.length ? { changes: { newIndustries: [labels.before, labels.after] } } : {}),
        ...(labels && labels.left.length > 0 ? { newIndustriesLeft: labels.left } : {}),
      },
    });
    return { kept: { id: intoId, name: into.name, href }, merged: { id: fromId, name: from.name }, moved };
  });
}
