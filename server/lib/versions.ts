import { and, eq, sql, type SQL } from 'drizzle-orm';
import { db, companies, companyCareers, companyMembers, jobs, occupations } from '../db/index.js';
import { civilianCareer, isService, notAnEmployerHere } from './military.js';
import { recordAudit, type Executor } from './audit.js';
import type { SessionUser } from './auth.js';
import { listOpenJobs } from './openJobs.js';
import { RecordRefusal } from './records.js';
import { rowsOf } from './rows.js';
import { companyInScope } from './scope.js';
import { byCompanyStanding, companyStandings } from './industries.js';
import { placeOf, placeSql, type SkillPlace } from './taxonomy.js';
import { routeJoins, routeOrder } from './route.js';
import { isUuid } from './writes.js';
import { OWN_ROLE_TITLE_MAX, OWN_ROLE_TITLE_MIN, VERSION_ADDED_MAX, VERSION_TOOLS_MAX, ownRoleTitle, versionTitle, type VersionOrigin } from '../../shared/versions.js';

/**
 * A company's version of a career: how the career is done at that company,
 * as changes against the standard (migration 0053).
 *
 * A version is a difference, never a copy of the path. It is read as the
 * career's own skills (occupation_skills), without the ones the company
 * leaves out, with the ones it adds; for a skill that has tools, the tools
 * the company runs. So it follows the standard: a skill that joins the
 * standard is in every version at once. A stored change that no longer
 * applies (a skill left out that the standard has since dropped, one added
 * that the standard has since taken up) is not read, raises nothing, and is
 * dropped the next time the version is saved.
 *
 * Tools hang on the version (company and career), not on a plant: see
 * `company_career_tools`. Nothing here is ever written for a company by us:
 * every write comes from one of its active members or from an admin, through
 * the routes in routes/versions.ts.
 */

export interface VersionCompany {
  id: string;
  name: string;
  slug: string | null;
  domain: string | null;
}

/** A version as a list names it: whose, of what, and how it differs. */
export interface VersionSummary {
  company: VersionCompany;
  occupation: { id: string; title: string };
  /** "Boeing CNC Operator". */
  title: string;
  /** How many skills it adds to the standard, and how many of the standard's it leaves out. */
  added: number;
  leftOut: number;
  /** The tools it runs, by name, each once. */
  tools: string[];
}

export interface VersionTool {
  id: string;
  name: string;
  slug: string;
  /** The company runs it. */
  runs: boolean;
}

export interface VersionSkill extends SkillPlace {
  id: string;
  name: string;
  /** How the skill is learned, in the catalogue's sentence. */
  howLearned: string | null;
  /** What the skill is, in the catalogue's words: the version's page previews a skill with it. */
  description: string | null;
  /** Not on the standard path: the company adds it. */
  added: boolean;
  /** Every tool of the skill, in the skill's order, each saying whether the company runs it. */
  tools: VersionTool[];
  /** Where the skill stands among all the version names, kept and left out together, in path order. */
  order: number;
}

/** One version as a path ready to draw. */
export interface Version {
  company: VersionCompany;
  occupation: { id: string; title: string; description: string | null };
  title: string;
  origin: VersionOrigin;
  updatedAt: string;
  /** The version's path: the standard's skills it keeps and the ones it adds, in path order. */
  skills: VersionSkill[];
  /** The standard's skills it leaves out, in path order. */
  leftOut: VersionSkill[];
  /** Published by the company (on the career's page, its own and beside its jobs); a draft is its people's alone. */
  published: boolean;
  /** The company's factories that have the role, and how many people each needs in it: for the company's people alone. */
  factories?: RoleFactory[];
}

/** One of a company's factories that has a role, and how many people it needs in it (null where the company has not said). */
export interface RoleFactory {
  factoryId: string;
  people: number | null;
}

/** The most factories a role is placed at in one save, and the most people a factory needs in one role. */
export const ROLE_FACTORIES_MAX = 300;
export const ROLE_PEOPLE_MAX = 100000;

/**
 * A company's own role as a path ready to draw: a role it hires for that is no
 * career of the catalogue (migration 0123). Read as a version with no standard:
 * every skill on it is the company's (`added`), and none is left out. Seen in
 * Your company alone: every public reader of a version joins its career.
 */
export interface OwnRole extends Omit<Version, 'occupation' | 'leftOut'> {
  occupation: null;
  /** The role, by its own id and name. */
  role: { id: string; title: string };
  leftOut: [];
}

/** The most skills a company's own role holds: a career's path is at most 34. */
export const OWN_ROLE_SKILLS_MAX = 60;

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** A company by its id or, as its page is addressed, its slug. Null when there is none. */
export async function findVersionCompany(executor: Executor, raw: unknown): Promise<VersionCompany | null> {
  if (typeof raw !== 'string') return null;
  const value = raw.toLowerCase();
  const by = isUuid(raw) ? eq(companies.id, raw) : SLUG_RE.test(value) ? eq(companies.slug, value) : null;
  if (!by) return null;
  const [row] = await executor
    .select({ id: companies.id, name: companies.name, slug: companies.slug, domain: companies.domain })
    .from(companies)
    .where(and(by, companyInScope()))
    .limit(1);
  return row ?? null;
}

/**
 * Whether skill `skill` is on the path of the version `cc` (a company_careers
 * row by that alias): one of the standard's that is not left out, or one the
 * version adds. Every reader of a version goes by this one rule.
 */
function onVersionPath(skill: SQL): SQL {
  return sql`(CASE WHEN EXISTS (SELECT 1 FROM occupation_skills vp_os WHERE vp_os.occupation_id = cc.occupation_id AND vp_os.skill_id = ${skill})
    THEN NOT EXISTS (SELECT 1 FROM company_career_skills vp_x WHERE vp_x.company_career_id = cc.id AND vp_x.skill_id = ${skill} AND vp_x.change = 'left_out')
    ELSE EXISTS (SELECT 1 FROM company_career_skills vp_x WHERE vp_x.company_career_id = cc.id AND vp_x.skill_id = ${skill} AND vp_x.change = 'added') END)`;
}

interface SummaryRow {
  company_id: string;
  company_name: string;
  slug: string | null;
  domain: string | null;
  occupation_id: string;
  title: string;
  added: number;
  left_out: number;
  tools: string[] | string;
}

