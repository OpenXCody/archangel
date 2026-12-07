import { sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { RecordRefusal } from './records.js';
import { rowsOf } from './rows.js';
import { isUuid } from './writes.js';

/**
 * A person's background on their Skill Profile (migration 0126): the roles
 * they have held, as a résumé lists them. Each is what they were called, the
 * career of the catalogue it is where there is one (a military career
 * included: a background is where a person comes from), who they worked for
 * (a company we list, or the name as they wrote it), the factory where we
 * list it, the years, and the skills and tools it took.
 *
 * The skills a role took are the proof of a skill held: saving a role marks
 * each of them held on the person's list, and the tools it names marked run
 * for the skills they serve. Taking a role off, or a skill off a role, leaves
 * the list as it is: what a person can do is theirs to change, on the list.
 */

export const MOST_ROLES = 40;
const MOST_SKILLS = 120;
const MOST_TOOLS = 60;
const FIRST_YEAR = 1950;

export interface Experience {
  id: string;
  title: string;
  occupation: { id: string; title: string } | null;
  company: { id: string; name: string; slug: string | null; domain: string | null } | null;
  employer: string | null;
  factory: { id: string; name: string; city: string | null; state: string | null } | null;
  startedYear: number | null;
  endedYear: number | null;
  skills: { id: string; name: string }[];
  tools: { id: string; name: string; slug: string }[];
}

/** A person's roles: the one they hold now first, then the most recent. */
export async function listExperiences(userId: string): Promise<Experience[]> {
  const rows = rowsOf<{
    id: string;
    title: string;
    occupation_id: string | null;
    occupation_title: string | null;
    company_id: string | null;
    company_name: string | null;
    company_slug: string | null;
    company_domain: string | null;
    employer: string | null;
    factory_id: string | null;
    factory_name: string | null;
    factory_city: string | null;
    factory_state: string | null;
    started_year: number | null;
    ended_year: number | null;
    skills: { id: string; name: string }[] | null;
    tools: { id: string; name: string; slug: string }[] | null;
  }>(
    await db.execute(sql`
      SELECT e.id, e.title, o.id AS occupation_id, o.title AS occupation_title,
             c.id AS company_id, c.name AS company_name, c.slug AS company_slug, c.domain AS company_domain,
             e.employer, f.id AS factory_id, f.name AS factory_name, f.city AS factory_city, f.state AS factory_state,
             e.started_year, e.ended_year,
             (SELECT json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY s.name)
                FROM user_experience_skills es INNER JOIN skills s ON s.id = es.skill_id WHERE es.experience_id = e.id) AS skills,
             (SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'slug', t.slug) ORDER BY t.name)
                FROM user_experience_tools et INNER JOIN tools t ON t.id = et.tool_id WHERE et.experience_id = e.id) AS tools
      FROM user_experiences e
      LEFT JOIN occupations o ON o.id = e.occupation_id
      LEFT JOIN companies c ON c.id = e.company_id
      LEFT JOIN factories f ON f.id = e.factory_id
      WHERE e.user_id = ${userId}
      ORDER BY (e.ended_year IS NULL) DESC, e.ended_year DESC NULLS LAST, e.started_year DESC NULLS LAST, e.created_at DESC
    `)
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    occupation: row.occupation_id ? { id: row.occupation_id, title: row.occupation_title ?? '' } : null,
    company: row.company_id ? { id: row.company_id, name: row.company_name ?? '', slug: row.company_slug, domain: row.company_domain } : null,
    employer: row.company_id ? null : row.employer,
    factory: row.factory_id ? { id: row.factory_id, name: row.factory_name ?? '', city: row.factory_city, state: row.factory_state } : null,
    startedYear: row.started_year,
    endedYear: row.ended_year,
    skills: row.skills ?? [],
    tools: row.tools ?? [],
  }));
}

