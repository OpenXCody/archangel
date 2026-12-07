import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db/index.js';
import type { Executor } from './audit.js';
import { browsableCompanyFilter } from './companyFilters.js';
import { companyInScope } from './scope.js';
import { int, rowsOf } from './rows.js';
import {
  MAX_NEW_INDUSTRIES,
  cleanNewIndustryName,
  closestNewIndustries,
  nearNewIndustry,
  newIndustrySlug,
  reservedNewIndustry,
  type NewIndustry,
} from '../../shared/newIndustries.js';

/**
 * New industries (migration 0120; the rules of a name are in shared/newIndustries.ts): the labels an admin gives a
 * company by hand, two at most, said in place of its tags wherever its tags are said.
 *
 * Reads: a company's labels inside any statement (`newIndustriesJson`), the list filter (`companyUnderNewIndustry`),
 * every label with how many companies carry it (`listNewIndustries`), the ones a typed name comes close to
 * (`similarNewIndustries`). Writes: a company's whole list (`setCompanyNewIndustries`, called by the company's own
 * write in records.ts, which audits it) and what a merge moves (`moveNewIndustries`). A label no company carries any
 * more is deleted by the database with its last link.
 */

/** A label with how many companies carry it. */
export interface CountedNewIndustry extends NewIndustry {
  companies: number;
}

/**
 * A company's labels as JSON in a select list or a hand-written statement: `[{ slug, name }]` in their order, `[]`
 * for none. `companyId` is the company's id as that statement writes it; a select list writes a column bare, so
 * the default names the table outright.
 */
export function newIndustriesJson(companyId: SQL = sql.raw('companies.id')): SQL<NewIndustry[]> {
  return sql<NewIndustry[]>`COALESCE((
    SELECT json_agg(json_build_object('slug', ni_l.slug, 'name', ni_l.name) ORDER BY cni_l.position)
    FROM company_new_industries cni_l
    INNER JOIN new_industries ni_l ON ni_l.id = cni_l.new_industry_id
    WHERE cni_l.company_id = ${companyId}), '[]'::json)`;
}

/** What `newIndustriesJson` gave, read from a hand-written statement's row. */
export function newIndustriesOfRow(value: unknown): NewIndustry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((each) => {
    const { slug, name } = (each ?? {}) as { slug?: unknown; name?: unknown };
    return typeof slug === 'string' && typeof name === 'string' ? [{ slug, name }] : [];
  });
}

/** One company's labels, in order. */
export async function newIndustriesOf(executor: Executor, companyId: string): Promise<NewIndustry[]> {
  return rowsOf<NewIndustry>(
    await executor.execute(sql`
      SELECT ni.slug, ni.name
      FROM company_new_industries cni
      INNER JOIN new_industries ni ON ni.id = cni.new_industry_id
      WHERE cni.company_id = ${companyId}
      ORDER BY cni.position`)
  ).map((row) => ({ slug: String(row.slug), name: String(row.name) }));
}

/** Whether a company carries the label with this slug: the Companies list's `?industry=` for a slug that is no tag's. */
export function companyUnderNewIndustry(slug: string, companyId: SQL = sql.raw('companies.id')): SQL {
  return sql`EXISTS (
    SELECT 1 FROM company_new_industries cni_f
    INNER JOIN new_industries ni_f ON ni_f.id = cni_f.new_industry_id
    WHERE cni_f.company_id = ${companyId} AND ni_f.slug = ${slug.toLowerCase()})`;
}

/**
 * Every label with how many companies carry it, the most carried first, then by name. The companies counted are
 * the ones the Companies list holds (browsable, in scope), so a label's figure is its list's; a label none of them
 * carries is left out.
 */
export async function listNewIndustries(): Promise<CountedNewIndustry[]> {
  return rowsOf(
    await db.execute(sql`
      SELECT ni.slug, ni.name, COUNT(*)::int AS companies
      FROM new_industries ni
      INNER JOIN company_new_industries cni ON cni.new_industry_id = ni.id
      INNER JOIN companies ON companies.id = cni.company_id
      WHERE ${browsableCompanyFilter} AND ${companyInScope()}
      GROUP BY ni.id
      ORDER BY COUNT(*) DESC, lower(ni.name)`)
  ).map((row) => ({ slug: String(row.slug), name: String(row.name), companies: int(row.companies) }));
}

