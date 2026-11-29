import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db, jobs, toolSkills, tools, userSkillTools, userSkills } from '../db/index.js';
import type { Executor } from './audit.js';
import { isUuid } from './writes.js';
import { rowsOf, text } from './rows.js';
import { countOpenJobs, jobIsOpen, listOpenJobs, OPEN_JOBS_SHOWN } from './openJobs.js';
import { factoryInScope } from './scope.js';
import { byCompanyStanding, companyStandings } from './industries.js';
import { civilianCareer } from './military.js';
import { containing } from './like.js';
import { placeSql, placeOf } from './taxonomy.js';

/**
 * Tools: the product lines a skill is run on, a name a person would put on a
 * résumé (Siemens NX, Mazak machine tools, Fanuc CNC, J-STD-001). A tool is
 * one record, joined to the skills it serves (`tool_skills`, in the order each
 * skill shows them) and, where we list its maker, to that company (`made_by`;
 * else the maker's name as text, `company_as`). The curated list is
 * data/tools/tools.json, loaded by a generated migration
 * (scripts/build-tools-sql.mjs, 0103 first); an admin corrects a skill's tools
 * on the skill's record (the writes are in records.ts).
 *
 * A person who holds or is learning a skill can say which of its tools they
 * have run (`user_skill_tools`); a posting names tools beside their skills
 * (`job_tools`); a company's version of a career says which it runs
 * (`company_career_tools`). This file reads tools, a tool's page, and writes
 * a person's own marks.
 */

export const TOOL_KINDS = ['machine', 'control', 'robot', 'instrument', 'software', 'standard'] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

/** The company that makes a tool, as a row names it: the one in our data, for its page and its mark. */
export interface ToolCompany {
  id: string;
  name: string;
  slug: string | null;
  domain: string | null;
}

export interface Tool {
  id: string;
  name: string;
}

/** A tool as a list of a skill's tools shows it: its name, its company or its maker's name. */
export interface ToolRow extends Tool {
  slug: string;
  kind: ToolKind;
  company: ToolCompany | null;
  companyAs: string | null;
}

/** The most tools a skill carries, and the longest name one has: the file's limits, kept for a tool added by hand. */
export const TOOLS_MAX = 40;
export const TOOL_NAME_MAX = 80;

/** A tool's name as it is stored: one line, spaces collapsed. Null when it is not a name of 1 to 80 characters. */
export function toolName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.replace(/\s+/g, ' ').trim();
  return name.length >= 1 && name.length <= TOOL_NAME_MAX ? name : null;
}

/** A tool's kind, or null when it is not one of the six. */
export function toolKind(value: unknown): ToolKind | null {
  return typeof value === 'string' && (TOOL_KINDS as readonly string[]).includes(value) ? (value as ToolKind) : null;
}

/** A tool's slug, as the builder writes it (scripts/build-tools-sql.mjs). */
export function toolSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The columns a tool row is read with, from `tools t` left-joined to `companies tc`. */
const ROW_COLUMNS = sql`t.id, t.name, t.slug, t.kind, t.company_as, tc.id AS company_id, tc.name AS company_name, tc.slug AS company_slug, tc.domain AS company_domain`;

function toolRowOf(row: Record<string, unknown>): ToolRow {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    kind: (toolKind(row.kind) ?? 'machine'),
    company: row.company_id
      ? { id: String(row.company_id), name: String(row.company_name), slug: text(row.company_slug), domain: text(row.company_domain) }
      : null,
    companyAs: row.company_id ? null : text(row.company_as),
  };
}

/** A skill's tools, in the order the skill shows them. */
export async function toolsOf(executor: Executor, skillId: string): Promise<ToolRow[]> {
  return rowsOf<Record<string, unknown>>(
    await executor.execute(sql`
      SELECT ${ROW_COLUMNS}
      FROM tool_skills ts INNER JOIN tools t ON t.id = ts.tool_id LEFT JOIN companies tc ON tc.id = t.made_by
      WHERE ts.skill_id = ${skillId}
      ORDER BY ts.position, lower(t.name)
    `)
  ).map(toolRowOf);
}