/** The versions matching a condition over `cc` (company_careers), `c` (companies) and `o` (occupations). */
async function listVersions(where: SQL, order: SQL, limit: number): Promise<VersionSummary[]> {
  const rows = rowsOf<SummaryRow>(
    await db.execute(sql`
      SELECT c.id AS company_id, c.name AS company_name, c.slug, c.domain, o.id AS occupation_id, o.title,
        (SELECT COUNT(*)::int FROM company_career_skills x WHERE x.company_career_id = cc.id AND x.change = 'added'
           AND NOT EXISTS (SELECT 1 FROM occupation_skills os WHERE os.occupation_id = cc.occupation_id AND os.skill_id = x.skill_id)) AS added,
        (SELECT COUNT(*)::int FROM company_career_skills x WHERE x.company_career_id = cc.id AND x.change = 'left_out'
           AND EXISTS (SELECT 1 FROM occupation_skills os WHERE os.occupation_id = cc.occupation_id AND os.skill_id = x.skill_id)) AS left_out,
        (SELECT COALESCE(json_agg(g.name ORDER BY g.place), '[]'::json) FROM (
           -- Each name once, where it first stands on the path: in the skills' order, then the tools' own.
           SELECT r.name, MIN(r.place) AS place FROM (
             SELECT t.name, ROW_NUMBER() OVER (ORDER BY ${routeOrder()}, ts.position, lower(t.name)) AS place
             FROM company_career_tools cm
             INNER JOIN tools t ON t.id = cm.tool_id
             INNER JOIN tool_skills ts ON ts.tool_id = cm.tool_id AND ts.skill_id = cm.skill_id
             INNER JOIN skills s ON s.id = cm.skill_id
             LEFT JOIN skill_groups sg ON sg.slug = s.group_slug
             LEFT JOIN skill_domains sd ON sd.slug = sg.domain_slug
             WHERE cm.company_career_id = cc.id AND ${onVersionPath(sql`cm.skill_id`)}) r
           GROUP BY r.name) g) AS tools
      FROM company_careers cc
      INNER JOIN companies c ON c.id = cc.company_id
      INNER JOIN occupations o ON o.id = cc.occupation_id
      LEFT JOIN LATERAL (${companyStandings({ of: sql`c.id` })}) cs ON TRUE
      -- Lists are public: a draft is the company's own until it is published.
      WHERE ${where} AND cc.published_at IS NOT NULL AND ${companyInScope('c')}
      ORDER BY ${order}
      LIMIT ${limit}
    `)
  );
  return rows.map((row) => ({
    company: { id: row.company_id, name: row.company_name, slug: row.slug, domain: row.domain },
    occupation: { id: row.occupation_id, title: row.title },
    title: versionTitle(row.company_name, row.title),
    added: Number(row.added) || 0,
    leftOut: Number(row.left_out) || 0,
    tools: typeof row.tools === 'string' ? (JSON.parse(row.tools) as string[]) : (row.tools ?? []),
  }));
}

/** A company's versions, by career title. */
export function versionsOfCompany(companyId: string, limit = 200): Promise<VersionSummary[]> {
  return listVersions(sql`cc.company_id = ${companyId}`, sql`lower(o.title), o.id`, limit);
}

/** The companies with a version of a career, in the order every list of companies has. */
export function versionsOfCareer(occupationId: string, limit = 200): Promise<VersionSummary[]> {
  return listVersions(sql`cc.occupation_id = ${occupationId}`, sql`${byCompanyStanding('cs', sql`c.name`)}, c.id`, limit);
}

/**
 * A company's role as its own people list it (Your company, Roles): the career
 * it is the company's take on, how it stands against the standard, and its
 * skills, which is what the company's atlas lays over the wheel.
 */
export interface RoleSummary {
  /** The role's own id (company_careers). */
  id: string;
  /** Its name: its career's title, or for the company's own role, the name the company gave it. */
  title: string;
  /** The career it is the company's take on; null for the company's own role. */
  occupation: { id: string; title: string } | null;
  /** How many skills the standard career has. */
  standard: number;
  /** How many of the standard's skills the role uses. */
  used: number;
  /** How many skills on it are the company's own, beyond the standard. */
  own: number;
  /** The role's skills, the standard's it uses and its own, in path order. */
  skillIds: string[];
  /** The company's factories that have the role, with how many people each needs in it. */
  factories: RoleFactory[];
  /** Published (a version of a career only); a draft, and every own role, is the company's alone. */
  published: boolean;
}

/**
 * The roles of some companies, each company's by career title. A role is read
 * by the one rule every reader of a version goes by (`onVersionPath`), over
 * the skills the version touches.
 */