/** Every label there is, with how many companies carry it of any kind: what a write is checked against. */
async function everyLabel(executor: Executor): Promise<(CountedNewIndustry & { id: string })[]> {
  return rowsOf(
    await executor.execute(sql`
      SELECT ni.id, ni.slug, ni.name, (SELECT COUNT(*)::int FROM company_new_industries cni WHERE cni.new_industry_id = ni.id) AS companies
      FROM new_industries ni
      ORDER BY lower(ni.name)`)
  ).map((row) => ({ id: String(row.id), slug: String(row.slug), name: String(row.name), companies: int(row.companies) }));
}

const publicLabel = ({ slug, name, companies }: CountedNewIndustry): CountedNewIndustry => ({ slug, name, companies });

/** What the field is told about a name being typed. */
export interface SimilarNewIndustries {
  /** The name as it would be kept, or null when it cannot be a label's. */
  name: string | null;
  /** Why it cannot be one: not a name, or already a tag's or an industry's. */
  problem: string | null;
  /** The label that already has this name, in any letter case. */
  existing: CountedNewIndustry | null;
  /** The labels it comes close to, the closest first. `near` marks the ones it may be a second spelling of. */
  similar: (CountedNewIndustry & { near: boolean })[];
}

/** The labels a typed name comes close to, for the admin's field. Nothing is written. */
export async function similarNewIndustries(typed: string): Promise<SimilarNewIndustries> {
  const labels = await everyLabel(db);
  const cleaned = cleanNewIndustryName(typed);
  const name = cleaned.name ?? null;
  const existing = name ? (labels.find((label) => label.name.toLowerCase() === name.toLowerCase()) ?? null) : null;
  const problem = cleaned.problem ?? (existing ? null : reservedNewIndustry(name ?? ''));
  return {
    name,
    problem,
    existing: existing ? publicLabel(existing) : null,
    similar: closestNewIndustries(typed, labels)
      .filter((label) => label.id !== existing?.id)
      .slice(0, 8)
      .map((label) => ({ ...publicLabel(label), near: nearNewIndustry(typed, label.name) })),
  };
}

/** The labels a search term names, the closest first: the header's search lists them among the industries. */
export async function searchNewIndustries(query: string, limit: number): Promise<CountedNewIndustry[]> {
  if (query.trim().length < 2) return [];
  return closestNewIndustries(query, await listNewIndustries()).slice(0, limit);
}

/** A change to a company's labels that cannot be made: the status and words to answer with. */
export interface LabelRefusal {
  status: 400 | 409;
  message: string;
  extra: Record<string, unknown>;
}

/** One label as a write names it: a name, and whether the writer insists it is new beside a near one. */
interface WantedLabel {
  name: string;
  insisted: boolean;
}

/**
 * A company's labels as its write sends them: `[name, …]`, two at most, each a name or `{ name, new: true }` for one
 * the admin insists is new beside a near label. Undefined when left out, `[]` to clear.
 */
export function readNewIndustries(value: unknown): WantedLabel[] | undefined | LabelRefusal {
  if (value === undefined) return undefined;
  if (value === null) return [];
  const refusal = (message: string, extra: Record<string, unknown> = {}): LabelRefusal => ({ status: 400, message, extra });
  if (!Array.isArray(value)) return refusal('New industries are a list of up to two names.');
  if (value.length > MAX_NEW_INDUSTRIES) return refusal('A company takes up to two new industries.');
  const wanted: WantedLabel[] = [];
  for (const item of value) {
    const given = item && typeof item === 'object' && !Array.isArray(item) ? (item as { name?: unknown; new?: unknown }) : { name: item, new: false };
    const cleaned = cleanNewIndustryName(given.name);
    if (cleaned.problem !== undefined) return refusal(cleaned.problem, typeof given.name === 'string' ? { name: given.name.slice(0, 80) } : {});
    // The same label twice is said once; two spellings of one ("Drone", "Drones") are a mistake to put right.
    if (wanted.some((each) => each.name.toLowerCase() === cleaned.name.toLowerCase())) continue;
    const twin = wanted.find((each) => nearNewIndustry(each.name, cleaned.name));
    if (twin) return refusal(`“${twin.name}” and “${cleaned.name}” read as one new industry. Give one of them.`, { name: cleaned.name });
    wanted.push({ name: cleaned.name, insisted: given.new === true });
  }
  return wanted;
}

/** One fixed key for pg_advisory_xact_lock: two writes that make labels take turns, so they cannot make "Drone" and "Drones" at once. */
const LABELS_LOCK = 4127120;

