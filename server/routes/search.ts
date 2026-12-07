import { Router, Request, Response } from 'express';
import { db } from '../db/index.js';
import { companies, factories, jobs, occupations, skills } from '../db/schema.js';
import { ilike, or, and, count, eq, sql, type AnyColumn } from 'drizzle-orm';
import { jobTextFilter, jobTextRank } from '../lib/jobSearch.js';
import { browsableCompanyFilter } from '../lib/companyFilters.js';
import { civilianCareer, findService, namedMilitaryCareers } from '../lib/military.js';
import { kindLine, namedService } from '../../shared/military.js';
import { companyInScope, factoryInScope } from '../lib/scope.js';
import { jobIsOpen, jobsInOrder } from '../lib/openJobs.js';
import { jobAsGiven } from '../lib/jobRows.js';
import { US_STATES } from '../../shared/states.js';
import { pageLimit } from '../lib/paging.js';
import { likeLiteral } from '../lib/like.js';
import { searchTools } from '../lib/tools.js';
import { byCompanyStanding, companyIndustry, companyStandings, searchIndustries } from '../lib/industries.js';
import { companyTagsFrom } from '../../shared/tags.js';
import { companyCodesSql, companyUncodedSql } from '../lib/tags.js';
import { makesLine } from '../../shared/newIndustries.js';
import { newIndustriesJson, searchNewIndustries } from '../lib/newIndustries.js';
import { formatCompanyName, formatFactoryName } from '../../shared/displayName.js';
import { jobPath } from '../../shared/jobs.js';
import { cityState } from '../../shared/places.js';
import { handle } from '../lib/auth.js';

const router = Router();

// Score a result based on how well it matches the query
// Lower score = better match (for sorting)
function getMatchScore(name: string, query: string): number {
  const nameLower = name.toLowerCase();
  const queryLower = query.toLowerCase();

  // Exact match
  if (nameLower === queryLower) return 0;

  // Starts with query
  if (nameLower.startsWith(queryLower)) return 1;

  // Word starts with query (e.g., "New York" matches "york")
  const words = nameLower.split(/\s+/);
  if (words.some(word => word.startsWith(queryLower))) return 2;

  // Contains query
  if (nameLower.includes(queryLower)) return 3;

  // Fallback
  return 4;
}

// Sort results by match quality, then alphabetically
function sortByRelevance<T extends { name: string }>(items: T[], query: string): T[] {
  return items.sort((a, b) => {
    const scoreA = getMatchScore(a.name, query);
    const scoreB = getMatchScore(b.name, query);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return a.name.localeCompare(b.name);
  });
}

interface SearchResultItem {
  id: string;
  name: string;
  type: 'companies' | 'factories' | 'occupations' | 'skills' | 'tools' | 'states' | 'jobs' | 'industries';
  subtitle?: string;
  meta?: string;
  /** Jobs only: the job's address (shared/jobs.ts). */
  href?: string;
  /** Companies only: the web domain their logo is looked up from. */
  domain?: string | null;
  /** Careers only: a military career the query named. It is first among the careers. */
  named?: true;
  /**
   * A named career the query can be nothing but (its code with a digit in it, or beside its service or its
   * system's word): its row leads the results, as a name typed whole does. Letters alone do not, since
   * companies' names begin with them too.
   */
  leads?: true;
  /** Companies only: the company is a military service, listed because the query is its name. */
  service?: true;
  /** Industries only: a new industry (a label given to companies by hand); `id` is its slug, and it opens the Companies list narrowed to it. */
  newIndustry?: true;
}

interface SearchResults {
  query: string;
  results: {
    companies: { count: number; items: SearchResultItem[] };
    factories: { count: number; items: SearchResultItem[] };
    occupations: { count: number; items: SearchResultItem[] };
    skills: { count: number; items: SearchResultItem[] };
    tools: { count: number; items: SearchResultItem[] };
    states: { count: number; items: SearchResultItem[] };
    jobs: { count: number; items: SearchResultItem[] };
    industries: { count: number; items: SearchResultItem[] };
  };
  totalCount: number;
}