export async function rolesOfCompanies(companyIds: string[]): Promise<Map<string, RoleSummary[]>> {
  const byCompany = new Map<string, RoleSummary[]>();
  if (companyIds.length === 0) return byCompany;
  const rows = rowsOf<{ id: string; company_id: string; occupation_id: string | null; title: string; published: boolean; standard: number; on_path: [string, boolean][] | string }>(
    await db.execute(sql`
      SELECT cc.id, cc.company_id, o.id AS occupation_id, COALESCE(o.title, cc.title) AS title, (cc.published_at IS NOT NULL) AS published,
        (SELECT COUNT(*)::int FROM occupation_skills os WHERE os.occupation_id = cc.occupation_id) AS standard,
        (SELECT COALESCE(json_agg(json_build_array(p.id, p.standard) ORDER BY p.place), '[]'::json) FROM (
           SELECT s.id,
             EXISTS (SELECT 1 FROM occupation_skills os WHERE os.occupation_id = cc.occupation_id AND os.skill_id = s.id) AS standard,
             ROW_NUMBER() OVER (ORDER BY ${routeOrder()}) AS place
           FROM skills s
           ${routeJoins()}
           WHERE s.id IN (
               SELECT os.skill_id FROM occupation_skills os WHERE os.occupation_id = cc.occupation_id
               UNION
               SELECT x.skill_id FROM company_career_skills x WHERE x.company_career_id = cc.id)
             AND ${onVersionPath(sql`s.id`)}) p) AS on_path
      FROM company_careers cc
      -- A company's own role has no career: it is listed by its own name.
      LEFT JOIN occupations o ON o.id = cc.occupation_id
      WHERE cc.company_id IN (${sql.join(companyIds.map((id) => sql`${id}::uuid`), sql`, `)})
      ORDER BY lower(COALESCE(o.title, cc.title)), cc.id
    `)
  );
  for (const row of rows) {
    const onPath = typeof row.on_path === 'string' ? (JSON.parse(row.on_path) as [string, boolean][]) : (row.on_path ?? []);
    const used = onPath.filter(([, standard]) => standard).length;
    const role: RoleSummary = {
      id: String(row.id),
      title: String(row.title),
      occupation: row.occupation_id ? { id: String(row.occupation_id), title: String(row.title) } : null,
      standard: Number(row.standard) || 0,
      used,
      own: onPath.length - used,
      skillIds: onPath.map(([id]) => String(id)),
      factories: [],
      published: Boolean(row.published),
    };
    const list = byCompany.get(String(row.company_id));
    if (list) list.push(role);
    else byCompany.set(String(row.company_id), [role]);
  }
  // Each role's factories, where the factory is the role's company's.
  const placed = await roleFactoriesWhere(db, sql`cc.company_id IN (${sql.join(companyIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  for (const roles of byCompany.values()) for (const role of roles) role.factories = placed.get(role.id) ?? [];
  return byCompany;
}

interface HeadRow {
  id: string;
  origin: string;
  published: boolean;
  updated_at: Date | string;
  company_id: string;
  company_name: string;
  slug: string | null;
  domain: string | null;
  occupation_id: string;
  title: string;
  description: string | null;
}

/**
 * One version as a path ready to draw, or null when the company has none of that career. With `published`, a draft
 * is none: what every reader but the company's own people asks for.
 */
export async function readVersion(executor: Executor, companyId: string, occupationId: string, opts: { published?: boolean } = {}): Promise<Version | null> {
  const [head] = rowsOf<HeadRow>(
    await executor.execute(sql`
      SELECT cc.id, cc.origin, cc.updated_at, (cc.published_at IS NOT NULL) AS published, c.id AS company_id, c.name AS company_name, c.slug, c.domain,
             o.id AS occupation_id, o.title, o.description
      FROM company_careers cc
      INNER JOIN companies c ON c.id = cc.company_id
      INNER JOIN occupations o ON o.id = cc.occupation_id
      WHERE cc.company_id = ${companyId} AND cc.occupation_id = ${occupationId} AND ${companyInScope('c')}
        ${opts.published ? sql`AND cc.published_at IS NOT NULL` : sql``}
    `)
  );
  if (!head) return null;
  const { skills, leftOut } = await pathOf(executor, head.id, occupationId);
  return {
    company: { id: head.company_id, name: head.company_name, slug: head.slug, domain: head.domain },
    occupation: { id: head.occupation_id, title: head.title, description: head.description },
    title: versionTitle(head.company_name, head.title),
    origin: head.origin as VersionOrigin,
    updatedAt: new Date(head.updated_at).toISOString(),
    skills,
    leftOut,
    published: Boolean(head.published),
  };
}

/** One of a company's own roles as a path ready to draw, or null when the company has no such role. */
export async function readOwnRole(executor: Executor, companyId: string, roleId: string): Promise<OwnRole | null> {
  const [head] = rowsOf<Omit<HeadRow, 'occupation_id' | 'description'>>(
    await executor.execute(sql`
      SELECT cc.id, cc.origin, cc.updated_at, c.id AS company_id, c.name AS company_name, c.slug, c.domain, cc.title
      FROM company_careers cc
      INNER JOIN companies c ON c.id = cc.company_id
      WHERE cc.company_id = ${companyId} AND cc.id = ${roleId} AND cc.occupation_id IS NULL AND ${companyInScope('c')}
    `)
  );
  if (!head) return null;
  const { skills } = await pathOf(executor, head.id, null);
  return {
    company: { id: head.company_id, name: head.company_name, slug: head.slug, domain: head.domain },
    occupation: null,
    role: { id: head.id, title: head.title },
    title: head.title,
    origin: head.origin as VersionOrigin,
    updatedAt: new Date(head.updated_at).toISOString(),
    skills,
    leftOut: [],
    published: false,
    // Read by the company's people alone (routes/ownRoles.ts), so its factories come with it.
    factories: await roleFactoriesOf(executor, head.id),
  };
}

/**
 * Every skill a role touches, in path order: the standard's (none for the company's own role) and the ones it
 * adds; each kept skill with its tools, saying which the company runs, and the standard's it leaves out apart.
 */
async function pathOf(executor: Executor, roleId: string, occupationId: string | null): Promise<{ skills: VersionSkill[]; leftOut: VersionSkill[] }> {
  const head = { id: roleId };
  // Every skill the version touches: the standard's, and the ones it adds. In path order.
  const place = placeSql('s');
  const skillRows = rowsOf<{ id: string; name: string; how_learned: string | null; description: string | null; standard: boolean; change: string | null; level: unknown; group_slug: unknown; group_name: unknown; domain_slug: unknown; domain_name: unknown }>(
    await executor.execute(sql`
      SELECT s.id, s.name, s.how_learned, s.description, ${place.columns}, (os.skill_id IS NOT NULL) AS standard, x.change
      FROM skills s
      LEFT JOIN occupation_skills os ON os.skill_id = s.id AND os.occupation_id = ${occupationId}
      LEFT JOIN company_career_skills x ON x.skill_id = s.id AND x.company_career_id = ${head.id}
      ${place.joins}
      WHERE os.skill_id IS NOT NULL OR x.change = 'added'
      ORDER BY ${routeOrder()}
    `)
  );
  const toolRows = rowsOf<{ id: string; name: string; slug: string; skill_id: string; runs: boolean }>(
    await executor.execute(sql`
      SELECT t.id, t.name, t.slug, ts.skill_id, (cm.tool_id IS NOT NULL) AS runs
      FROM tool_skills ts
      INNER JOIN tools t ON t.id = ts.tool_id
      LEFT JOIN company_career_tools cm ON cm.tool_id = ts.tool_id AND cm.skill_id = ts.skill_id AND cm.company_career_id = ${head.id}
      WHERE ts.skill_id IN (
        SELECT os.skill_id FROM occupation_skills os WHERE os.occupation_id = ${occupationId}
        UNION
        SELECT x.skill_id FROM company_career_skills x WHERE x.company_career_id = ${head.id} AND x.change = 'added')
      ORDER BY ts.skill_id, ts.position, lower(t.name)
    `)
  );
  const toolsBySkill = new Map<string, VersionTool[]>();
  for (const row of toolRows) {
    const tool = { id: String(row.id), name: String(row.name), slug: String(row.slug), runs: Boolean(row.runs) };
    const list = toolsBySkill.get(String(row.skill_id));
    if (list) list.push(tool);
    else toolsBySkill.set(String(row.skill_id), [tool]);
  }

  const skills: VersionSkill[] = [];
  const leftOut: VersionSkill[] = [];
  for (const [order, row] of skillRows.entries()) {
    const standard = Boolean(row.standard);
    const out = standard && row.change === 'left_out';
    const skillTools = toolsBySkill.get(String(row.id)) ?? [];
    const skill: VersionSkill = {
      id: String(row.id),
      name: String(row.name),
      ...placeOf(row),
      howLearned: row.how_learned,
      description: row.description,
      added: !standard,
      // A skill that is left out runs nothing here, whatever was stored before it was.
      tools: out ? skillTools.map((tool) => ({ ...tool, runs: false })) : skillTools,
      order,
    };
    (out ? leftOut : skills).push(skill);
  }
  return { skills, leftOut };
}

/** The open jobs for a career at one company: what a version's page lists. */
export function versionJobs(companyId: string, occupationId: string) {
  return listOpenJobs(and(eq(jobs.companyId, companyId), eq(jobs.occupationId, occupationId)) as SQL);
}

/**
 * The skills a job for this career at this company starts from, when the
 * company has a version of the career: the version's path, each skill with its
 * level. Null when it has none, and the standard's skills are the start.
 */
export async function versionPathSkills(companyId: string, occupationId: string): Promise<{ skillId: string; level: number | null }[] | null> {
  const version = await readVersion(db, companyId, occupationId);
  return version ? version.skills.map((skill) => ({ skillId: skill.id, level: skill.level })) : null;
}

/** Whether the company has a version of the career: for a `SELECT` over jobs, as a column. */
export function hasVersionOf(companyId: SQL, occupationId: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM company_careers hv WHERE hv.company_id = ${companyId} AND hv.occupation_id = ${occupationId} AND hv.published_at IS NOT NULL)`;
}

/** The factories of the roles matching a condition over `cc` (company_careers), by role, each the role's company's, by name. */
async function roleFactoriesWhere(executor: Executor, where: SQL): Promise<Map<string, RoleFactory[]>> {
  const rows = rowsOf<{ role_id: string; factory_id: string; people: number | null }>(
    await executor.execute(sql`
      SELECT x.company_career_id AS role_id, x.factory_id, x.people
      FROM company_role_factories x
      INNER JOIN company_careers cc ON cc.id = x.company_career_id
      INNER JOIN factories f ON f.id = x.factory_id AND f.company_id = cc.company_id
      WHERE ${where}
      ORDER BY lower(f.name), f.id
    `)
  );
  const byRole = new Map<string, RoleFactory[]>();
  for (const row of rows) {
    const line = { factoryId: String(row.factory_id), people: row.people === null ? null : Number(row.people) };
    const list = byRole.get(String(row.role_id));
    if (list) list.push(line);
    else byRole.set(String(row.role_id), [line]);
  }
  return byRole;
}

/** One role's factories, for the company's people: what Your company's editor shows. */
export async function roleFactoriesOf(executor: Executor, roleId: string): Promise<RoleFactory[]> {
  return (await roleFactoriesWhere(executor, sql`cc.id = ${roleId}`)).get(roleId) ?? [];
}

/** A version's own id, by its company and career: what its factories hang on. Null when there is none. */
export async function versionRoleId(executor: Executor, companyId: string, occupationId: string): Promise<string | null> {
  const [row] = rowsOf<{ id: string }>(await executor.execute(sql`SELECT id FROM company_careers WHERE company_id = ${companyId} AND occupation_id = ${occupationId}`));
  return row ? String(row.id) : null;
}

/** The factories sent for a role: undefined when left out, null when it is not a list of { factoryId, people }. */
function readRoleFactories(value: unknown): RoleFactory[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > ROLE_FACTORIES_MAX) return null;
  const lines = new Map<string, RoleFactory>();
  for (const item of value as { factoryId?: unknown; people?: unknown }[]) {
    if (!item || !isUuid(item.factoryId)) return null;
    const people = item.people === null || item.people === undefined ? null : item.people;
    if (people !== null && !(Number.isInteger(people) && (people as number) >= 1 && (people as number) <= ROLE_PEOPLE_MAX)) return null;
    lines.set(item.factoryId, { factoryId: item.factoryId, people: people as number | null });
  }
  return [...lines.values()];
}