interface Given {
  title: string;
  occupationId: string | null;
  companyId: string | null;
  employer: string | null;
  factoryId: string | null;
  startedYear: number | null;
  endedYear: number | null;
  skills: string[];
  tools: string[];
}

const refuse = (field: string, message: string): never => {
  throw new RecordRefusal(400, message, { field });
};

function idList(value: unknown, field: string, most: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > most || !value.every(isUuid)) refuse(field, `${field} is a list of at most ${most} ids.`);
  return [...new Set(value as string[])];
}

function year(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === '') return null;
  const last = new Date().getFullYear() + 1;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < FIRST_YEAR || value > last) refuse(field, `A year from ${FIRST_YEAR} to ${last}.`);
  return value as number;
}

/** The body checked and read against the database: every refusal names its field. */
async function readGiven(body: unknown): Promise<Given> {
  const given = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const occupationId = given.occupationId === undefined || given.occupationId === null ? null : given.occupationId;
  if (occupationId !== null && !isUuid(occupationId)) refuse('occupationId', 'Choose a career from the list.');
  const companyId = given.companyId === undefined || given.companyId === null ? null : given.companyId;
  if (companyId !== null && !isUuid(companyId)) refuse('companyId', 'Choose a company from the list.');
  const factoryId = given.factoryId === undefined || given.factoryId === null ? null : given.factoryId;
  if (factoryId !== null && !isUuid(factoryId)) refuse('factoryId', 'Choose a factory from the list.');
  const startedYear = year(given.startedYear, 'startedYear');
  const endedYear = year(given.endedYear, 'endedYear');
  if (startedYear !== null && endedYear !== null && endedYear < startedYear) refuse('endedYear', 'The year it ended comes after the year it started.');
  const skills = idList(given.skills, 'skills', MOST_SKILLS);
  const tools = idList(given.tools, 'tools', MOST_TOOLS);

  let title = typeof given.title === 'string' ? given.title.replace(/\s+/g, ' ').trim() : '';
  if (occupationId) {
    const [career] = rowsOf<{ title: string }>(await db.execute(sql`SELECT title FROM occupations WHERE id = ${occupationId as string}`));
    if (!career) refuse('occupationId', 'That career is not in the catalogue.');
    if (!title) title = career.title;
  }
  if (title.length < 2 || title.length > 80) refuse('title', 'What you were called: 2 to 80 characters.');

  let employer = typeof given.employer === 'string' ? given.employer.replace(/\s+/g, ' ').trim() : '';
  if (companyId) {
    const [company] = rowsOf<{ id: string }>(await db.execute(sql`SELECT id FROM companies WHERE id = ${companyId as string}`));
    if (!company) refuse('companyId', 'That company is not listed.');
    employer = '';
  } else if (employer && (employer.length < 2 || employer.length > 120)) refuse('employer', 'The employer’s name: 2 to 120 characters.');
  if (factoryId) {
    if (!companyId) refuse('factoryId', 'A factory is chosen from the company’s.');
    const [factory] = rowsOf<{ id: string }>(await db.execute(sql`SELECT id FROM factories WHERE id = ${factoryId as string} AND company_id = ${companyId as string}`));
    if (!factory) refuse('factoryId', 'That factory is not one of the company’s.');
  }
  if (skills.length) {
    const [{ n }] = rowsOf<{ n: number }>(await db.execute(sql`SELECT COUNT(*)::int AS n FROM skills WHERE id IN (${sql.join(skills.map((one) => sql`${one}`), sql`, `)})`));
    if (n !== skills.length) refuse('skills', 'One of the skills is not in the catalogue.');
  }
  if (tools.length) {
    const [{ n }] = rowsOf<{ n: number }>(await db.execute(sql`SELECT COUNT(*)::int AS n FROM tools WHERE id IN (${sql.join(tools.map((one) => sql`${one}`), sql`, `)})`));
    if (n !== tools.length) refuse('tools', 'One of the tools is not listed.');
  }
  return { title, occupationId: occupationId as string | null, companyId: companyId as string | null, employer: employer || null, factoryId: factoryId as string | null, startedYear, endedYear, skills, tools };
}

