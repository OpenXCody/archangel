import { sql } from 'drizzle-orm';
import { occupations, skills } from '../db/index.js';
import { inTransaction, recordAudit, type Actor, type Transaction } from './audit.js';
import { findDomain } from './careers.js';
import { NOT_MILITARY } from './military.js';
import { RecordRefusal, toolList } from './records.js';
import { findGroup, readLevel } from './taxonomy.js';
import { optionalText, requiredText } from './writes.js';

/**
 * Adding a career or a skill by hand (`POST /api/occupations`,
 * `POST /api/skills`), checked and audited in one transaction. A company is
 * added in companyAdd.ts. An approved proposal of the kind `record_add` runs
 * these too, inside its own transaction (`outer`). Throws RecordRefusal: 400
 * with `field`, or 409 with `existing` for a name that is taken.
 */

type Body = Record<string, unknown>;

function bodyOf(value: unknown): Body {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Body) : {};
}

function taken(what: string, existing: { id: string; name: string }): never {
  throw new RecordRefusal(409, `A ${what} with that name already exists.`, { existing });
}

/** A career: `{ title, description?, onetCode?, home? }`. A career added by hand is a civilian one. */
export async function addCareer(given: unknown, actor: Actor, outer?: Transaction) {
  const body = bodyOf(given);
  const title = requiredText(body.title);
  const description = optionalText(body.description, 2000);
  // The same check a change to a career makes (changeCareer in lib/records.ts).
  const onetCode = optionalText(body.onetCode, 20);
  if (!title) throw new RecordRefusal(400, 'A career needs a title of up to 200 characters.', { field: 'title' });
  if (description === false) throw new RecordRefusal(400, 'A description is text of up to 2,000 characters.', { field: 'description' });
  if (onetCode === false) throw new RecordRefusal(400, 'An O*NET code is text of up to 20 characters.', { field: 'onetCode' });

  return inTransaction(outer, async (tx) => {
    // A home is optional: a domain's slug when given.
    const wantsHome = body.home !== undefined && body.home !== null && body.home !== '';
    const home = wantsHome ? await findDomain(tx, body.home) : null;
    if (wantsHome && !home) throw new RecordRefusal(400, 'Choose a domain, or none.', { field: 'home' });
    const [existing] = await tx
      .select({ id: occupations.id, name: occupations.title })
      .from(occupations)
      .where(sql`lower(${occupations.title}) = lower(${title})`)
      .limit(1);
    if (existing) taken('career', existing);
    const [row] = await tx.insert(occupations).values({ title, description, onetCode, homeDomain: home?.slug ?? null }).returning();
    await recordAudit(tx, { actor, kind: 'career', recordId: row.id, recordName: row.title, action: 'added' });
    // A career added by hand is a civilian one: its service is set on its record afterwards.
    const { homeDomain: _slug, serviceCompanyId: _service, code: _code, codeSystem: _system, officialTitle: _official, ...added } = row;
    return { ...added, home, ...NOT_MILITARY };
  });
}

/** A skill: `{ name, group, level, description?, howLearned?, tools? }`; the group (a slug) fixes its domain. */
export async function addSkill(given: unknown, actor: Actor, outer?: Transaction) {
  const body = bodyOf(given);
  const name = requiredText(body.name);
  const description = optionalText(body.description, 2000);
  const howLearned = optionalText(body.howLearned, 1000);
  const tools = toolList(body.tools);
  if (!name) throw new RecordRefusal(400, 'A skill needs a name of up to 200 characters.', { field: 'name' });
  if (description === false) throw new RecordRefusal(400, 'A description is text of up to 2,000 characters.', { field: 'description' });

  return inTransaction(outer, async (tx) => {
    const place = await findGroup(tx, body.group);
    if (!place) throw new RecordRefusal(400, 'Choose the group the skill belongs to.', { field: 'group' });
    const level = readLevel(body.level);
    if (!level) throw new RecordRefusal(400, 'Choose a level: Fundamentals, Intermediate or Specialization.', { field: 'level' });
    if (howLearned === false || tools === false) {
      throw new RecordRefusal(400, 'How it is learned is text of up to 1,000 characters, and what it is done with a list of up to 12 short names.');
    }
    const [existing] = await tx
      .select({ id: skills.id, name: skills.name })
      .from(skills)
      .where(sql`lower(${skills.name}) = lower(${name})`)
      .limit(1);
    if (existing) taken('skill', existing);
    const [added] = await tx
      .insert(skills)
      .values({
        name,
        // The domain's name, as the taxonomy migration writes it; nothing reads it.
        category: place.domain.name,
        groupSlug: place.group.slug,
        level,
        description,
        howLearned,
        tools: tools && tools.length > 0 ? tools : null,
      })
      .returning({
        id: skills.id,
        name: skills.name,
        description: skills.description,
        howLearned: skills.howLearned,
        tools: skills.tools,
        createdAt: skills.createdAt,
      });
    await recordAudit(tx, { actor, kind: 'skill', recordId: added.id, recordName: added.name, action: 'added' });
    return { ...added, level, group: place.group, domain: place.domain };
  });
}