// GET /api/search - Search across companies, factories, careers, skills, tools and states.
// Companies and factories only match in scope, so a hit never links to a
// detail page that would 404.
// Careers are civilian careers. With `military=named` (the header's search
// sends it; the map's never does: the map is where work is, and a military
// career has no plants) a military career the query names is listed too, first
// among the careers, its grey line its kind and code ("Navy rating · HT").
// What names one is `namedMilitaryCareers` (lib/military.ts): its code typed
// alone, or its service with words of its title, and never a plain title.
// A named career leads the results (`leads`) only when the query can be
// nothing else. With the same parameter a query that is a service's name and
// nothing else ("navy", "U.S. Navy", "usmc") lists the service first among the
// companies, its grey line "Military service": a service has no plants, so
// the search of manufacturers never finds it.
router.get('/', handle(async (req: Request, res: Response) => {
  const { q, types, limit = '5' } = req.query;

  if (!q || typeof q !== 'string' || q.trim().length === 0) {
    return res.status(400).json({ error: 'Query parameter "q" is required' });
  }

  // Capped, with the term's own LIKE wildcards made literal ("100%" is not "everything").
  const query = q.trim().slice(0, 80);
  const literal = likeLiteral(query);
  const searchPattern = `%${literal}%`;
  // The best matches must be chosen by the database, before the limit: with
  // 120 companies matching "texas", five arbitrary ones are not an answer.
  // Exact name, then a name that starts with the term, then a word that
  // starts with it, then anything that contains it; shorter names first.
  const byRelevanceRank = (column: AnyColumn) =>
    sql`CASE
          WHEN lower(${column}) = ${query.toLowerCase()} THEN 0
          WHEN ${column} ILIKE ${`${literal}%`} THEN 1
          WHEN ${column} ILIKE ${`% ${literal}%`} THEN 2
          ELSE 3
        END`;
  const byRelevance = (column: AnyColumn) =>
    sql`CASE
          WHEN lower(${column}) = ${query.toLowerCase()} THEN 0
          WHEN ${column} ILIKE ${`${literal}%`} THEN 1
          WHEN ${column} ILIKE ${`% ${literal}%`} THEN 2
          WHEN ${column} ILIKE ${searchPattern} THEN 3
          ELSE 4
        END, length(${column}), ${column}`;
  const maxLimit = pageLimit(limit, 5, 20);

  const typeFilter = types
    ? (types as string).split(',').map(t => t.trim())
    : ['companies', 'factories', 'occupations', 'skills', 'tools', 'states', 'jobs', 'industries'];

  const results: SearchResults = {
    query,
    results: {
      companies: { count: 0, items: [] },
      factories: { count: 0, items: [] },
      occupations: { count: 0, items: [] },
      skills: { count: 0, items: [] },
      tools: { count: 0, items: [] },
      states: { count: 0, items: [] },
      jobs: { count: 0, items: [] },
      industries: { count: 0, items: [] },
    },
    totalCount: 0,
  };

  // Search companies
  if (typeFilter.includes('companies')) {
    const [companyResults, companyCount] = await Promise.all([
      db
        .select({
          id: companies.id,
          name: companies.name,
          // The industry most of its plants are in; the free text on the row is not shown.
          industry: companyIndustry(sql`${companies.id}`),
          codes: sql<{ naics: string; n: number }[]>`${companyCodesSql(sql`${companies.id}`)}`,
          uncoded: sql<number>`${companyUncodedSql(sql`${companies.id}`)}`,
          domain: companies.domain,
          newIndustries: newIndustriesJson(),
        })
        .from(companies)
        .leftJoinLateral(sql`(${companyStandings({ of: sql`${companies.id}` })}) cs`, sql`TRUE`)
        .where(
          and(
            browsableCompanyFilter,
            companyInScope(),
            or(
              ilike(companies.name, searchPattern)
            )
          )
        )
        // Names that answer the term equally well stand in the order every list of companies has.
        .orderBy(byRelevanceRank(companies.name), byCompanyStanding('cs', sql`${companies.name}`))
        .limit(maxLimit),
      db
        .select({ count: count() })
        .from(companies)
        .where(
          and(
            browsableCompanyFilter,
            companyInScope(),
            or(
              ilike(companies.name, searchPattern)
            )
          )
        ),
    ]);

    const companyItems = companyResults.map((c) => ({
      id: c.id,
      name: c.name,
      type: 'companies' as const,
      // What it makes: its new industries where it has any, else its tags as its page says them (pooled from its
      // factories' own codes, else checked by hand, else its leading industry's), two at most, or no line.
      subtitle: makesLine(c.newIndustries, companyTagsFrom({ name: c.name, industry: c.industry, codes: c.codes, uncoded: c.uncoded })) ?? undefined,
      domain: c.domain,
    }));

    // The service the query names, and nothing else: its page is what was asked for.
    const serviceKey = req.query.military === 'named' ? namedService(query) : null;
    const service = serviceKey ? await findService(db, serviceKey) : null;
    const serviceItems: SearchResultItem[] = service
      ? [{ id: service.id, name: service.name, type: 'companies' as const, subtitle: 'Military service', domain: service.domain, service: true as const }]
      : [];

    results.results.companies = {
      count: (companyCount[0]?.count ?? 0) + serviceItems.length,
      items: serviceItems.concat(companyItems).slice(0, maxLimit), // already ranked by the database, the larger company first within a rank
    };
  }

  // Search factories
  if (typeFilter.includes('factories')) {
    const [factoryResults, factoryCount] = await Promise.all([
      db
        .select({
          id: factories.id,
          name: factories.name,
          city: factories.city,
          state: factories.state,
          companyName: companies.name,
        })
        .from(factories)
        .leftJoin(companies, eq(companies.id, factories.companyId))
        .where(
          and(
            factoryInScope(),
            or(
              ilike(factories.name, searchPattern),
              ilike(factories.city, searchPattern)
            )
          )
        )
        .orderBy(byRelevance(factories.name))
        .limit(maxLimit),
      db
        .select({ count: count() })
        .from(factories)
        .where(
          and(
            factoryInScope(),
            or(
              ilike(factories.name, searchPattern),
              ilike(factories.city, searchPattern)
            )
          )
        ),
    ]);

    // A plant's line is whose it is and where: "Tesla · Austin, TX". The
    // company is left out when the plant's own name already starts with it.
    const factoryItems = factoryResults.map((f) => {
      const company = f.companyName ? formatCompanyName(f.companyName) : null;
      const repeats = company !== null && formatFactoryName(f.name).toLowerCase().startsWith(company.toLowerCase());
      // Cities arrive in capitals ("ROUND ROCK"): a place is written one way (shared/places.ts).
      const place = cityState(f.city, f.state);
      return {
        id: f.id,
        name: f.name,
        type: 'factories' as const,
        subtitle: [repeats ? null : company, place].filter(Boolean).join(' · ') || undefined,
      };
    });

    results.results.factories = {
      count: factoryCount[0]?.count ?? 0,
      items: sortByRelevance(factoryItems, query),
    };
  }

  // Search careers: by title, by another name a career is known by (a title
  // folded into it, or an everyday name, in occupation_aliases), or by what
  // its description says. A career found by another name says which.
  if (typeFilter.includes('occupations')) {
    // Another name matches from the start of a word: "weld" finds "weld tech", not "seam welder".
    const nameStarts = sql`(a.alias_text ILIKE ${`${literal}%`} OR a.alias_text ILIKE ${`% ${literal}%`})`;
    const otherName = sql<string | null>`(
      SELECT a.alias_text FROM occupation_aliases a
      WHERE a.canonical_occupation_id = occupations.id AND ${nameStarts}
      ORDER BY (lower(a.alias_text) = ${query.toLowerCase()}) DESC, length(a.alias_text), a.alias_text LIMIT 1)`;
    const careerMatches = or(
      ilike(occupations.title, searchPattern),
      sql`EXISTS (SELECT 1 FROM occupation_aliases a WHERE a.canonical_occupation_id = occupations.id AND ${nameStarts})`,
      ilike(occupations.description, searchPattern)
    );
    const [named, occupationResults, occupationCount] = await Promise.all([
      req.query.military === 'named' ? namedMilitaryCareers(query) : [],
      db
        .select({
          id: occupations.id,
          title: occupations.title,
          description: occupations.description,
          otherName,
        })
        .from(occupations)
        .where(and(careerMatches, civilianCareer()))
        // A title that matches comes before a career found by another name (the name itself first, then one
        // that starts with the term), and that before one whose description mentions the term.
        .orderBy(
          sql`CASE WHEN ${occupations.title} ILIKE ${searchPattern} THEN 0 WHEN lower(${otherName}) = ${query.toLowerCase()} THEN 1 WHEN ${otherName} IS NOT NULL THEN 2 ELSE 3 END`,
          byRelevance(occupations.title)
        )
        .limit(maxLimit),
      db.select({ count: count() }).from(occupations).where(and(careerMatches, civilianCareer())),
    ]);

    const titled = (title: string) => title.toLowerCase().includes(query.toLowerCase());
    const occupationItems = occupationResults.map((o) => ({
      id: o.id,
      name: o.title,
      type: 'occupations' as const,
      // Found by another name: say which, so the result explains itself.
      subtitle: !titled(o.title) && o.otherName ? `Also called ${o.otherName}` : o.description || undefined,
      found: titled(o.title) ? 0 : o.otherName ? (o.otherName.toLowerCase() === query.toLowerCase() ? 1 : 2) : 3,
    }));

    // The military careers the query named come first: they are what was asked for.
    const namedItems: SearchResultItem[] = named.map((career) => ({
      id: career.id,
      name: career.title,
      type: 'occupations' as const,
      subtitle: kindLine(career.kind, career.code) ?? undefined,
      named: true as const,
      // Only a query that can be nothing else puts it ahead of the companies and plants.
      ...(career.sure && { leads: true as const }),
    }));
    const civilianItems: SearchResultItem[] = sortByRelevance(occupationItems.filter((item) => item.found === 0), query)
      .concat(occupationItems.filter((item) => item.found !== 0).sort((x, y) => x.found - y.found))
      .map(({ found: _found, ...item }) => item);
    results.results.occupations = {
      count: (occupationCount[0]?.count ?? 0) + named.length,
      items: namedItems.concat(civilianItems).slice(0, maxLimit),
    };
  }

  // Search skills: by name, by another name a skill is known by (a merged
  // or everyday name in skill_aliases), by what it is done with, by a tool
  // it is run on, or by the name of its group or domain. A result's grey line is its group.
  // The subqueries name the table outright: in a select list a column
  // reference is written bare, and "id" would then mean the alias's own.
  if (typeFilter.includes('skills')) {
    // Another name or a tool matches from the start of a word: "tig" finds
    // "Orbital TIG Welding", not "Deviation Investigation".
    const wordStart = (column: string) => sql`(${sql.raw(column)} ILIKE ${`${literal}%`} OR ${sql.raw(column)} ILIKE ${`% ${literal}%`})`;
    const otherName = sql<string | null>`(
      SELECT a.alias_text FROM skill_aliases a
      WHERE a.canonical_skill_id = skills.id AND ${wordStart('a.alias_text')}
      ORDER BY length(a.alias_text), a.alias_text LIMIT 1)`;
    const skillMatches = or(
      ilike(skills.name, searchPattern),
      sql`EXISTS (SELECT 1 FROM skill_aliases a WHERE a.canonical_skill_id = skills.id AND ${wordStart('a.alias_text')})`,
      sql`EXISTS (SELECT 1 FROM unnest(skills.tools) AS tool WHERE ${wordStart('tool')})`,
      // A tool it is run on: "haas" finds the skills run on a Haas.
      sql`EXISTS (SELECT 1 FROM tool_skills ts INNER JOIN tools t ON t.id = ts.tool_id WHERE ts.skill_id = skills.id AND ${wordStart('t.name')})`,
      sql`EXISTS (SELECT 1 FROM skill_groups sg INNER JOIN skill_domains sd ON sd.slug = sg.domain_slug
        WHERE sg.slug = skills.group_slug AND (sg.name ILIKE ${searchPattern} OR sd.name ILIKE ${searchPattern}))`
    );
    const [skillResults, skillCount] = await Promise.all([
      db
        .select({
          id: skills.id,
          name: skills.name,
          groupName: sql<string | null>`(SELECT sg.name FROM skill_groups sg WHERE sg.slug = skills.group_slug)`,
          otherName,
        })
        .from(skills)
        .where(skillMatches)
        // A name that matches comes before one found by its other name, its tools, its group or its domain.
        .orderBy(sql`CASE WHEN ${skills.name} ILIKE ${searchPattern} THEN 0 WHEN ${otherName} IS NOT NULL THEN 1 ELSE 2 END`, byRelevance(skills.name))
        .limit(maxLimit),
      db.select({ count: count() }).from(skills).where(skillMatches),
    ]);

    const named = (name: string) => name.toLowerCase().includes(query.toLowerCase());
    const skillItems = skillResults.map((s) => ({
      id: s.id,
      name: s.name,
      type: 'skills' as const,
      // Found by another name: say which, so the result explains itself.
      subtitle: !named(s.name) && s.otherName ? `Also called ${s.otherName}` : s.groupName || undefined,
      found: named(s.name) ? 0 : s.otherName ? 1 : 2,
    }));

    results.results.skills = {
      count: skillCount[0]?.count ?? 0,
      items: sortByRelevance(skillItems.filter((item) => item.found === 0), query)
        .concat(skillItems.filter((item) => item.found !== 0).sort((a, b) => a.found - b.found))
        .map(({ found: _found, ...item }) => item),
    };
  }

  // Tools: by name or another name, from the start of a word, the closest first. A
  // result's grey line is its company, or its maker's name.
  if (typeFilter.includes('tools')) {
    const found = await searchTools(query, 50);
    results.results.tools = {
      count: found.length,
      items: found.slice(0, maxLimit).map((tool) => ({
        id: tool.id,
        name: tool.name,
        type: 'tools' as const,
        subtitle: tool.company?.name ?? tool.companyAs ?? undefined,
      })),
    };
  }

  // States come from the fixed list (shared/states.ts), matched by name or
  // by the whole two-letter code. A state has no id of its own: its code
  // stands in, and the client opens it on the map.
  if (typeFilter.includes('states')) {
    const term = query.toLowerCase();
    const stateItems = US_STATES.filter(
      (s) => s.name.toLowerCase().includes(term) || s.code.toLowerCase() === term
    ).map((s) => ({ id: s.code, name: s.name, type: 'states' as const, subtitle: s.code }));

    results.results.states = {
      count: stateItems.length,
      items: sortByRelevance(stateItems, query).slice(0, maxLimit),
    };
  }

  // Open jobs, matched as the jobs list matches them: every word typed is in
  // the job's name, company, career, shift or place, or in the title its
  // employer posted it under (which is matched and never given: a row says the opening's own
  // name, read from it). The jobs whose standard rows say what was typed come first, then the newest.
  const jobFilter = typeFilter.includes('jobs') ? jobTextFilter(query) : null;
  const jobShownFirst = jobTextRank(query);
  if (jobFilter) {
    const open = and(jobIsOpen(), factoryInScope(), jobFilter);
    const [jobRows, jobCount] = await Promise.all([
      db
        // With the posted title, which is read for the opening's own name and never given (jobAsGiven in lib/jobRows.ts).
        .select({ id: jobs.id, serial: jobs.serial, title: jobs.title, postedAs: jobs.postedAs, companyName: companies.name, companySlug: companies.slug, occupationTitle: occupations.title, factoryName: factories.name, city: factories.city, state: factories.state })
        .from(jobs)
        .innerJoin(companies, eq(companies.id, jobs.companyId))
        .innerJoin(factories, eq(factories.id, jobs.factoryId))
        .innerJoin(occupations, eq(occupations.id, jobs.occupationId))
        .where(open)
        .orderBy(...(jobShownFirst ? [jobShownFirst] : []), jobsInOrder())
        .limit(maxLimit),
      db
        .select({ count: count() })
        .from(jobs)
        .innerJoin(companies, eq(companies.id, jobs.companyId))
        .innerJoin(factories, eq(factories.id, jobs.factoryId))
        .innerJoin(occupations, eq(occupations.id, jobs.occupationId))
        .where(open),
    ]);
    results.results.jobs = {
      count: jobCount[0]?.count ?? 0,
      // A job is named for its career, and its line leads with the opening's own name where it has one, so a job
      // found by a word of the title it was posted under ("starship") shows why it was found.
      items: jobRows.map(jobAsGiven).map((job) => ({
        id: job.id,
        name: job.title,
        type: 'jobs' as const,
        href: jobPath(job),
        ownName: job.ownName,
        subtitle: [job.ownName, job.companyName, cityState(job.city, job.state)].filter(Boolean).join(' · '),
      })),
    };
  }

  // Industries come from the fixed list of 21 (shared/industry.ts), matched
  // by name and by what they make. Like a state, an industry has no id of
  // its own: its slug stands in, and the client opens its page.
  // A new industry (a label given to companies by hand) is found by its name and listed with them, first: it
  // opens the Companies list narrowed to it.
  if (typeFilter.includes('industries')) {
    const [found, labels] = await Promise.all([searchIndustries(query, 21), searchNewIndustries(query, 3)]);
    const labelItems: SearchResultItem[] = labels.map((label) => ({
      id: label.slug,
      name: label.name,
      type: 'industries' as const,
      subtitle: `New industry · ${label.companies === 1 ? '1 company' : `${label.companies} companies`}`,
      newIndustry: true as const,
    }));
    results.results.industries = {
      count: found.length + labelItems.length,
      items: [
        ...labelItems,
        ...found.map((industry) => ({
          id: industry.slug,
          name: industry.name,
          type: 'industries' as const,
          subtitle: industry.summary ?? undefined,
        })),
      ].slice(0, maxLimit),
    };
  }

  // Calculate total count
  results.totalCount =
    results.results.companies.count +
    results.results.factories.count +
    results.results.occupations.count +
    results.results.skills.count +
    results.results.tools.count +
    results.results.states.count +
    results.results.jobs.count +
    results.results.industries.count;

  res.json(results);
}));

export default router;