/** A role's factories in words, for the audit log: "Austin Plant: 12", or the name alone where no number is said. */
async function factoryWords(executor: Executor, lines: RoleFactory[]): Promise<string[]> {
  if (lines.length === 0) return [];
  const names = new Map(
    rowsOf<{ id: string; name: string }>(
      await executor.execute(sql`SELECT id, name FROM factories WHERE id IN (${sql.join(lines.map((line) => sql`${line.factoryId}::uuid`), sql`, `)})`)
    ).map((row) => [String(row.id), String(row.name)])
  );
  return lines.map((line) => `${names.get(line.factoryId) ?? line.factoryId}${line.people === null ? '' : `: ${line.people}`}`);
}

const FACTORIES_REFUSAL = `factories must be a list of { factoryId, people }, people a whole number from 1 to ${ROLE_PEOPLE_MAX.toLocaleString('en-US')} or null.`;

/** A role's factories, as the whole list it was given as: each must be the company's own. Inside the role's transaction. */
async function setRoleFactories(tx: Executor, roleId: string, companyId: string, lines: RoleFactory[]): Promise<void> {
  if (lines.length > 0) {
    const ours = rowsOf<{ id: string }>(
      await tx.execute(sql`SELECT id FROM factories WHERE company_id = ${companyId} AND id IN (${sql.join(lines.map((line) => sql`${line.factoryId}::uuid`), sql`, `)})`)
    );
    if (ours.length !== lines.length) throw new RecordRefusal(400, "Choose only the company's own factories.", { field: 'factories' });
  }
  const keep = lines.length > 0 ? sql`AND factory_id NOT IN (${sql.join(lines.map((line) => sql`${line.factoryId}::uuid`), sql`, `)})` : sql``;
  await tx.execute(sql`DELETE FROM company_role_factories WHERE company_career_id = ${roleId} ${keep}`);
  if (lines.length === 0) return;
  await tx.execute(sql`
    INSERT INTO company_role_factories (company_career_id, factory_id, people)
    VALUES ${sql.join(lines.map((line) => sql`(${roleId}::uuid, ${line.factoryId}::uuid, ${line.people}::int)`), sql`, `)}
    ON CONFLICT (company_career_id, factory_id) DO UPDATE SET people = EXCLUDED.people`);
}

