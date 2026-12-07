import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db/index.js';
import { INDUSTRIES } from '../../shared/industry.js';
import { civilianCareer } from './military.js';
import { militaryCareersReaching } from './reach.js';
import { byCompanyStanding, companyStandings } from './industries.js';
import { jobIsOpen } from './openJobs.js';
import { rowsOf } from './rows.js';

/**
 * What stands around a company's factories, for Your company's Talent and
 * Supply (the owner's ask for American Housing): the factories of other
 * companies within a distance of any of its own, read from the data we hold.
 *
 * - Talent: for each of the company's roles that is a career, where people do
 *   that work nearby: the factories in the industries the career is typical
 *   of (`industry_occupations`, never a claim that a factory employs it), the
 *   people recorded there, the employers with the most, the open jobs for the
 *   career at other companies nearby, and the military careers that reach it.
 * - Supply: the factories nearby by industry: how many of each of the 21, and,
 *   for the industries asked for, the factories themselves, nearest first.
 *
 * A distance is to the nearest of the company's factories, in miles, as the
 * crow flies. A company with no factory on the map has nothing around it.
 */

export const WITHIN_CHOICES = [25, 50, 100, 200] as const;
export const WITHIN_DEFAULT = 50;
const EARTH_MILES = 3958.8;
const MOST_FACTORIES = 200;

export function readWithin(value: unknown): number {
  const n = Number(value);
  return (WITHIN_CHOICES as readonly number[]).includes(n) ? n : WITHIN_DEFAULT;
}

/**
 * The other companies' factories within `within` miles of the company's own, each with its distance to the nearest
 * of them, as a statement to build on: `near` (id, miles). A box around the company's factories is read first.
 */
function nearSql(companyId: string, within: number): SQL {
  return sql`
    own AS (SELECT lat, lng FROM factories WHERE company_id = ${companyId} AND lat IS NOT NULL AND lng IS NOT NULL),
    box AS (SELECT MIN(lat) - ${within}::float8 / 69.0 AS s, MAX(lat) + ${within}::float8 / 69.0 AS n,
                   MIN(lng) - ${within}::float8 / (69.0 * cos(radians(LEAST(ABS(MAX(lat)), 70)))) AS w,
                   MAX(lng) + ${within}::float8 / (69.0 * cos(radians(LEAST(ABS(MAX(lat)), 70)))) AS e FROM own),
    near AS (
      SELECT f.id, d.miles
      FROM factories f, box
      CROSS JOIN LATERAL (
        SELECT MIN(${EARTH_MILES}::float8 * 2 * asin(sqrt(power(sin(radians(f.lat - o.lat) / 2), 2)
               + cos(radians(o.lat)) * cos(radians(f.lat)) * power(sin(radians(f.lng - o.lng) / 2), 2)))) AS miles
        FROM own o
      ) d
      WHERE f.company_id <> ${companyId} AND f.lat BETWEEN box.s AND box.n AND f.lng BETWEEN box.w AND box.e
        AND d.miles <= ${within}::float8
    )`;
}

export interface NearFactory {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  industry: string | null;
  people: number | null;
  miles: number;
  company: { id: string; name: string; slug: string | null; domain: string | null };
}

export interface SupplyAnswer {
  within: number;
  /** Whether the company has a factory on the map: without one, nothing is around it. */
  placed: boolean;
  /** Each of the 21 with how many of its factories stand nearby, the most first; none with none. */
  industries: { slug: string; name: string; factories: number; people: number | null; counted: number }[];
  /** The factories of the industries asked for, nearest first. */
  factories: NearFactory[];
  /** How many there are of those, past the ones listed. */
  total: number;
}

async function placed(companyId: string): Promise<boolean> {
  const [row] = rowsOf<{ n: number }>(await db.execute(sql`SELECT COUNT(*)::int AS n FROM factories WHERE company_id = ${companyId} AND lat IS NOT NULL AND lng IS NOT NULL`));
  return Number(row?.n ?? 0) > 0;
}