/**
 * Set a company's labels to exactly `wanted`, in order, inside the caller's transaction. A name some label already
 * has is that label; any other is made, unless it is a tag's or an industry's name (400) or comes near a label
 * that exists and the writer did not insist (409 with `similar`). Returns the names before and after, or the
 * refusal. The caller audits.
 */
export async function setCompanyNewIndustries(
  tx: Executor,
  companyId: string,
  wanted: WantedLabel[],
  actorId: string | null
): Promise<{ before: NewIndustry[]; after: NewIndustry[] } | { refusal: LabelRefusal }> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${LABELS_LOCK})`);
  const before = await newIndustriesOf(tx, companyId);
  const labels = await everyLabel(tx);
  const chosen: { id: string; slug: string; name: string }[] = [];
  for (const want of wanted) {
    const existing = labels.find((label) => label.name.toLowerCase() === want.name.toLowerCase());
    if (existing) {
      if (!chosen.some((each) => each.id === existing.id)) chosen.push(existing);
      continue;
    }
    const reserved = reservedNewIndustry(want.name);
    if (reserved) return { refusal: { status: 400, message: reserved, extra: { name: want.name } } };
    const slug = newIndustrySlug(want.name);
    const near = labels.filter((label) => nearNewIndustry(want.name, label.name));
    // Two names with one slug would share an address: the label that has it is the one to use.
    const sameAddress = labels.find((label) => label.slug === slug);
    if (sameAddress) {
      return {
        refusal: {
          status: 409,
          message: `“${sameAddress.name}” is already a new industry, and “${want.name}” would share its address. Use “${sameAddress.name}”.`,
          extra: { name: want.name, similar: [publicLabel(sameAddress)], insist: false },
        },
      };
    }
    if (near.length > 0 && !want.insisted) {
      return {
        refusal: {
          status: 409,
          message: `“${near[0].name}” is already a new industry. Use it, or say that “${want.name}” is a different one.`,
          extra: { name: want.name, similar: near.map(publicLabel), insist: true },
        },
      };
    }
    const [made] = rowsOf<{ id: string }>(
      await tx.execute(sql`INSERT INTO new_industries (slug, name, created_by) VALUES (${slug}, ${want.name}, ${actorId}) RETURNING id`)
    );
    const label = { id: String(made.id), slug, name: want.name, companies: 0 };
    labels.push(label);
    chosen.push(label);
  }

  // The links the company keeps stay where they are (deleting one would take a label carried by it alone);
  // the rest go, and each wanted label is put at its place.
  const keep = chosen.map((label) => label.id);
  await tx.execute(
    keep.length > 0
      ? sql`DELETE FROM company_new_industries WHERE company_id = ${companyId} AND new_industry_id NOT IN (${sql.join(keep.map((id) => sql`${id}`), sql`, `)})`
      : sql`DELETE FROM company_new_industries WHERE company_id = ${companyId}`
  );
  for (const [position, label] of chosen.entries()) {
    await tx.execute(sql`
      INSERT INTO company_new_industries (company_id, new_industry_id, position) VALUES (${companyId}, ${label.id}, ${position})
      ON CONFLICT (company_id, new_industry_id) DO UPDATE SET position = EXCLUDED.position`);
  }
  return { before, after: chosen.map(({ slug, name }) => ({ slug, name })) };
}

/**
 * A merge: the kept company takes the labels of the one merged into it where it has room, in their order, after its
 * own. The rest go with the merged company. Null when the merged company carried none.
 */
export async function moveNewIndustries(tx: Executor, fromId: string, intoId: string): Promise<{ before: string[]; after: string[]; left: string[] } | null> {
  const from = await newIndustriesOf(tx, fromId);
  if (from.length === 0) return null;
  const kept = await newIndustriesOf(tx, intoId);
  const after = [...kept];
  const left: string[] = [];
  for (const label of from) {
    if (after.some((each) => each.slug === label.slug)) continue;
    if (after.length >= MAX_NEW_INDUSTRIES) {
      left.push(label.name);
      continue;
    }
    // At the place that is free: the second, or the first for a company that carried none.
    await tx.execute(sql`
      INSERT INTO company_new_industries (company_id, new_industry_id, position)
      SELECT ${intoId}, ni.id, CASE WHEN EXISTS (SELECT 1 FROM company_new_industries x WHERE x.company_id = ${intoId} AND x.position = 0) THEN 1 ELSE 0 END
      FROM new_industries ni WHERE ni.slug = ${label.slug}`);
    after.push(label);
  }
  return { before: kept.map((label) => label.name), after: after.map((label) => label.name), left };
}