// ---------------------------------------------------------------------------
// Writes: one of the company's active members, or an admin
// ---------------------------------------------------------------------------

/**
 * Whose word a write is. An admin who also belongs to the company writes as
 * one of its people; an admin who does not writes as an admin. (Whether the
 * person may write at all is `canManageCompany`, asked by the route.)
 */
async function originOf(executor: Executor, actor: SessionUser, companyId: string): Promise<VersionOrigin> {
  if (!actor.isAdmin) return 'member';
  const [row] = await executor
    .select({ status: companyMembers.status })
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, actor.id)))
    .limit(1);
  return row?.status === 'active' ? 'member' : 'admin';
}

/**
 * The audit line for an admin's write. A member's write is not in the audit
 * log, which is the record of what admins change: the version itself says who
 * last changed it and when (`updated_by`, `updated_at`).
 */
async function auditVersion(
  tx: Executor,
  actor: SessionUser,
  head: { companyId: string; companyName: string; careerTitle: string },
  action: string,
  detail: Record<string, unknown>
): Promise<void> {
  if (!actor.isAdmin) return;
  await recordAudit(tx, {
    actor,
    kind: 'company',
    recordId: head.companyId,
    recordName: `${head.companyName} · ${head.careerTitle}`,
    action,
    detail: { career: head.careerTitle, ...detail },
  });
}

/** What a version says, in words, for the audit log. */
function versionWords(version: Pick<Version, 'skills' | 'leftOut'>): { adds: string[]; leavesOut: string[]; runs: string[] } {
  return {
    adds: version.skills.filter((skill) => skill.added).map((skill) => skill.name),
    leavesOut: version.leftOut.map((skill) => skill.name),
    runs: version.skills.flatMap((skill) => skill.tools.filter((tool) => tool.runs).map((tool) => `${skill.name}: ${tool.name}`)),
  };
}

/**
 * Add a company's version of a career, with no changes yet. Throws
 * RecordRefusal: 404 for a company that is not there, 400 for a career that is
 * not, 409 (with `existing`) when the company already has one.
 */
export async function addVersion(actor: SessionUser, companyId: string, occupationId: unknown): Promise<Version> {
  if (!isUuid(occupationId)) throw new RecordRefusal(400, 'Choose a career.', { field: 'occupationId' });
  return db.transaction(async (tx) => {
    const [company] = await tx.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!company) throw new RecordRefusal(404, 'Company not found');
    // A service's careers are its own: it says nothing of how a civilian career is done.
    if (await isService(tx, company.id)) throw new RecordRefusal(400, notAnEmployerHere(company.name));
    const [career] = await tx
      .select({ id: occupations.id, title: occupations.title, service: occupations.serviceCompanyId })
      .from(occupations)
      .where(eq(occupations.id, occupationId))
      .limit(1);
    if (!career) throw new RecordRefusal(400, 'That career does not exist.', { field: 'occupationId' });
    // A military career is its service's own: no company has a version of it.
    if (career.service) throw new RecordRefusal(400, 'A military career has no company versions.', { field: 'occupationId' });
    const made = await tx
      .insert(companyCareers)
      .values({ companyId, occupationId, origin: await originOf(tx, actor, companyId), createdBy: actor.id, updatedBy: actor.id })
      .onConflictDoNothing()
      .returning({ id: companyCareers.id });
    if (made.length === 0) {
      throw new RecordRefusal(409, `${company.name} already has its version of ${career.title}.`, {
        existing: { companyId, occupationId, title: versionTitle(company.name, career.title) },
      });
    }
    await auditVersion(tx, actor, { companyId, companyName: company.name, careerTitle: career.title }, 'career version added', {});
    return (await readVersion(tx, companyId, occupationId)) as Version;
  });
}

/** A list of ids from a request body: undefined when left out, null when it is not a list of at most `max` ids. */
function readIds(value: unknown, max: number): string[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > max || !value.every(isUuid)) return null;
  return [...new Set(value as string[])];
}

/** The tools sent for a version: undefined when left out, null when it is not a list of at most `max` { skillId, toolId }. */
function readToolPairs(value: unknown, max: number): { skillId: string; toolId: string }[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > max) return null;
  const pairs = new Map<string, { skillId: string; toolId: string }>();
  for (const item of value as { skillId?: unknown; toolId?: unknown }[]) {
    if (!item || !isUuid(item.skillId) || !isUuid(item.toolId)) return null;
    pairs.set(`${item.skillId}:${item.toolId}`, { skillId: item.skillId, toolId: item.toolId });
  }
  return [...pairs.values()];
}

/**
 * Change a version: `added` (skills it adds), `leftOut` (skills of the
 * standard it leaves out), each a whole list of ids, and `tools` (the tools
 * it runs, a whole list of { skillId, toolId }), each optional; a list not sent stays as it is. Throws RecordRefusal,
 * naming the `field`:
 *   - only a skill on the career's standard path can be left out;
 *   - only a skill that exists can be added (one the standard already has is
 *     not an addition and is not stored);
 *   - only a tool of a skill on the version's path can be chosen, for that
 *     skill. A skill that leaves the path takes its tools with it.
 */