export async function supplyAround(companyId: string, within: number, slugs: readonly string[]): Promise<SupplyAnswer> {
  if (!(await placed(companyId))) return { within, placed: false, industries: [], factories: [], total: 0 };
  const counts = rowsOf<{ industry: string; factories: number; people: number | null; counted: number }>(
    await db.execute(sql`
      WITH ${nearSql(companyId, within)}
      SELECT f.primary_naics_description AS industry, COUNT(*)::int AS factories,
             SUM(f.workforce_size) FILTER (WHERE f.workforce_size > 0)::int AS people,
             COUNT(*) FILTER (WHERE f.workforce_size > 0)::int AS counted
      FROM near INNER JOIN factories f ON f.id = near.id
      WHERE f.primary_naics_description IS NOT NULL
      GROUP BY f.primary_naics_description`)
  );
  const industries = INDUSTRIES.flatMap((industry) => {
    const row = counts.find((each) => each.industry === industry.name);
    return row ? [{ slug: industry.slug, name: industry.name, factories: Number(row.factories), people: row.people === null ? null : Number(row.people), counted: Number(row.counted) }] : [];
  }).sort((a, b) => b.factories - a.factories || a.name.localeCompare(b.name));
  const names = INDUSTRIES.filter((industry) => slugs.includes(industry.slug)).map((industry) => industry.name);
  if (names.length === 0) return { within, placed: true, industries, factories: [], total: 0 };
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      WITH ${nearSql(companyId, within)}
      SELECT f.id, f.name, f.city, f.state, f.primary_naics_description AS industry, f.workforce_size AS people, near.miles,
             c.id AS company_id, c.name AS company_name, c.slug AS company_slug, c.domain AS company_domain,
             COUNT(*) OVER ()::int AS total
      FROM near INNER JOIN factories f ON f.id = near.id INNER JOIN companies c ON c.id = f.company_id
      WHERE f.primary_naics_description IN (${sql.join(names.map((name) => sql`${name}`), sql`, `)})
      ORDER BY near.miles, f.workforce_size DESC NULLS LAST, f.name
      LIMIT ${MOST_FACTORIES}`)
  );
  return { within, placed: true, industries, factories: rows.map(nearFactory), total: Number(rows[0]?.total ?? 0) };
}

function nearFactory(row: Record<string, unknown>): NearFactory {
  return {
    id: String(row.id),
    name: String(row.name),
    city: row.city === null ? null : String(row.city),
    state: row.state === null ? null : String(row.state),
    industry: row.industry === null ? null : String(row.industry),
    people: row.people === null || row.people === undefined ? null : Number(row.people),
    miles: Math.round(Number(row.miles) * 10) / 10,
    company: { id: String(row.company_id), name: String(row.company_name), slug: row.company_slug === null ? null : String(row.company_slug), domain: row.company_domain === null ? null : String(row.company_domain) },
  };
}

export interface TalentRole {
  /** The role: a career the company has a version of. A role of the company's own has no career to read. */
  occupation: { id: string; title: string };
  /** The industries the career is typical of; empty where it is found in every industry. */
  industries: string[];
  /** Found in plants of every industry (maintenance, controls, quality): then every factory nearby counts. */
  everywhere: boolean;
  factories: number;
  people: number | null;
  counted: number;
  /** The employers nearby with the most people in those industries, in the one order of companies. */
  employers: { id: string; name: string; slug: string | null; domain: string | null; people: number | null; factories: number }[];
  /** Open jobs for the career at other companies nearby. */
  openJobs: number;
  /** Military careers whose skills cover a third or more of the career's path. */
  military: number;
}

export interface TalentAnswer {
  within: number;
  placed: boolean;
  roles: TalentRole[];
}

export async function talentAround(companyId: string, within: number): Promise<TalentAnswer> {
  const roles = rowsOf<{ id: string; title: string }>(
    await db.execute(sql`
      SELECT o.id, o.title FROM company_careers cc INNER JOIN occupations o ON o.id = cc.occupation_id
      WHERE cc.company_id = ${companyId} AND ${civilianCareer('o')} ORDER BY o.title`)
  );
  if (!(await placed(companyId))) return { within, placed: false, roles: [] };
  const out: TalentRole[] = [];
  for (const role of roles) {
    const typical = rowsOf<{ industry: string; common: boolean }>(
      await db.execute(sql`SELECT industry, common FROM industry_occupations WHERE occupation_id = ${role.id}`)
    );
    const everywhere = typical.some((row) => row.common);
    const industries = [...new Set(typical.filter((row) => !row.common).map((row) => row.industry))];
    // The factories nearby in the career's industries, by company, in the one order of companies.
    const inSet = (table: string) => {
      const f = sql.identifier(table);
      const industry = everywhere || industries.length === 0 ? sql`TRUE` : sql`${f}.primary_naics_description IN (${sql.join(industries.map((name) => sql`${name}`), sql`, `)})`;
      return sql`${f}.id IN (SELECT id FROM near) AND ${industry}`;
    };
    const employers = rowsOf<Record<string, unknown>>(
      await db.execute(sql`
        WITH ${nearSql(companyId, within)}
        SELECT c.id, c.name, c.slug, c.domain, st.people, st.factories, st.counted
        FROM (${companyStandings({ inSet })}) st INNER JOIN companies c ON c.id = st.company_id
        ORDER BY ${byCompanyStanding('st', sql`c.name`)}`)
    );
    const [jobs] = rowsOf<{ n: number }>(
      await db.execute(sql`
        WITH ${nearSql(companyId, within)}
        SELECT COUNT(*)::int AS n FROM jobs j INNER JOIN near ON near.id = j.factory_id
        WHERE j.occupation_id = ${role.id} AND ${jobIsOpen('j')}`)
    );
    const reaching = await militaryCareersReaching(role.id);
    const sum = (key: string) => employers.reduce((total, row) => total + Number(row[key] ?? 0), 0);
    const counted = sum('counted');
    out.push({
      occupation: role,
      industries,
      everywhere,
      factories: sum('factories'),
      people: counted > 0 ? sum('people') : null,
      counted,
      employers: employers.slice(0, 5).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        slug: row.slug === null ? null : String(row.slug),
        domain: row.domain === null ? null : String(row.domain),
        people: row.people === null ? null : Number(row.people),
        factories: Number(row.factories),
      })),
      openJobs: Number(jobs?.n ?? 0),
      military: reaching.length,
    });
  }
  return { within, placed: true, roles: out };
}
