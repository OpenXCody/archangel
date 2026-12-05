import { Router, Request, Response } from 'express';
import { and, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { db, factories, companies, factoryOccupations, occupations, jobs } from '../db/index.js';
import { notAnEmployerHere } from '../lib/military.js';
import { uuidParam, uuidQuery } from '../middleware/validateUuid.js';
import { factoryInScope } from '../lib/scope.js';
import { OPEN_JOBS_SHOWN, countOpenJobs, jobIsOpen, listOpenJobs } from '../lib/openJobs.js';
import { packPins, type PinLabels, type PinPoints } from '../../shared/pins.js';
import { pageLimit, pageOffset } from '../lib/paging.js';
import { answerDuplicate, answerWriteError, coordinate, count, isUuid, optionalText, requiredText, stateCode } from '../lib/writes.js';
import { answerRefusal, changeRecord, recordAdded, removeRecord } from '../lib/records.js';
import { rowsOf } from '../lib/rows.js';
import { sourcesOf } from '../lib/sources.js';
import { ownCareers } from '../lib/careers.js';
import { factoryUnderTag, filterTag } from '../lib/tags.js';
import { adminSetFacts } from '../lib/provenance.js';
import { refuseDeleteWithJobs } from '../lib/writes.js';
import { containing } from '../lib/like.js';
import { handle } from '../lib/auth.js';
import { newIndustriesJson, newIndustriesOf } from '../lib/newIndustries.js';

/** A company with this many factories nationwide counts as established. */
const ESTABLISHED_MIN_SITES = 5;

const router = Router();
router.param('id', uuidParam);
router.use(uuidQuery('company'));

// GET /api/factories - List factories with offset-based pagination
router.get('/', handle(async (req: Request, res: Response) => {
  const { offset = '0', limit = '20', search, state, company, industry, sort = 'name', order = 'asc' } = req.query;
  const limitNum = pageLimit(limit, 20, 100);
  const offsetNum = pageOffset(offset);

  // Build where conditions. Public reads only ever see in-scope factories.
  const conditions: (SQL | undefined)[] = [factoryInScope()];

  if (search) {
    const searchTerm = containing(String(search));
    conditions.push(
      or(
        ilike(factories.name, searchTerm),
        ilike(factories.specialization, searchTerm),
        ilike(factories.description, searchTerm)
      )
    );
  }

  if (state) {
    conditions.push(eq(factories.state, state as string));
  }

  if (company) {
    conditions.push(eq(factories.companyId, company as string));
  }

  const tag = filterTag(industry);
  if (tag) {
    // A tag (`?industry=aircraft`): the factory's own, read as `factoryTags` reads it (server/lib/tags.ts).
    conditions.push(factoryUnderTag('factories', tag));
  } else if (industry) {
    // Else an industry by the name a factory carries (its NAICS description), or the older specialization column.
    conditions.push(or(eq(factories.primaryNaicsDescription, industry as string), eq(factories.specialization, industry as string)));
  }

  // Get total count
  const whereClause = sql`${sql.join(conditions, sql` AND `)}`;
  const countResult = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(factories)
    .where(whereClause);
  const total = countResult[0]?.count ?? 0;

  // Build order by clause
  // The name as it is shown: without the registry number some rows carry
  // in front ("105123 - Caterpillar"), and whatever its case.
  const shownName = sql`lower(regexp_replace(${factories.name}, '^#?[0-9]+ +[-–] *', ''))`;
  let orderByClause;
  if (sort === 'workforceSize') {
    // Plants with a known headcount first, largest first (or smallest
    // first); the rest after them, by name.
    orderByClause = order === 'desc'
      ? sql`${factories.workforceSize} DESC NULLS LAST, ${shownName} ASC, ${factories.id}`
      : sql`${factories.workforceSize} ASC NULLS LAST, ${shownName} ASC, ${factories.id}`;
  } else {
    orderByClause = order === 'desc' ? sql`${shownName} DESC, ${factories.id}` : sql`${shownName} ASC, ${factories.id}`;
  }

  // Each factory with its company's name and domain.
  const result = await db
    .select({
      id: factories.id,
      name: factories.name,
      companyId: factories.companyId,
      companyName: sql<string>`(SELECT name FROM companies WHERE companies.id = factories.company_id)`,
      companyDomain: sql<string | null>`(SELECT domain FROM companies WHERE companies.id = factories.company_id)`,
      specialization: factories.specialization,
      industry: factories.primaryNaicsDescription,
      naics: factories.naics,
      city: factories.city,
      description: factories.description,
      latitude: factories.latitude,
      longitude: factories.longitude,
      state: factories.state,
      workforceSize: factories.workforceSize,
      workforceYear: factories.workforceYear,
      workforceSource: factories.workforceSource,
      workforceNote: factories.workforceNote,
      products: factories.products,
      openedYear: factories.openedYear,
      status: factories.status,
      curated: factories.curated,
      openPositions: factories.openPositions,
      createdAt: factories.createdAt,
      // Its company's new industries ([] for none): where it has any, the row says them in place of the factory's tags.
      newIndustries: newIndustriesJson(sql.raw('factories.company_id')),
    })
    .from(factories)
    .where(whereClause)
    .orderBy(orderByClause)
    .limit(limitNum)
    .offset(offsetNum);

  const hasMore = offsetNum + result.length < total;

  res.json({
    data: result,
    total,
    offset: offsetNum,
    limit: limitNum,
    hasMore,
  });
}));

// The pins, packed (shared/pins.ts): every factory the filters allow, in two parts. The whole country is read once
// and kept for a minute, so the points and the labels asked for one after the other are one reading of the data
// (the labels' `version` must match the points').
const PINS_KEPT_MS = 60_000;
const pinsKept = new Map<string, { at: number; packed: Promise<{ points: PinPoints; labels: PinLabels }> }>();

function readPins(states: unknown, company: unknown): Promise<{ points: PinPoints; labels: PinLabels }> {
  const key = `${String(states ?? '')}|${String(company ?? '')}`;
  const kept = pinsKept.get(key);
  if (kept && Date.now() - kept.at < PINS_KEPT_MS) return kept.packed;
  const packed = packedPins(states, company);
  pinsKept.set(key, { at: Date.now(), packed });
  packed.catch(() => pinsKept.delete(key));
  return packed;
}

async function packedPins(states: unknown, company: unknown): Promise<{ points: PinPoints; labels: PinLabels }> {

  // Build where conditions. Public reads only ever see in-scope factories.
  const conditions: (SQL | undefined)[] = [factoryInScope()];

  // Support multiple states as comma-separated string
  if (states) {
    const stateList = (states as string).split(',').map(s => s.trim()).filter(Boolean);
    if (stateList.length === 1) {
      conditions.push(eq(factories.state, stateList[0]));
    } else if (stateList.length > 1) {
      conditions.push(sql`${factories.state} IN (${sql.join(stateList.map(s => sql`${s}`), sql`, `)})`);
    }
  }

  if (company) {
    conditions.push(eq(factories.companyId, company as string));
  }

  // One row per factory, carrying everything a pin and its hover card show,
  // so hovering never has to fetch. `sites` is how many factories the
  // company has nationwide; with `featured` it gives each pin a tier.
  // Counted once per query, then joined: a count per row was a second per request.
  const siteCounts = db
    .select({ companyId: factories.companyId, sites: sql<number>`COUNT(*)::int`.as('sites') })
    .from(factories)
    .groupBy(factories.companyId)
    .as('site_counts');
  const openJobCounts = db
    .select({ factoryId: jobs.factoryId, openJobs: sql<number>`COUNT(*)::int`.as('open_jobs') })
    .from(jobs)
    .where(jobIsOpen())
    .groupBy(jobs.factoryId)
    .as('open_job_counts');

  const result = await db
    .select({
      id: factories.id,
      name: factories.name,
      companyId: factories.companyId,
      companyName: companies.name,
      featured: companies.featured,
      sites: siteCounts.sites,
      industry: sql<string | null>`COALESCE(${factories.primaryNaicsDescription}, ${factories.specialization})`,
      latitude: factories.latitude,
      longitude: factories.longitude,
      city: factories.city,
      state: factories.state,
      openJobs: openJobCounts.openJobs,
      // Its six-digit code, so the map tags it as its page does (shared/tags.ts).
      naics: factories.naics,
    })
    .from(factories)
    .leftJoin(companies, eq(factories.companyId, companies.id))
    .leftJoin(siteCounts, eq(siteCounts.companyId, factories.companyId))
    .leftJoin(openJobCounts, eq(openJobCounts.factoryId, factories.id))
    .where(and(...conditions));

  return packPins(
      result.map((factory) => ({
        ...factory,
        // 2: a featured employer. 1: an established company (five or more
        // factories nationwide). 0: everything else.
        tier: factory.featured ? 2 : (factory.sites ?? 1) >= ESTABLISHED_MIN_SITES ? 1 : 0,
        openJobs: factory.openJobs ?? 0,
      })),
  );
}

// GET /api/factories/pins - the points the map draws, first.
router.get('/pins', handle(async (req: Request, res: Response) => {
  res.json((await readPins(req.query.states, req.query.company)).points);
}));

// GET /api/factories/pins/labels?v= - each pin's id, name and town, and the companies' names, in the points' order.
// Asked for with the points' version: an answer of another version is 409, and the map asks for both again.
router.get('/pins/labels', handle(async (req: Request, res: Response) => {
  const { labels } = await readPins(req.query.states, req.query.company);
  if (typeof req.query.v === 'string' && req.query.v !== labels.version) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(409).json({ error: 'The pins changed: ask for them again.', version: labels.version });
    return;
  }
  res.json(labels);
}));