export async function changeVersion(actor: SessionUser, companyId: string, occupationId: string, body: unknown): Promise<Version> {
  const input = (body && typeof body === 'object' ? body : {}) as { added?: unknown; leftOut?: unknown; tools?: unknown; factories?: unknown; published?: unknown };
  const added = readIds(input.added, VERSION_ADDED_MAX);
  const leftOut = readIds(input.leftOut, 500);
  const toolPairs = readToolPairs(input.tools, VERSION_TOOLS_MAX);
  const factories = readRoleFactories(input.factories);
  if (added === null) throw new RecordRefusal(400, `added must be a list of at most ${VERSION_ADDED_MAX} skill ids.`, { field: 'added' });
  if (leftOut === null) throw new RecordRefusal(400, 'leftOut must be a list of skill ids.', { field: 'leftOut' });
  if (toolPairs === null) throw new RecordRefusal(400, `tools must be a list of at most ${VERSION_TOOLS_MAX} { skillId, toolId }.`, { field: 'tools' });
  if (factories === null) throw new RecordRefusal(400, FACTORIES_REFUSAL, { field: 'factories' });
  if (input.published !== undefined && typeof input.published !== 'boolean') throw new RecordRefusal(400, 'published must be true or false.', { field: 'published' });
  const published = input.published as boolean | undefined;
  if (added === undefined && leftOut === undefined && toolPairs === undefined && factories === undefined && published === undefined) throw new RecordRefusal(400, 'Nothing to change.');

  return db.transaction(async (tx) => {
    // The version is held, so two saves of it cannot cross.
    const [head] = rowsOf<{ id: string; company_name: string; title: string }>(
      await tx.execute(sql`
        SELECT cc.id, c.name AS company_name, o.title
        FROM company_careers cc
        INNER JOIN companies c ON c.id = cc.company_id
        INNER JOIN occupations o ON o.id = cc.occupation_id
        WHERE cc.company_id = ${companyId} AND cc.occupation_id = ${occupationId}
        FOR UPDATE OF cc
      `)
    );
    if (!head) throw new RecordRefusal(404, 'This company has no version of that career.');
    const before = actor.isAdmin ? await readVersion(tx, companyId, occupationId) : null;
    const placedBefore = actor.isAdmin && factories !== undefined ? await factoryWords(tx, await roleFactoriesOf(tx, head.id)) : null;

    if (added !== undefined || leftOut !== undefined || toolPairs !== undefined) await changePath(tx, head.id, occupationId, { added, leftOut, toolPairs });
    if (factories !== undefined) await setRoleFactories(tx, head.id, companyId, factories);
    // Published or a draft: a version published again keeps when it was first published.
    if (published === true) await tx.execute(sql`UPDATE company_careers SET published_at = COALESCE(published_at, now()) WHERE id = ${head.id}`);
    if (published === false) await tx.execute(sql`UPDATE company_careers SET published_at = NULL WHERE id = ${head.id}`);
    await tx.update(companyCareers).set({ updatedBy: actor.id, updatedAt: new Date() }).where(eq(companyCareers.id, head.id));

    const after: Version = { ...((await readVersion(tx, companyId, occupationId)) as Version), factories: await roleFactoriesOf(tx, head.id) };
    if (before) {
      const was = versionWords(before);
      const is = versionWords(after);
      const changes: Record<string, [string[], string[]]> = {};
      for (const key of ['adds', 'leavesOut', 'runs'] as const) {
        if (was[key].join('\n') !== is[key].join('\n')) changes[key] = [was[key], is[key]];
      }
      if (placedBefore) {
        const placed = await factoryWords(tx, after.factories ?? []);
        if (placedBefore.join('\n') !== placed.join('\n')) changes.factories = [placedBefore, placed];
      }
      if (before.published !== after.published) changes.published = [[String(before.published)], [String(after.published)]];
      // A save that changed nothing writes no line.
      if (Object.keys(changes).length > 0) {
        await auditVersion(tx, actor, { companyId, companyName: head.company_name, careerTitle: head.title }, 'career version changed', { changes });
      }
    }
    return after;
  });
}

/**
 * The changes to a role's path, inside its transaction: `added` (skills it adds), `leftOut` (skills of the standard it
 * leaves out; a company's own role has no standard, so none), each a whole list, and `tools` (the tools it runs, a
 * whole list of { skillId, toolId }); a list not sent stays as it is. A skill that leaves the path takes its tools.
 */