/** The tools a company makes, by name. */
export async function toolsMadeBy(companyId: string): Promise<ToolRow[]> {
  return rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      SELECT ${ROW_COLUMNS}
      FROM tools t LEFT JOIN companies tc ON tc.id = t.made_by
      WHERE t.made_by = ${companyId}
      ORDER BY lower(t.name)
    `)
  ).map(toolRowOf);
}

/** Every skill's tools by name, for the taxonomy: skill id to names, in order. Skills with none are left out. */
export async function toolNamesBySkill(): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ skillId: toolSkills.skillId, name: tools.name })
    .from(toolSkills)
    .innerJoin(tools, eq(tools.id, toolSkills.toolId))
    .orderBy(toolSkills.skillId, toolSkills.position, sql`lower(${tools.name})`);
  const bySkill = new Map<string, string[]>();
  for (const row of rows) {
    const names = bySkill.get(row.skillId);
    if (names) names.push(row.name);
    else bySkill.set(row.skillId, [row.name]);
  }
  return bySkill;
}

/** A skill's tools as its editor lists them: each with how many people marked it for this skill. */
export async function toolsForEditor(executor: Executor, skillId: string): Promise<(ToolRow & { people: number })[]> {
  const rows = rowsOf<Record<string, unknown>>(
    await executor.execute(sql`
      SELECT ${ROW_COLUMNS},
             (SELECT COUNT(*)::int FROM user_skill_tools ut WHERE ut.tool_id = t.id AND ut.skill_id = ts.skill_id) AS people
      FROM tool_skills ts INNER JOIN tools t ON t.id = ts.tool_id LEFT JOIN companies tc ON tc.id = t.made_by
      WHERE ts.skill_id = ${skillId}
      ORDER BY ts.position, lower(t.name)
    `)
  );
  return rows.map((row) => ({ ...toolRowOf(row), people: Number(row.people) || 0 }));
}

/**
 * Tools by name or another name, the closest first: for the admin's editor and
 * the header's search. Each with its company or maker's name.
 */
export async function searchTools(query: string, limit: number): Promise<ToolRow[]> {
  const typed = query.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!typed) return [];
  const pattern = containing(typed);
  const starts = pattern.slice(1);
  const midWord = `% ${starts}`;
  const alias = sql`EXISTS (SELECT 1 FROM unnest(t.aliases) AS a WHERE a ILIKE ${starts} OR a ILIKE ${midWord})`;
  return rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      SELECT ${ROW_COLUMNS}
      FROM tools t LEFT JOIN companies tc ON tc.id = t.made_by
      WHERE t.name ILIKE ${starts} OR t.name ILIKE ${midWord} OR ${alias}
         OR (tc.name IS NOT NULL AND (tc.name ILIKE ${starts}))
      ORDER BY CASE WHEN lower(t.name) = lower(${typed}) THEN 0
                    WHEN t.name ILIKE ${starts} THEN 1
                    WHEN t.name ILIKE ${midWord} THEN 2
                    WHEN ${alias} THEN 3 ELSE 4 END,
               lower(t.name)
      LIMIT ${limit}
    `)
  ).map(toolRowOf);
}

/** One tool by its id or slug, as a row. */
export async function findTool(executor: Executor, idOrSlug: string): Promise<ToolRow | null> {
  const where = isUuid(idOrSlug) ? sql`t.id = ${idOrSlug}` : sql`t.slug = ${String(idOrSlug).toLowerCase()}`;
  const [row] = rowsOf<Record<string, unknown>>(
    await executor.execute(sql`SELECT ${ROW_COLUMNS} FROM tools t LEFT JOIN companies tc ON tc.id = t.made_by WHERE ${where} LIMIT 1`)
  );
  return row ? toolRowOf(row) : null;
}

/** The open jobs that name a tool, as a condition on `jobs`. */
export const namesTool = (toolId: string) => sql`EXISTS (SELECT 1 FROM job_tools jt WHERE jt.job_id = ${jobs.id} AND jt.tool_id = ${toolId})`;

/**
 * Everything a tool's page shows, in one answer: the tool, its company (or its
 * maker's name), its skills with their level and group, how many open jobs
 * name it and the newest of them, the companies whose open jobs name it and
 * the careers whose open jobs do, each with how many. Null for no such tool.
 */