// GET /api/factories/:id - Get single factory with relationships
router.get('/:id', handle(async (req: Request, res: Response) => {
  const { id } = req.params;

  // Get factory with company info
  const factoryResult = await db
    .select({
      id: factories.id,
      name: factories.name,
      companyId: factories.companyId,
      specialization: factories.specialization,
      description: factories.description,
      latitude: factories.latitude,
      longitude: factories.longitude,
      address: factories.address,
      city: factories.city,
      state: factories.state,
      industry: factories.primaryNaicsDescription,
      naics: factories.naics,
      workforceSize: factories.workforceSize,
      workforceYear: factories.workforceYear,
      workforceSource: factories.workforceSource,
      workforceNote: factories.workforceNote,
      products: factories.products,
      openedYear: factories.openedYear,
      status: factories.status,
      curated: factories.curated,
      openPositions: factories.openPositions,
      createdAt: factories.createdAt,
    })
    .from(factories)
    .where(and(eq(factories.id, id), factoryInScope()));

  if (factoryResult.length === 0) {
    // A plant that was merged into another: its old address leads to the one kept (record_merges).
    const [now] = rowsOf<{ id: string }>(
      await db.execute(sql`
        SELECT f.id FROM record_merges m JOIN factories f ON f.id = record_now('factory', m.from_id)
        WHERE m.kind = 'factory' AND m.from_id = ${id} AND ${factoryInScope('f')}`)
    );
    if (now) {
      res.redirect(301, `/api/factories/${now.id}`);
      return;
    }
    res.status(404).json({ error: 'Factory not found' });
    return;
  }

  const factory = factoryResult[0];

  // The company behind this site, with enough of its profile that the
  // factory's panel can introduce it: logo, description, how big it is.
  // `nearby` is its other sites, closest first.
  let company = null;
  let nearby: { id: string; name: string; city: string | null; state: string | null; latitude: string; longitude: string }[] = [];
  if (factory.companyId) {
    const [companyRow] = await db
      .select({
        id: companies.id,
        name: companies.name,
        slug: companies.slug,
        domain: companies.domain,
        featured: companies.featured,
        industry: companies.industry,
        description: companies.description,
      })
      .from(companies)
      .where(eq(companies.id, factory.companyId));
    if (companyRow) {
      const [footprint] = await db
        .select({
          siteCount: sql<number>`COUNT(*)::int`,
          stateCount: sql<number>`COUNT(DISTINCT ${factories.state})::int`,
        })
        .from(factories)
        .where(and(eq(factories.companyId, companyRow.id), factoryInScope()));
      company = { ...companyRow, siteCount: footprint?.siteCount ?? 1, stateCount: footprint?.stateCount ?? 1 };

      const lat = parseFloat(factory.latitude);
      const lng = parseFloat(factory.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng) && company.siteCount > 1) {
        // Coordinates are stored as text; only well-formed ones are cast.
        const numeric = sql`'^-?[0-9]+(\\.[0-9]+)?$'`;
        nearby = await db
          .select({
            id: factories.id,
            name: factories.name,
            city: factories.city,
            state: factories.state,
            latitude: factories.latitude,
            longitude: factories.longitude,
          })
          .from(factories)
          .where(
            and(
              eq(factories.companyId, companyRow.id),
              sql`${factories.id} <> ${id}`,
              sql`${factories.latitude} ~ ${numeric} AND ${factories.longitude} ~ ${numeric}`,
              factoryInScope()
            )
          )
          .orderBy(
            sql`POWER(${factories.latitude}::float8 - ${lat}, 2) + POWER((${factories.longitude}::float8 - ${lng}) * COS(RADIANS(${lat})), 2)`
          )
          .limit(5);
      }
    }
  }

  // Get occupations at this factory with headcount
  const factoryOccupationsResult = await db
    .select({
      id: occupations.id,
      title: occupations.title,
      onetCode: occupations.onetCode,
      headcount: factoryOccupations.headcount,
      avgSalaryMin: factoryOccupations.avgSalaryMin,
      avgSalaryMax: factoryOccupations.avgSalaryMax,
    })
    .from(factoryOccupations)
    .innerJoin(occupations, eq(factoryOccupations.occupationId, occupations.id))
    .where(eq(factoryOccupations.factoryId, id));

  // The careers typical of its industry, when none is recorded for it. No
  // public surface about the factory shows them (its page and its panel
  // list only its own careers, `careers` below): they are what the job form
  // offers first to someone posting a job at a factory with none recorded.
  const industryName = factory.industry;
  const typicalCareers =
    factoryOccupationsResult.length === 0 && industryName
      ? rowsOf(
          await db.execute(sql`
            SELECT o.id, o.title
            FROM industry_occupations io
            INNER JOIN occupations o ON o.id = io.occupation_id
            WHERE io.industry = ${industryName}
            ORDER BY io.rank ASC
            LIMIT 10
          `)
        ).map((r) => ({ id: String(r.id), title: String(r.title) }))
      : [];

  res.json({
    ...factory,
    company,
    // Its company's new industries ([] for none), said in place of the factory's tags where there are any.
    newIndustries: factory.companyId ? await newIndustriesOf(db, factory.companyId) : [],
    // Where its facts came from, for the foot of the page.
    sources: await sourcesOf('factories', id),
    nearby,
    typicalCareers,
    occupations: factoryOccupationsResult,
    // The careers it has, its own only: those of its open jobs, its company's versions, those recorded for it.
    careers: await ownCareers({ factoryId: id, companyId: factory.companyId ?? null }),
    jobs: await listOpenJobs(eq(jobs.factoryId, id), OPEN_JOBS_SHOWN),
    // How many are open in all: the page lists the newest few and links to the rest.
    openJobCount: await countOpenJobs(eq(jobs.factoryId, id)),
  });
}));

