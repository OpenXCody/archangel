import { and, eq, sql } from 'drizzle-orm';
import { companies, factories } from '../db/index.js';
import { inTransaction, recordAudit, type Actor, type Transaction } from './audit.js';
import { notAnEmployerHere } from './military.js';
import { adminSetFacts } from './provenance.js';
import { RecordRefusal, changeRecord } from './records.js';
import { coordinate, count, isUuid, optionalText, requiredText, stateCode } from './writes.js';

type Body = Record<string, unknown>;

export const FACTORY_NEEDS = 'A factory needs a company, a name, a state, a latitude from -90 to 90 and a longitude from -180 to 180.';

/** The facts a factory carries beyond where it is, set after it is added through the record's own change step. */
const DEPTH = ['products', 'openedYear', 'status', 'workforceYear', 'workforceSource', 'workforceNote', 'industry'] as const;

/**
 * Add a factory to a company we list, as an admin adds it (`POST /api/factories`) and as an approved `factory_add`
 * proposal runs it: its company, name, state and point, with its town, address, ZIP and people where given, and
 * the depth facts (products, opening year, status, the headcount's year and source) through the factory's own change
 * step, so they are checked as an edit is. One audit line for the factory; the facts typed are the admin's, so no
 * source replaces them. Refuses (RecordRefusal) what the route refused: 400 with the problem, 409 with `existing` for
 * a factory of that name the company already has in that state.
 */
export async function addFactory(body: Body, actor: Actor, outer?: Transaction): Promise<typeof factories.$inferSelect> {
  const { companyId, name, specialization, description, latitude, longitude, workforceSize, openPositions } = body;
  const cleanName = requiredText(name, 300);
  const lat = coordinate(latitude, 'latitude');
  const lng = coordinate(longitude, 'longitude');
  const state = stateCode(body.state);
  const city = optionalText(body.city, 120);
  const address = optionalText(body.address, 300);
  const zip = optionalText(body.zip, 10);
  const workforce = count(workforceSize);
  const openings = count(openPositions);
  if (!isUuid(companyId) || !cleanName || !state || lat === null || lng === null) throw new RecordRefusal(400, FACTORY_NEEDS);
  if (city === false || address === false) throw new RecordRefusal(400, 'A city is text of up to 120 characters and an address of up to 300.');
  if (zip === false || (zip && !/^\d{5}(-\d{4})?$/.test(zip))) throw new RecordRefusal(400, 'A ZIP code is five digits.', { field: 'zip' });
  if (workforce === false || openings === false) throw new RecordRefusal(400, 'People and open positions are whole numbers from 0 up.');

  return inTransaction(outer, async (tx) => {
    // A military service has no factories: the map is where work is done, and a factory is a manufacturer's.
    const [runBy] = await tx.select({ name: companies.name, service: companies.service }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!runBy) throw new RecordRefusal(400, 'That factory refers to something that does not exist.', { field: 'companyId' });
    if (runBy.service) throw new RecordRefusal(400, notAnEmployerHere(runBy.name), { field: 'company' });

    // One company does not have two factories of the same name in one state.
    const [existing] = await tx
      .select({ id: factories.id, name: factories.name })
      .from(factories)
      .where(and(eq(factories.companyId, companyId), eq(factories.state, state), sql`lower(${factories.name}) = lower(${cleanName})`))
      .limit(1);
    if (existing) throw new RecordRefusal(409, 'That company already has a factory with that name in that state.', { existing });

    const [made] = await tx
      .insert(factories)
      .values({
        companyId,
        name: cleanName,
        specialization: typeof specialization === 'string' ? specialization : null,
        description: typeof description === 'string' ? description : null,
        latitude: lat,
        longitude: lng,
        address,
        city,
        zipCode: zip,
        state,
        workforceSize: workforce,
        openPositions: openings,
      })
      .returning();
    await recordAudit(tx, { actor, kind: 'factory', recordId: made.id, recordName: made.name, action: 'added' });
    // What an admin typed is the admin's: no source replaces it (server/lib/provenance.ts).
    await adminSetFacts(
      tx,
      made.id,
      ['coordinates' as const, ...(city ? ['city' as const] : []), ...(address ? ['address' as const] : []), ...(zip ? ['zip' as const] : []), ...(workforce !== null && workforce !== undefined ? ['headcount' as const] : [])],
      actor.id
    );
    // Its depth, where given, as an edit sets it (checked there; written to the same history).
    const depth = Object.fromEntries(DEPTH.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));
    if (Object.keys(depth).length === 0) return made;
    await changeRecord('factory', made.id, depth, actor, tx);
    const [now] = await tx.select().from(factories).where(eq(factories.id, made.id)).limit(1);
    return now;
  });
}