export async function toolPage(idOrSlug: string) {
  const tool = await findTool(db, idOrSlug);
  if (!tool) return null;
  const place = placeSql('s');
  const [skillRows, openJobs, openJobCount, companyRows, careerRows] = await Promise.all([
    db.execute(sql`
      SELECT s.id, s.name, ${place.columns}
      FROM tool_skills ts INNER JOIN skills s ON s.id = ts.skill_id ${place.joins}
      WHERE ts.tool_id = ${tool.id}
      ORDER BY s.level NULLS LAST, s.name`),
    listOpenJobs(namesTool(tool.id), OPEN_JOBS_SHOWN),
    countOpenJobs(namesTool(tool.id)),
    // The companies whose open jobs name it, in the one order a list of companies has.
    db.execute(sql`
      SELECT c.id, c.name, c.slug, c.domain, named.n AS open_jobs_naming
      FROM (SELECT j.company_id, COUNT(DISTINCT j.id)::int AS n
              FROM jobs j INNER JOIN factories f ON f.id = j.factory_id
             WHERE ${jobIsOpen('j')} AND ${factoryInScope('f')}
               AND EXISTS (SELECT 1 FROM job_tools jt WHERE jt.job_id = j.id AND jt.tool_id = ${tool.id})
             GROUP BY j.company_id) named
      INNER JOIN companies c ON c.id = named.company_id
      LEFT JOIN LATERAL (${companyStandings({ of: sql`c.id` })}) cs ON TRUE
      ORDER BY ${byCompanyStanding('cs', sql`c.name`)}`),
    // The careers whose open jobs name it, the most first.
    db.execute(sql`
      SELECT o.id, o.title, COUNT(DISTINCT j.id)::int AS n
      FROM jobs j INNER JOIN factories f ON f.id = j.factory_id INNER JOIN occupations o ON o.id = j.occupation_id
      WHERE ${jobIsOpen('j')} AND ${factoryInScope('f')} AND ${civilianCareer('o')}
        AND EXISTS (SELECT 1 FROM job_tools jt WHERE jt.job_id = j.id AND jt.tool_id = ${tool.id})
      GROUP BY o.id, o.title
      ORDER BY n DESC, lower(o.title)`),
  ]);
  return {
    ...tool,
    skills: rowsOf<Record<string, unknown>>(skillRows).map((row) => {
      const at = placeOf(row);
      return { id: String(row.id), name: String(row.name), level: at.level, group: at.group, domain: at.domain };
    }),
    openJobCount,
    jobs: openJobs,
    companies: rowsOf<Record<string, unknown>>(companyRows).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      slug: text(row.slug),
      domain: text(row.domain),
      openJobs: Number(row.open_jobs_naming) || 0,
    })),
    careers: rowsOf<Record<string, unknown>>(careerRows).map((row) => ({ id: String(row.id), title: String(row.title), openJobs: Number(row.n) || 0 })),
  };
}

/** The tools a person marked, by skill: skill id to tools, in the skill's order. */
export async function markedTools(userId: string, skillId?: string): Promise<Map<string, Tool[]>> {
  const rows = await db
    .select({ skillId: userSkillTools.skillId, id: tools.id, name: tools.name })
    .from(userSkillTools)
    .innerJoin(tools, eq(tools.id, userSkillTools.toolId))
    .innerJoin(toolSkills, and(eq(toolSkills.toolId, userSkillTools.toolId), eq(toolSkills.skillId, userSkillTools.skillId)))
    .where(skillId ? and(eq(userSkillTools.userId, userId), eq(userSkillTools.skillId, skillId)) : eq(userSkillTools.userId, userId))
    .orderBy(userSkillTools.skillId, toolSkills.position, sql`lower(${tools.name})`);
  const bySkill = new Map<string, Tool[]>();
  for (const row of rows) {
    const tool = { id: row.id, name: row.name };
    const list = bySkill.get(row.skillId);
    if (list) list.push(tool);
    else bySkill.set(row.skillId, [tool]);
  }
  return bySkill;
}

export type MarkResult = { ok: true; tools: Tool[] } | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * Set the tools a person has run for one skill to exactly `wanted` (tool ids;
 * an empty list clears them). Only for a skill on the person's list, held or
 * learning, and only that skill's tools.
 */
export async function setMarkedTools(userId: string, skillId: string, wanted: unknown): Promise<MarkResult> {
  if (!Array.isArray(wanted) || wanted.length > TOOLS_MAX * 2 || !wanted.every(isUuid)) {
    return { ok: false, status: 400, error: "tools must be a list of the skill's tool ids." };
  }
  const ids = [...new Set(wanted as string[])];
  return db.transaction(async (tx): Promise<MarkResult> => {
    // The row is held so the skill cannot leave the list while its tools are written.
    const [holding] = await tx
      .select({ skillId: userSkills.skillId })
      .from(userSkills)
      .where(and(eq(userSkills.userId, userId), eq(userSkills.skillId, skillId)))
      .limit(1)
      .for('update');
    if (!holding) return { ok: false, status: 409, error: 'Add the skill to your list first.' };
    if (ids.length > 0) {
      const known = await tx
        .select({ id: toolSkills.toolId })
        .from(toolSkills)
        .where(and(eq(toolSkills.skillId, skillId), inArray(toolSkills.toolId, ids)));
      if (known.length !== ids.length) return { ok: false, status: 400, error: 'That is not a tool of this skill.' };
    }
    await tx
      .delete(userSkillTools)
      .where(
        ids.length > 0
          ? and(eq(userSkillTools.userId, userId), eq(userSkillTools.skillId, skillId), notInArray(userSkillTools.toolId, ids))
          : and(eq(userSkillTools.userId, userId), eq(userSkillTools.skillId, skillId))
      );
    if (ids.length > 0) {
      await tx
        .insert(userSkillTools)
        .values(ids.map((toolId) => ({ userId, skillId, toolId })))
        .onConflictDoNothing();
    }
    return { ok: true, tools: (await markedToolsIn(tx, userId, skillId)) };
  });
}

