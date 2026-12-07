import { sql, type SQL } from 'drizzle-orm';
import { COMPANY_TAGS, TAG_BY_CODE, TAG_BY_SUBSECTOR, tagBySlug } from '../../shared/tags.js';

/*
 * A factory's tag in SQL, read from the same tables as `factoryTags` in shared/tags.ts, so the lists the server
 * filters and the tags the client shows agree: its own NAICS code (the longest prefix in `TAG_BY_CODE`), else its
 * company's tags checked by hand (`COMPANY_TAGS`), else its subsector's (`TAG_BY_SUBSECTOR`).
 */

const quoted = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** The code table as the CASE reads it: longest prefix first, so the first that matches is the longest. */
export function tagCodeCases(): [prefix: string, tag: string][] {
  return TAG_BY_CODE.map(([prefix, ref]): [string, string] => [prefix, ref.tag]).sort((a, b) => b[0].length - a[0].length);
}

/** The tag a factory's own code gives it, as SQL text over a NAICS column: `CASE WHEN … LIKE '3364%' THEN 'aircraft' … END`. */
export function tagCaseSql(naicsColumn: string): string {
  const whens = tagCodeCases().map(([prefix, tag]) => `WHEN ${naicsColumn} LIKE ${quoted(prefix + '%')} THEN ${quoted(tag)}`);
  return `(CASE ${whens.join(' ')} END)`;
}

/** A tag slug the product filters by: one of the tags, never "Other", which is an admin's alone. */
export function filterTag(value: unknown): string | null {
  return typeof value === 'string' && value !== 'other' && tagBySlug(value) ? value : null;
}

const list = (values: string[]): SQL => sql.raw(values.length > 0 ? values.map(quoted).join(', ') : 'NULL');

/**
 * Whether the factory row `table` is under the tag `slug`. `companyName` is its company's name as SQL; by default
 * read from `companies` by the row's company_id.
 */
export function factoryUnderTag(table: string, slug: string, companyName?: SQL): SQL {
  const f = sql.identifier(table);
  const byCode = sql.raw(tagCaseSql(`trim("${table.replace(/"/g, '""')}".naics)`));
  const name = sql`lower(trim(COALESCE(${companyName ?? sql`(SELECT c_t.name FROM companies c_t WHERE c_t.id = ${f}.company_id)`}, '')))`;
  const checked = Object.keys(COMPANY_TAGS);
  const checkedWith = checked.filter((key) => COMPANY_TAGS[key].some((ref) => ref.tag === slug));
  const subsectorsWith = Object.entries(TAG_BY_SUBSECTOR).filter(([, ref]) => ref.tag === slug).map(([name]) => name);
  return sql`(
    ${byCode} = ${slug}
    OR (${byCode} IS NULL AND (
      ${name} IN (${list(checkedWith)})
      OR (${checked.length > 0 ? sql`${name} NOT IN (${list(checked)})` : sql`TRUE`} AND ${f}.primary_naics_description IN (${list(subsectorsWith)}))
    ))
  )`;
}

/**
 * A company's factories by their own six-digit code, for the tags its line says (`companyTagsFrom` in
 * shared/tags.ts): `[{ naics, n }]`, with `uncoded` the factories that carry none (they take the company's hand
 * tags, else its leading industry's). So a list, search and a company's page say the same of it.
 */
export function companyCodesSql(companyId: SQL): SQL {
  return sql`(SELECT COALESCE(json_agg(json_build_object('naics', cc.naics, 'n', cc.n)), '[]'::json)
              FROM (SELECT naics, COUNT(*)::int AS n FROM factories WHERE company_id = ${companyId} AND naics IS NOT NULL GROUP BY naics) cc)`;
}
export function companyUncodedSql(companyId: SQL): SQL {
  return sql`(SELECT COUNT(*)::int FROM factories WHERE company_id = ${companyId} AND naics IS NULL)`;
}