const FACTORY_NEEDS =
  'A factory needs a company, a name, a state, a latitude from -90 to 90 and a longitude from -180 to 180.';

// POST /api/factories - Create factory
router.post('/', async (req: Request, res: Response) => {
  try {
    const { companyId, name, specialization, description, latitude, longitude, workforceSize, openPositions } = req.body;

    const cleanName = requiredText(name, 300);
    const lat = coordinate(latitude, 'latitude');
    const lng = coordinate(longitude, 'longitude');
    const state = stateCode(req.body?.state);
    const city = optionalText(req.body?.city, 120);
    const address = optionalText(req.body?.address, 300);
    const zip = optionalText(req.body?.zip, 10);
    const workforce = count(workforceSize);
    const openings = count(openPositions);
    if (!isUuid(companyId) || !cleanName || !state || lat === null || lng === null) {
      res.status(400).json({ error: FACTORY_NEEDS });
      return;
    }
    if (city === false || address === false) {
      res.status(400).json({ error: 'A city is text of up to 120 characters and an address of up to 300.' });
      return;
    }
    if (zip === false || (zip && !/^\d{5}(-\d{4})?$/.test(zip))) {
      res.status(400).json({ error: 'A ZIP code is five digits.', field: 'zip' });
      return;
    }
    if (workforce === false || openings === false) {
      res.status(400).json({ error: 'People and open positions are whole numbers from 0 up.' });
      return;
    }

    // A military service has no plants: the map is where work is done, and a plant is a manufacturer's.
    const [runBy] = await db.select({ name: companies.name, service: companies.service }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (runBy?.service) {
      res.status(400).json({ error: notAnEmployerHere(runBy.name), field: 'company' });
      return;
    }

    // One company does not have two plants of the same name in one state.
    const [existing] = await db
      .select({ id: factories.id, name: factories.name })
      .from(factories)
      .where(and(eq(factories.companyId, companyId), eq(factories.state, state), sql`lower(${factories.name}) = lower(${cleanName})`))
      .limit(1);
    if (existing) {
      answerDuplicate(res, 'factory', existing, 'That company already has a factory with that name in that state.');
      return;
    }

    const result = await db.insert(factories).values({
      companyId,
      name: cleanName,
      specialization,
      description,
      latitude: lat,
      longitude: lng,
      address,
      city,
      zipCode: zip,
      state,
      workforceSize: workforce,
      openPositions: openings,
    }).returning();

    await recordAdded('factory', result[0], req.user!);
    // What an admin typed is the admin's: no source replaces it (server/lib/provenance.ts).
    await adminSetFacts(
      db,
      result[0].id,
      ['coordinates' as const, ...(city ? ['city' as const] : []), ...(address ? ['address' as const] : []), ...(zip ? ['zip' as const] : []), ...(workforce !== null && workforce !== undefined ? ['headcount' as const] : [])],
      req.user!.id
    );
    res.status(201).json(result[0]);
  } catch (error) {
    answerWriteError(res, error, 'factory');
  }
});

// PUT /api/factories/:id - Change a factory. A value that is left out stays
// as it is; one that is given must be usable: name, companyId, state,
// latitude, longitude, city, address, zip, industry, the depth fields
// (workforceSize, workforceYear, workforceSource, workforceNote, products,
// openedYear, status), and the older specialization, description and
// openPositions (server/lib/records.ts).
router.put('/:id', async (req: Request, res: Response) => {
  try {
    res.json(await changeRecord('factory', req.params.id, req.body, req.user!));
  } catch (error) {
    answerRefusal(res, error, 'factory');
  }
});

// DELETE /api/factories/:id - Delete a factory. Its jobs and their
// applications go with it; `removed` counts them.
router.delete('/:id', handle(async (req: Request, res: Response) => {
  if (await refuseDeleteWithJobs(res, 'factory', req.params.id)) return;
  const gone = await removeRecord('factory', req.params.id, req.user!);
  if (!gone) {
    res.status(404).json({ error: 'Factory not found' });
    return;
  }
  res.json({ message: 'Factory deleted', id: gone.id, removed: gone.removed });
}));

export default router;