async function markedToolsIn(tx: Executor, userId: string, skillId: string): Promise<Tool[]> {
  return tx
    .select({ id: tools.id, name: tools.name })
    .from(userSkillTools)
    .innerJoin(tools, eq(tools.id, userSkillTools.toolId))
    .innerJoin(toolSkills, and(eq(toolSkills.toolId, userSkillTools.toolId), eq(toolSkills.skillId, userSkillTools.skillId)))
    .where(and(eq(userSkillTools.userId, userId), eq(userSkillTools.skillId, skillId)))
    .orderBy(toolSkills.position, sql`lower(${tools.name})`);
}

/**
 * The tools' part of merging skill `fromId` into `intoId`, in two steps around
 * the move of people's skills (a mark hangs from the person's holding of the
 * skill, so it is set aside first and put back once the holding has moved).
 * Call it before user_skills is touched, and its `restore` after.
 *
 * A tool of the merged skill that the kept skill lacks moves to it, after its
 * own, with what a job and a company version named it for; one the kept skill
 * already has stays the kept skill's, and the merged skill's jobs, versions
 * and marks of it go to that pair.
 */
export async function mergeTools(tx: Executor, fromId: string, intoId: string): Promise<{ restore: () => Promise<void> }> {
  const marks = rowsOf<{ user_id: string; tool_id: string }>(
    await tx.execute(sql`SELECT user_id, tool_id FROM user_skill_tools WHERE skill_id = ${fromId}`)
  );
  await tx.execute(sql`DELETE FROM user_skill_tools WHERE skill_id = ${fromId}`);
  return {
    restore: async () => {
      // A tool both skills have: what named it for the merged skill names it for the kept one.
      await tx.execute(sql`
        INSERT INTO job_tools (job_id, skill_id, tool_id)
        SELECT jt.job_id, ${intoId}, jt.tool_id FROM job_tools jt
        WHERE jt.skill_id = ${fromId} AND EXISTS (SELECT 1 FROM tool_skills y WHERE y.skill_id = ${intoId} AND y.tool_id = jt.tool_id)
        ON CONFLICT DO NOTHING`);
      await tx.execute(sql`
        INSERT INTO company_career_tools (company_career_id, skill_id, tool_id)
        SELECT ct.company_career_id, ${intoId}, ct.tool_id FROM company_career_tools ct
        WHERE ct.skill_id = ${fromId} AND EXISTS (SELECT 1 FROM tool_skills y WHERE y.skill_id = ${intoId} AND y.tool_id = ct.tool_id)
        ON CONFLICT DO NOTHING`);
      // A tool the kept skill lacks moves to it, and its rows follow (the foreign keys cascade on update).
      await tx.execute(sql`
        UPDATE tool_skills x SET skill_id = ${intoId},
            position = x.position + COALESCE((SELECT MAX(y.position) FROM tool_skills y WHERE y.skill_id = ${intoId}), 0)
        WHERE x.skill_id = ${fromId}
          AND NOT EXISTS (SELECT 1 FROM tool_skills y WHERE y.skill_id = ${intoId} AND y.tool_id = x.tool_id)`);
      for (let i = 0; i < marks.length; i += 1000) {
        const values = sql.join(
          marks.slice(i, i + 1000).map((mark) => sql`(${mark.user_id}::uuid, ${mark.tool_id}::uuid)`),
          sql`, `
        );
        await tx.execute(sql`
          INSERT INTO user_skill_tools (user_id, skill_id, tool_id)
          SELECT v.user_id, ${intoId}, v.tool_id
          FROM (VALUES ${values}) AS v(user_id, tool_id)
          WHERE EXISTS (SELECT 1 FROM user_skills us WHERE us.user_id = v.user_id AND us.skill_id = ${intoId})
            AND EXISTS (SELECT 1 FROM tool_skills ts WHERE ts.skill_id = ${intoId} AND ts.tool_id = v.tool_id)
          ON CONFLICT DO NOTHING`);
      }
    },
  };
}
