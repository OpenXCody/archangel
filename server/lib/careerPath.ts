import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { db, occupations, occupationSkills, skills } from '../db/index.js';
import { inTransaction, recordAudit, type Actor, type Transaction } from './audit.js';
import { NOT_FOUND, RecordRefusal } from './records.js';
import { isUuid } from './writes.js';

/**
 * Setting a career's skills in bulk, an admin's write:
 * `PUT /api/occupations/:id/path { skills: [{ skillId }], replace?, status? }`.
 * With `replace`, skills not listed leave the path. `status` records whether a
 * person has reviewed the path. A path has no stages of its own: each skill
 * sits at its own level, and the database writes that level to
 * occupation_skills.stage on every write (migration 0042), so a `stage` sent
 * with a skill is not read. Throws RecordRefusal; given `outer`, it writes
 * inside that transaction (an approved proposal: lib/proposals.ts).
 */
export async function setCareerPath(id: string, body: unknown, actor: Actor, outer?: Transaction): Promise<{ occupationId: string; skills: number }> {
  const given = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const items = given.skills;
  if (!Array.isArray(items) || items.length > 500) throw new RecordRefusal(400, 'skills must be a list of { skillId }.');
  const rows: { occupationId: string; skillId: string }[] = [];
  for (const item of items as { skillId?: unknown }[]) {
    if (!isUuid(item?.skillId)) throw new RecordRefusal(400, 'Each entry needs a skillId.');
    rows.push({ occupationId: id, skillId: item.skillId });
  }
  const status = given.status;
  if (status !== undefined && status !== 'draft' && status !== 'approved') throw new RecordRefusal(400, "status must be 'draft' or 'approved'.");
  const wanted = [...new Set(rows.map((row) => row.skillId))];

  return inTransaction(outer, async (tx) => {
    const [occupation] = await tx
      .select({ id: occupations.id, title: occupations.title, pathStatus: occupations.pathStatus })
      .from(occupations)
      .where(eq(occupations.id, id))
      .for('update');
    if (!occupation) throw new RecordRefusal(404, NOT_FOUND.career);
    if (wanted.length > 0) {
      const known = await tx.select({ id: skills.id }).from(skills).where(inArray(skills.id, wanted));
      if (known.length !== wanted.length) throw new RecordRefusal(400, 'One of the skills does not exist.');
    }
    const pathNow = () =>
      tx
        .select({ skillId: occupationSkills.skillId, name: skills.name })
        .from(occupationSkills)
        .innerJoin(skills, eq(skills.id, occupationSkills.skillId))
        .where(eq(occupationSkills.occupationId, id));
    const before = await pathNow();
    if (status !== undefined) {
      await tx.update(occupations).set({ pathStatus: status }).where(eq(occupations.id, id));
    }
    if (given.replace === true) {
      // Skills not listed go; the ones that stay keep what else is recorded of them.
      await tx
        .delete(occupationSkills)
        .where(wanted.length > 0 ? and(eq(occupationSkills.occupationId, id), notInArray(occupationSkills.skillId, wanted)) : eq(occupationSkills.occupationId, id));
    }
    // A skill already on the path stays as it is.
    if (rows.length > 0) await tx.insert(occupationSkills).values(rows).onConflictDoNothing();
    // The line in the audit log: which skills came or went, and the path's state.
    const after = await pathNow();
    const was = new Map(before.map((row) => [row.skillId, row]));
    const is = new Map(after.map((row) => [row.skillId, row]));
    const added = after.filter((row) => !was.has(row.skillId)).map((row) => row.name);
    const removed = before.filter((row) => !is.has(row.skillId)).map((row) => row.name);
    const statusChanged = status !== undefined && status !== occupation.pathStatus;
    if (statusChanged || added.length > 0 || removed.length > 0) {
      await recordAudit(tx, {
        actor,
        kind: 'career',
        recordId: id,
        recordName: occupation.title,
        // A path written for the first time becomes a draft: that is an edit, not a return.
        action: statusChanged && status === 'approved' ? 'path approved' : statusChanged && occupation.pathStatus === 'approved' ? 'path returned to draft' : 'path edited',
        detail: {
          ...(statusChanged ? { changes: { pathStatus: [occupation.pathStatus, status] } } : {}),
          ...(added.length > 0 ? { skillsAdded: added.slice(0, 40) } : {}),
          ...(removed.length > 0 ? { skillsRemoved: removed.slice(0, 40) } : {}),
        },
      });
    }
    return { occupationId: id, skills: rows.length };
  });
}

/** A career's path as a proposal compares it: its skills' ids in one order, and its state. */
export async function pathSnapshot(executor: Pick<typeof db, 'select'>, id: string): Promise<{ skills: string[]; pathStatus: string | null } | null> {
  const [occupation] = await executor.select({ pathStatus: occupations.pathStatus }).from(occupations).where(eq(occupations.id, id));
  if (!occupation) return null;
  const rows = await executor.select({ skillId: occupationSkills.skillId }).from(occupationSkills).where(eq(occupationSkills.occupationId, id));
  return { skills: rows.map((row) => row.skillId).sort(), pathStatus: occupation.pathStatus };
}