/**
 * Add a role (`id` null) or change one, as a whole: its skills and tools are the lists sent. Its skills are marked
 * held on the person's list and its tools run for the skills they serve. 404 for a role that is not theirs.
 */
export async function saveExperience(userId: string, body: unknown, id: string | null): Promise<Experience> {
  const given = await readGiven(body);
  const saved = await db.transaction(async (tx) => {
    let roleId = id;
    if (roleId) {
      const changed = rowsOf<{ id: string }>(
        await tx.execute(sql`
          UPDATE user_experiences SET title = ${given.title}, occupation_id = ${given.occupationId}, company_id = ${given.companyId},
                 employer = ${given.employer}, factory_id = ${given.factoryId}, started_year = ${given.startedYear},
                 ended_year = ${given.endedYear}, updated_at = now()
          WHERE id = ${roleId} AND user_id = ${userId} RETURNING id`)
      );
      if (!changed.length) throw new RecordRefusal(404, 'That role is not on your profile.');
      await tx.execute(sql`DELETE FROM user_experience_skills WHERE experience_id = ${roleId}`);
      await tx.execute(sql`DELETE FROM user_experience_tools WHERE experience_id = ${roleId}`);
    } else {
      const [{ n }] = rowsOf<{ n: number }>(await tx.execute(sql`SELECT COUNT(*)::int AS n FROM user_experiences WHERE user_id = ${userId}`));
      if (n >= MOST_ROLES) throw new RecordRefusal(400, `A profile holds ${MOST_ROLES} roles at most.`);
      const [made] = rowsOf<{ id: string }>(
        await tx.execute(sql`
          INSERT INTO user_experiences (user_id, title, occupation_id, company_id, employer, factory_id, started_year, ended_year)
          VALUES (${userId}, ${given.title}, ${given.occupationId}, ${given.companyId}, ${given.employer}, ${given.factoryId}, ${given.startedYear}, ${given.endedYear})
          RETURNING id`)
      );
      roleId = made.id;
    }
    for (const skillId of given.skills) {
      await tx.execute(sql`INSERT INTO user_experience_skills (experience_id, skill_id) VALUES (${roleId}, ${skillId}) ON CONFLICT DO NOTHING`);
      // The role is the proof: the skill is held.
      await tx.execute(sql`
        INSERT INTO user_skills (user_id, skill_id, status) VALUES (${userId}, ${skillId}, 'held')
        ON CONFLICT (user_id, skill_id) DO UPDATE SET status = 'held', updated_at = now() WHERE user_skills.status <> 'held'`);
    }
    for (const toolId of given.tools) {
      await tx.execute(sql`INSERT INTO user_experience_tools (experience_id, tool_id) VALUES (${roleId}, ${toolId}) ON CONFLICT DO NOTHING`);
      // Run for each skill of the role it serves.
      await tx.execute(sql`
        INSERT INTO user_skill_tools (user_id, skill_id, tool_id)
        SELECT ${userId}, ts.skill_id, ts.tool_id FROM tool_skills ts
        INNER JOIN user_experience_skills es ON es.skill_id = ts.skill_id AND es.experience_id = ${roleId}
        WHERE ts.tool_id = ${toolId}
        ON CONFLICT DO NOTHING`);
    }
    return roleId as string;
  });
  const all = await listExperiences(userId);
  return all.find((role) => role.id === saved) as Experience;
}

/** Take a role off the profile. Its skills stay on the person's list. False when it was not theirs. */
export async function removeExperience(userId: string, id: string): Promise<boolean> {
  const gone = rowsOf<{ id: string }>(await db.execute(sql`DELETE FROM user_experiences WHERE id = ${id} AND user_id = ${userId} RETURNING id`));
  return gone.length > 0;
}