async function changePath(
  tx: Executor,
  roleId: string,
  occupationId: string | null,
  { added, leftOut, toolPairs, addedField = 'added' }: { added: string[] | undefined; leftOut: string[] | undefined; toolPairs: { skillId: string; toolId: string }[] | undefined; addedField?: string }
): Promise<void> {
  const head = { id: roleId };
  const standard = new Set(
    occupationId
      ? rowsOf<{ skill_id: string }>(await tx.execute(sql`SELECT skill_id FROM occupation_skills WHERE occupation_id = ${occupationId}`)).map((row) => String(row.skill_id))
      : []
  );
  const stored = rowsOf<{ skill_id: string; change: string }>(
    await tx.execute(sql`SELECT skill_id, change FROM company_career_skills WHERE company_career_id = ${head.id}`)
  );

  if (leftOut?.some((id) => !standard.has(id))) {
    throw new RecordRefusal(400, 'Only a skill on the standard path can be left out.', { field: 'leftOut' });
  }
  // A skill the standard already has is no addition: it is on the path as it is.
  const adding = added?.filter((id) => !standard.has(id));
  if (adding && adding.length > 0) {
    const known = rowsOf(await tx.execute(sql`SELECT id FROM skills WHERE id IN (${sql.join(adding.map((id) => sql`${id}::uuid`), sql`, `)})`));
    if (known.length !== adding.length) throw new RecordRefusal(400, 'One of the skills to add does not exist.', { field: addedField });
  }

  // The skills on the version's path once this is saved.
  const nowAdded = adding ?? stored.filter((row) => row.change === 'added' && !standard.has(String(row.skill_id))).map((row) => String(row.skill_id));
  const nowOut = new Set(leftOut ?? stored.filter((row) => row.change === 'left_out').map((row) => String(row.skill_id)));
  const path = new Set([...[...standard].filter((id) => !nowOut.has(id)), ...nowAdded]);

  let running: { tool_id: string; skill_id: string }[] | null = null;
  if (toolPairs) {
    running =
      toolPairs.length > 0
        ? rowsOf<{ tool_id: string; skill_id: string }>(
            await tx.execute(sql`SELECT ts.tool_id, ts.skill_id FROM tool_skills ts
              WHERE (ts.skill_id, ts.tool_id) IN (${sql.join(toolPairs.map((pair) => sql`(${pair.skillId}::uuid, ${pair.toolId}::uuid)`), sql`, `)})`)
          )
        : [];
    if (running.length !== toolPairs.length || running.some((tool) => !path.has(String(tool.skill_id)))) {
      throw new RecordRefusal(400, 'Choose only tools of the skills on this path.', { field: 'tools' });
    }
  }

  // The changes, each kind as the whole list it was given as.
  const replace = async (change: 'added' | 'left_out', ids: string[]) => {
    const keep = ids.length > 0 ? sql`AND skill_id NOT IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
    await tx.execute(sql`DELETE FROM company_career_skills WHERE company_career_id = ${head.id} AND change = ${change} ${keep}`);
    if (ids.length === 0) return;
    // A skill that carried the other kind of change (one that no longer applied) now carries this one.
    await tx.execute(sql`
      INSERT INTO company_career_skills (company_career_id, skill_id, change)
      VALUES ${sql.join(ids.map((id) => sql`(${head.id}::uuid, ${id}::uuid, ${change})`), sql`, `)}
      ON CONFLICT (company_career_id, skill_id) DO UPDATE SET change = EXCLUDED.change`);
  };
  if (adding) await replace('added', adding);
  if (leftOut) await replace('left_out', leftOut);

  if (running) {
    const keep =
      running.length > 0
        ? sql`AND (skill_id, tool_id) NOT IN (${sql.join(running.map((tool) => sql`(${tool.skill_id}::uuid, ${tool.tool_id}::uuid)`), sql`, `)})`
        : sql``;
    await tx.execute(sql`DELETE FROM company_career_tools WHERE company_career_id = ${head.id} ${keep}`);
    if (running.length > 0) {
      await tx.execute(sql`
        INSERT INTO company_career_tools (company_career_id, skill_id, tool_id)
        VALUES ${sql.join(running.map((tool) => sql`(${head.id}::uuid, ${tool.skill_id}::uuid, ${tool.tool_id}::uuid)`), sql`, `)}
        ON CONFLICT DO NOTHING`);
    }
  } else {
    // The tools stay as they are, but for a skill that has just left the path.
    const on = path.size > 0 ? sql`AND skill_id NOT IN (${sql.join([...path].map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
    await tx.execute(sql`DELETE FROM company_career_tools WHERE company_career_id = ${head.id} ${on}`);
  }
}

/** Delete a company's version of a career. Null when it had none. */
export async function removeVersion(actor: SessionUser, companyId: string, occupationId: string): Promise<{ title: string } | null> {
  return db.transaction(async (tx) => {
    const version = await readVersion(tx, companyId, occupationId);
    if (!version) return null;
    await tx.delete(companyCareers).where(and(eq(companyCareers.companyId, companyId), eq(companyCareers.occupationId, occupationId)));
    const words = versionWords(version);
    await auditVersion(tx, actor, { companyId, companyName: version.company.name, careerTitle: version.occupation.title }, 'career version deleted', {
      ...(words.adds.length > 0 ? { adds: words.adds } : {}),
      ...(words.leavesOut.length > 0 ? { leavesOut: words.leavesOut } : {}),
      ...(words.runs.length > 0 ? { runs: words.runs } : {}),
    });
    return { title: version.title };
  });
}

// ---------------------------------------------------------------------------
// A company's own roles (migration 0123): no career behind them, seen in Your company alone
// ---------------------------------------------------------------------------

/** A civilian career of the catalogue that has this name, as its title or another of its names, in any letter case. */
async function careerNamed(executor: Executor, title: string): Promise<{ id: string; title: string } | null> {
  const [row] = rowsOf<{ id: string; title: string }>(
    await executor.execute(sql`
      SELECT o.id, o.title FROM occupations o
      WHERE ${civilianCareer('o')}
        AND (lower(o.title) = lower(${title})
          OR EXISTS (SELECT 1 FROM occupation_aliases a WHERE a.canonical_occupation_id = o.id AND lower(a.alias_text) = lower(${title})))
      ORDER BY (lower(o.title) = lower(${title})) DESC, o.title
      LIMIT 1
    `)
  );
  return row ? { id: String(row.id), title: String(row.title) } : null;
}

/** The company's own role of this name (any letter case), but `except`. */
async function ownRoleNamed(executor: Executor, companyId: string, title: string, except?: string): Promise<{ id: string; title: string } | null> {
  const [row] = rowsOf<{ id: string; title: string }>(
    await executor.execute(sql`
      SELECT id, title FROM company_careers
      WHERE company_id = ${companyId} AND occupation_id IS NULL AND lower(title) = lower(${title}) ${except ? sql`AND id <> ${except}` : sql``}
      LIMIT 1
    `)
  );
  return row ? { id: String(row.id), title: String(row.title) } : null;
}

const TITLE_REFUSAL = `A role's name is ${OWN_ROLE_TITLE_MIN} to ${OWN_ROLE_TITLE_MAX} characters.`;

/**
 * A name a company's own role cannot take: a career's (that career is the role to take, and make the company's own
 * there: 409 with `career`), or another of its own roles' (409 with `existing`).
 */
async function refuseTakenName(executor: Executor, companyId: string, title: string, except?: string): Promise<void> {
  const career = await careerNamed(executor, title);
  if (career) throw new RecordRefusal(409, `${career.title} is a career already: choose it from the careers, and make it your own there.`, { field: 'title', career });
  const existing = await ownRoleNamed(executor, companyId, title, except);
  if (existing) throw new RecordRefusal(409, `There is a role called ${existing.title} already.`, { field: 'title', existing: { roleId: existing.id, title: existing.title } });
}

/**
 * Add one of a company's own roles, named, with no skills yet. Throws RecordRefusal: 404 for a company that is not
 * there, 400 (field `title`) for a name that is not 2 to 80 characters, 409 for a name that is taken
 * (`refuseTakenName`).
 */
export async function addOwnRole(actor: SessionUser, companyId: string, rawTitle: unknown): Promise<OwnRole> {
  const title = ownRoleTitle(rawTitle);
  if (!title) throw new RecordRefusal(400, TITLE_REFUSAL, { field: 'title' });
  return db.transaction(async (tx) => {
    const [company] = await tx.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!company) throw new RecordRefusal(404, 'Company not found');
    if (await isService(tx, company.id)) throw new RecordRefusal(400, notAnEmployerHere(company.name));
    await refuseTakenName(tx, companyId, title);
    const made = await tx
      .insert(companyCareers)
      .values({ companyId, occupationId: null, title, origin: await originOf(tx, actor, companyId), createdBy: actor.id, updatedBy: actor.id })
      .onConflictDoNothing()
      .returning({ id: companyCareers.id });
    // Two adds of one name at once: the second finds the first.
    if (made.length === 0) {
      await refuseTakenName(tx, companyId, title);
      throw new RecordRefusal(409, 'There is a role of that name already.', { field: 'title' });
    }
    await auditVersion(tx, actor, { companyId, companyName: company.name, careerTitle: title }, 'own role added', {});
    return (await readOwnRole(tx, companyId, made[0].id)) as OwnRole;
  });
}

/**
 * Change one of a company's own roles: `title` (its name), `skills` (every skill on it, a whole list of ids) and
 * `tools` (the tools it runs, a whole list of { skillId, toolId }), each optional; one not sent stays as it is.
 * Throws RecordRefusal naming the `field`, as `changeVersion` does, and 409 for a name that is taken.
 */
export async function changeOwnRole(actor: SessionUser, companyId: string, roleId: string, body: unknown): Promise<OwnRole> {
  const input = (body && typeof body === 'object' ? body : {}) as { title?: unknown; skills?: unknown; tools?: unknown; factories?: unknown };
  const skills = readIds(input.skills, OWN_ROLE_SKILLS_MAX);
  const toolPairs = readToolPairs(input.tools, VERSION_TOOLS_MAX);
  const factories = readRoleFactories(input.factories);
  const title = input.title === undefined ? undefined : ownRoleTitle(input.title);
  if (skills === null) throw new RecordRefusal(400, `skills must be a list of at most ${OWN_ROLE_SKILLS_MAX} skill ids.`, { field: 'skills' });
  if (toolPairs === null) throw new RecordRefusal(400, `tools must be a list of at most ${VERSION_TOOLS_MAX} { skillId, toolId }.`, { field: 'tools' });
  if (factories === null) throw new RecordRefusal(400, FACTORIES_REFUSAL, { field: 'factories' });
  if (title === null) throw new RecordRefusal(400, TITLE_REFUSAL, { field: 'title' });
  if (title === undefined && skills === undefined && toolPairs === undefined && factories === undefined) throw new RecordRefusal(400, 'Nothing to change.');

  return db.transaction(async (tx) => {
    // The role is held, so two saves of it cannot cross.
    const [head] = rowsOf<{ id: string; title: string; company_name: string }>(
      await tx.execute(sql`
        SELECT cc.id, cc.title, c.name AS company_name
        FROM company_careers cc
        INNER JOIN companies c ON c.id = cc.company_id
        WHERE cc.company_id = ${companyId} AND cc.id = ${roleId} AND cc.occupation_id IS NULL
        FOR UPDATE OF cc
      `)
    );
    if (!head) throw new RecordRefusal(404, 'This company has no such role.');
    const before = actor.isAdmin ? await readOwnRole(tx, companyId, roleId) : null;
    const placedBefore = before && factories !== undefined ? await factoryWords(tx, before.factories ?? []) : null;
    if (title !== undefined && title !== head.title) {
      await refuseTakenName(tx, companyId, title, head.id);
      await tx.update(companyCareers).set({ title }).where(eq(companyCareers.id, head.id));
    }
    if (skills !== undefined || toolPairs !== undefined) await changePath(tx, head.id, null, { added: skills, leftOut: undefined, toolPairs, addedField: 'skills' });
    if (factories !== undefined) await setRoleFactories(tx, head.id, companyId, factories);
    await tx.update(companyCareers).set({ updatedBy: actor.id, updatedAt: new Date() }).where(eq(companyCareers.id, head.id));

    const after = (await readOwnRole(tx, companyId, roleId)) as OwnRole;
    if (before) {
      const was = versionWords(before);
      const is = versionWords(after);
      const changes: Record<string, [string[], string[]] | [string, string]> = {};
      if (before.title !== after.title) changes.title = [before.title, after.title];
      for (const key of ['adds', 'runs'] as const) {
        if (was[key].join('\n') !== is[key].join('\n')) changes[key] = [was[key], is[key]];
      }
      if (placedBefore) {
        const placed = await factoryWords(tx, after.factories ?? []);
        if (placedBefore.join('\n') !== placed.join('\n')) changes.factories = [placedBefore, placed];
      }
      if (Object.keys(changes).length > 0) {
        await auditVersion(tx, actor, { companyId, companyName: head.company_name, careerTitle: after.title }, 'own role changed', { changes });
      }
    }
    return after;
  });
}

/** Delete one of a company's own roles. Null when the company has no such role. */
export async function removeOwnRole(actor: SessionUser, companyId: string, roleId: string): Promise<{ title: string } | null> {
  return db.transaction(async (tx) => {
    const role = await readOwnRole(tx, companyId, roleId);
    if (!role) return null;
    await tx.delete(companyCareers).where(and(eq(companyCareers.companyId, companyId), eq(companyCareers.id, roleId)));
    const words = versionWords(role);
    await auditVersion(tx, actor, { companyId, companyName: role.company.name, careerTitle: role.title }, 'own role deleted', {
      ...(words.adds.length > 0 ? { adds: words.adds } : {}),
      ...(words.runs.length > 0 ? { runs: words.runs } : {}),
    });
    return { title: role.title };
  });
}

// ---------------------------------------------------------------------------
// Merges (called by recordMerge.ts, inside its transaction)
// ---------------------------------------------------------------------------

/**
 * A company or a career that is merged into another takes its versions with
 * it. Where the kept record already has a version of the same career (or for
 * the same company), that one stands and the merged record's goes with it; so
 * does a company's own role whose name the kept company's own roles already have.
 */
export async function moveVersions(tx: Executor, kind: 'company' | 'career', fromId: string, intoId: string): Promise<void> {
  if (kind === 'company') {
    // An own role (no career) moves unless the kept company has an own role of its name.
    await tx.execute(sql`UPDATE company_careers x SET company_id = ${intoId} WHERE x.company_id = ${fromId}
      AND NOT EXISTS (SELECT 1 FROM company_careers y WHERE y.company_id = ${intoId}
        AND (y.occupation_id = x.occupation_id OR (x.occupation_id IS NULL AND y.occupation_id IS NULL AND lower(y.title) = lower(x.title))))`);
  } else {
    await tx.execute(sql`UPDATE company_careers x SET occupation_id = ${intoId} WHERE x.occupation_id = ${fromId}
      AND NOT EXISTS (SELECT 1 FROM company_careers y WHERE y.occupation_id = ${intoId} AND y.company_id = x.company_id)`);
  }
}

/**
 * The versions' part of merging skill `fromId` into `intoId`. Call it before
 * the paths are touched.
 *
 * A version's change to the merged skill becomes a change to the kept one,
 * unless the version already says something about the kept skill, or it left
 * the merged skill out of a path that also holds the kept one (the company
 * kept that skill, so it stays). The tools a version runs follow their tool
 * (mergeTools in lib/tools.ts).
 */
export async function mergeVersionSkills(tx: Executor, fromId: string, intoId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE company_career_skills x SET skill_id = ${intoId}
    WHERE x.skill_id = ${fromId}
      AND NOT EXISTS (SELECT 1 FROM company_career_skills y WHERE y.company_career_id = x.company_career_id AND y.skill_id = ${intoId})
      AND NOT (x.change = 'left_out' AND EXISTS (
        SELECT 1 FROM company_careers cc INNER JOIN occupation_skills os ON os.occupation_id = cc.occupation_id
        WHERE cc.id = x.company_career_id AND os.skill_id = ${intoId}))`);
}
