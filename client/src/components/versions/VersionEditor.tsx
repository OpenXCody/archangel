import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, SearchX } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn, focusRing, labelClass, pageTitleClass, plural, segmentClass, segmentedClass } from '@/lib/utils';
import { atlasSections } from '@shared/atlas';
import { groupRoute } from '@shared/route';
import { versionPath } from '@shared/versions';
import type { Skill } from '../../lib/api';
import { onGroupArrowKeys } from '../../lib/roving';
import { isNoVersion, useDeleteOwnRole, useDeleteVersion, useOwnRole, useSaveOwnRole, useSaveVersion, useVersion, type OwnRole, type RoleFactory, type Version, type VersionChanges } from '../../lib/versions';
import { factoryRow } from '../../lib/yourCompany';
import { rolesHref } from '../../lib/yourCompany';
import { addSkill, changesOf, draftFromVersion, isOn, mergeSaved, runKey, sameChanges, toggleSkill, toggleTool, type DraftSkill, type VersionDraft } from '../../lib/versionDraft';
import { ErrorNote, LoadError, PageLoading, busyButtonClass, fieldClass, textButtonClass } from '../account/parts';
import { ApiError } from '../../lib/http';
import { ownRoleTitle } from '@shared/versions';
import { SkillMark } from '../account/SkillStatusButton';
import { NOTHING, type Hit, type Selection } from '../atlas/camera';
import { placesOf } from '../atlas/model';
import { useAtlasModel } from '../atlas/useAtlasModel';
import WheelStage, { type WheelStageHandle } from '../atlas/WheelStage';
import type { Overlay } from '../atlas/wheel';
import { SkillAdder } from '../jobs/JobSkillTags';
import ConfirmDialog from '../layout/ConfirmDialog';
import { EmptyState, PageContainer } from '../layout/Page';
import { panelClass, secondaryActionClass } from '../layout/Panel';
import { RecordTag, RecordTags } from '../layout/RecordTag';

/** The role an editor opens: a company's version of a career, by the career, or one of its own roles, by the role. */
export type RoleSubject = { career: string } | { role: string };

/**
 * The role editor: a company's own take on a standard career, or a role of
 * its own that is no career of the catalogue, for the company's people. The real Atlas wheel stands on the left (above, on a
 * phone), whole, its centre ring included, with the role laid over it as a
 * career is on /atlas: its route from the centre ring out in the accent, and
 * each skill of the standard the role does not use drawn dashed. The list on
 * the right is the control, cut as a career's skills are cut on its page
 * (Fundamentals, then each field in the wheel's order). A skill is one row,
 * its mark and its name: a filled check while the role uses it, an open
 * circle while it does not. A row that is not as the standard has it carries
 * a short upright bar at its right edge, as a revised line is marked in a
 * document's margin; nothing on a row says what a tap will do.
 *
 * Each tap is saved as it is made, one save at a time, whole lists
 * (lib/versionDraft.ts), so there is nothing to send at the end.
 */
/** One of the company's factories, as the editor offers it for a role. */
export interface CompanyFactory {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
}

export default function VersionEditor({ companyId, subject, factories = [] }: { companyId: string; subject: RoleSubject; factories?: CompanyFactory[] }) {
  const career = 'career' in subject ? subject.career : null;
  const roleId = 'role' in subject ? subject.role : null;
  const versionRead = useVersion(companyId, career, Boolean(career));
  const ownRead = useOwnRole(companyId, roleId, Boolean(roleId));
  const version: { data?: Version | OwnRole; isError: boolean; error: unknown; isFetching: boolean; refetch: () => Promise<{ data?: Version | OwnRole }> } = career ? versionRead : ownRead;
  // The editor starts from the role as it was when the page opened. A refetch while the person is tapping must not start it again.
  const [source, setSource] = useState<Version | OwnRole | null>(null);
  const read = version.data;
  useEffect(() => {
    if (read) setSource((current) => current ?? read);
  }, [read]);

  if (version.isError && !source) {
    return (
      <PageContainer size="narrow">
        {isNoVersion(version.error) ? (
          <EmptyState
            icon={SearchX}
            title={career ? 'No role for this career here' : 'No such role here'}
            description="It may have been deleted. Add it again from Your company."
            action={
              <Button asChild className="h-10 rounded-lg">
                <Link to={rolesHref(companyId)}>Your company</Link>
              </Button>
            }
          />
        ) : (
          <LoadError error={version.error} onRetry={() => void version.refetch()} retrying={version.isFetching} />
        )}
      </PageContainer>
    );
  }
  if (!source) return <PageLoading label="Loading role" />;
  return <Editor key={source.updatedAt} companyId={companyId} source={source} factories={factories} onReload={() => void version.refetch().then((next) => next.data && setSource(next.data))} />;
}

/** A skill as a row of the list holds it. */
interface Row {
  skill: DraftSkill;
  on: boolean;
  /** Not as the standard has it: a standard skill the role does not use, or a skill of the company's own. */
  differs: boolean;
}

interface Part {
  key: string;
  name: string;
  rows: Row[];
}

const SHOWING = ['all', 'changes'] as const;
type Showing = (typeof SHOWING)[number];

const footRowClass = 'flex min-h-12 w-full items-center border-t border-line px-4 text-left text-sm text-text-2 transition-colors hover:bg-surface-hover hover:text-text-1 sm:px-5';

function Editor({ companyId, source, factories, onReload }: { companyId: string; source: Version | OwnRole; factories: CompanyFactory[]; onReload: () => void }) {
  const navigate = useNavigate();
  // A version of a career, or the company's own role: no standard behind it, every skill on it the company's own.
  const standardOf = source.occupation;
  const roleId = source.occupation ? null : (source as OwnRole).role.id;
  const occupationId = standardOf?.id ?? '';
  const saveVersion = useSaveVersion(companyId, occupationId);
  const saveOwn = useSaveOwnRole(companyId, roleId ?? '');
  const save = roleId ? saveOwn : saveVersion;
  const removeVersion = useDeleteVersion(companyId);
  const removeOwn = useDeleteOwnRole(companyId);
  const remove = roleId ? removeOwn : removeVersion;
  const [title, setTitle] = useState(source.title);
  // A version is a draft, seen by the company's people alone, until it is published.
  const [published, setPublished] = useState(source.published);
  const [publishing, setPublishing] = useState<'publish' | 'unpublish' | null>(null);
  const publish = useSaveVersion(companyId, occupationId);
  const [draft, setDraft] = useState<VersionDraft>(() => draftFromVersion(source));
  const [deleting, setDeleting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [showing, setShowing] = useState<Showing>('all');
  const base = useId();

  // One save at a time, always of the draft as it stands: taps made while a save is on its way are sent when it comes back, as one more save.
  const latest = useRef(draft);
  const sent = useRef(changesOf(draft));
  const busy = useRef(false);
  const mutateVersion = saveVersion.mutate;
  const mutateOwn = saveOwn.mutate;
  const push = useCallback(() => {
    if (busy.current) return;
    const changes = changesOf(latest.current);
    if (sameChanges(changes, sent.current)) return;
    busy.current = true;
    const handlers = {
      onSuccess: (saved: Version | OwnRole) => {
        sent.current = changes;
        latest.current = mergeSaved(latest.current, saved);
        setDraft(latest.current);
      },
      onSettled: (_saved: unknown, error: unknown) => {
        busy.current = false;
        // After a refusal the draft waits for the person; otherwise whatever was tapped meanwhile goes now.
        if (!error) push();
      },
    };
    // An own role's every skill is its own: what a version sends as its additions is the whole of it.
    if (roleId) mutateOwn({ skills: changes.added, tools: changes.tools }, handlers);
    else mutateVersion(changes satisfies VersionChanges, handlers);
  }, [mutateOwn, mutateVersion, roleId]);

  const change = (next: VersionDraft, said: string) => {
    latest.current = next;
    setDraft(next);
    setAnnouncement(said);
    push();
  };

  const tapSkill = (skill: DraftSkill) => {
    const was = isOn(latest.current, skill);
    change(toggleSkill(latest.current, skill.id), `${skill.name} is ${was ? 'not ' : ''}in the role.`);
  };
  const tapTool = (skill: DraftSkill, tool: { id: string; name: string }) => {
    const runs = latest.current.runs.includes(runKey(skill.id, tool.id));
    change(toggleTool(latest.current, skill.id, tool.id), `${tool.name} is ${runs ? 'not ' : ''}run for ${skill.name}.`);
  };

  // ---- the list: the role's skills by the parts of the Atlas, as a career's page cuts them ---------------------------
  const rows: Row[] = useMemo(
    () =>
      draft.skills.map((skill) => {
        const on = isOn(draft, skill);
        // A role of the company's own has no standard to differ from: no row is marked.
        return { skill, on, differs: !roleId && (skill.standard ? !on : true) };
      }),
    [draft, roleId]
  );
  const rowById = useMemo(() => new Map(rows.map((row) => [row.skill.id, row])), [rows]);
  const parts: Part[] = useMemo(() => {
    const groups = groupRoute(draft.skills).map((stop) =>
      stop.kind === 'section' ? { key: stop.key, name: stop.group.name, skills: [...stop.skills] } : { key: stop.key, name: stop.skill.name, skills: [stop.skill] }
    );
    return atlasSections(groups).map((section) => ({
      key: section.key ?? 'other',
      name: section.name ?? 'Other',
      rows: section.groups.flatMap((group) => group.skills).flatMap((skill) => rowById.get(skill.id) ?? []),
    }));
  }, [draft.skills, rowById]);
  const partOf = useMemo(() => new Map(parts.flatMap((part) => part.rows.map((row) => [row.skill.id, part.key] as const))), [parts]);

  const standardCount = rows.filter((row) => row.skill.standard).length;
  const usedOfStandard = rows.filter((row) => row.skill.standard && row.on).length;
  const ownOn = rows.filter((row) => !row.skill.standard && row.on).length;
  const changed = !roleId && (usedOfStandard < standardCount || ownOn > 0);
  const pageOf = standardOf ? versionPath(standardOf.id, source.company) : null;
  useEffect(() => {
    if (!changed) setShowing('all');
  }, [changed]);

  // Every part arrives open; one closed stays closed while the page is open.
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const allOpen = parts.every((part) => !closed[part.key]);
  const togglePart = (key: string) => setClosed((current) => ({ ...current, [key]: !current[key] }));
  const toggleAll = () => setClosed(allOpen ? Object.fromEntries(parts.map((part) => [part.key, true])) : {});

  // ---- the wheel -------------------------------------------------------------------------------------------------------
  const { taxonomy, model } = useAtlasModel();
  const wheel = useRef<WheelStageHandle>(null);
  // The standard and the company's own skills in use are laid over the wheel; what of the standard the role does not
  // use is drawn dashed: the engine's own way with what is missing (`have`).
  const overlay: Overlay | null = useMemo(() => {
    if (!model) return null;
    const laid = rows.filter((row) => row.skill.standard || row.on).map((row) => row.skill.id);
    const used = rows.filter((row) => row.on).map((row) => row.skill.id);
    return { need: placesOf(model, laid), have: new Set(placesOf(model, used)), held: null };
  }, [model, rows]);
  const groupOfSkill = useMemo(() => {
    const map = new Map<number, number>();
    model?.G.forEach((group, g) => group.skills.forEach((s) => map.set(s, g)));
    return map;
  }, [model]);
  const point = (skillId: string | null) => {
    if (!skillId || !model) return wheel.current?.point(null);
    const s = model.skillById.get(skillId);
    if (s === undefined) return wheel.current?.point(null);
    const g = groupOfSkill.get(s) ?? -1;
    wheel.current?.point({ f: g >= 0 ? model.G[g].field : -1, g, s });
  };

  // A press on the wheel opens that field on the wheel and brings its part of the list into view. It never changes the role.
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const listRef = useRef<HTMLDivElement>(null);
  const bringIntoView = (selector: string) =>
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  const onWheel = (hit: Hit) => {
    if (!model) return;
    setSelection(hit.core || hit.f < 0 ? { ...NOTHING, core: true } : { ...NOTHING, field: hit.f });
    const s = hit.s >= 0 ? hit.s : hit.g >= 0 ? model.G[hit.g]?.skills.find((each) => rowById.has(model.S[each]?.id ?? '')) : undefined;
    const id = s !== undefined ? model.S[s]?.id : undefined;
    const key = id && partOf.get(id);
    if (!key) return;
    setShowing('all');
    setClosed((current) => ({ ...current, [key]: false }));
    bringIntoView(`[data-role-skill="${id}"]`);
  };

  const add = (skill: Skill) => {
    change(addSkill(latest.current, skill), `${skill.name} is in the role.`);
    setShowing('all');
    bringIntoView(`[data-role-skill="${skill.id}"]`);
    requestAnimationFrame(() => point(skill.id));
  };

  const backToStandard = () => {
    change({ ...latest.current, out: [], added: [] }, 'The role is as the standard is.');
    setResetting(false);
  };

  // An own role with no skill yet says nothing here: its list says "None yet.".
  const figures = roleId
    ? ownOn > 0
      ? plural(ownOn, 'skill', 'skills')
      : null
    : changed
      ? [`${standardCount} in the standard`, `${usedOfStandard} used`, ownOn > 0 ? `${ownOn} of your own` : null].filter(Boolean).join(' · ')
      : `${plural(usedOfStandard, 'skill', 'skills')}, as the standard`;

  return (
    <PageContainer size="wide">
      <header className="mb-5" data-role-heading>
        <p className={cn(labelClass, 'mb-1.5')} data-role-state={roleId ? 'own' : published ? 'published' : 'draft'}>
          {standardOf && !published ? 'Draft role' : 'Role'}
        </p>
        <h1 className={cn(pageTitleClass, 'break-words [text-wrap:balance]')} data-role-title>
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4">
          {standardOf && pageOf ? (
            <>
              <RecordTags>
                <RecordTag to={`/occupations/${standardOf.id}`} kind="Career" name={`Standard ${standardOf.title}`} data-role-standard="" />
              </RecordTags>
              {published ? (
                <>
                  <Link to={pageOf} className={cn(textButtonClass, 'mt-3')} data-version-page>
                    Its page
                  </Link>
                  <button type="button" onClick={() => setPublishing('unpublish')} className={cn(textButtonClass, 'mt-3')} data-role-unpublish>
                    Unpublish
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setPublishing('publish')} className={cn(secondaryActionClass, 'mt-3 h-9 rounded-lg sm:h-9')} data-role-publish>
                  Publish
                </button>
              )}
            </>
          ) : (
            roleId && <RenameRole companyId={companyId} roleId={roleId} title={title} onRenamed={setTitle} />
          )}
          <span className="mt-3 text-[13px] text-text-3" role="status" data-version-saved>
            {save.isPending ? 'Saving' : save.isError ? '' : 'Saved'}
          </span>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
        <div className={cn(panelClass, 'relative min-w-0 overflow-hidden lg:sticky lg:top-[calc(var(--header-height)+16px)]')} data-role-wheel="">
          {model ? (
            <WheelStage
              ref={wheel}
              model={model}
              selection={selection}
              overlay={overlay}
              onChoose={onWheel}
              label={`${title} on the Atlas of Manufacturing. The list beside it holds the same skills in words, and is where the role is changed.`}
              className="h-[340px] sm:h-[440px] lg:h-[min(660px,calc(100vh-var(--header-height)-48px))]"
            >
              {(selection.core || selection.field >= 0) && (
                <button
                  type="button"
                  onClick={() => setSelection(NOTHING)}
                  className={cn('absolute left-3 top-3 z-10 min-h-9 rounded-lg px-2.5 text-[13px] font-medium text-text-2 hover:text-text-1', focusRing)}
                  data-role-wheel-whole
                >
                  Whole atlas
                </button>
              )}
            </WheelStage>
          ) : taxonomy.isError ? (
            <div className="p-4">
              <LoadError error={taxonomy.error} onRetry={() => void taxonomy.refetch()} retrying={taxonomy.isFetching} />
            </div>
          ) : (
            <div className="h-[340px] sm:h-[440px] lg:h-[660px]" aria-busy="true" />
          )}
        </div>

        <div ref={listRef} className="min-w-0">
          <section className={cn(panelClass, 'min-w-0 overflow-clip')} aria-labelledby={`${base}-skills`} data-version-editor="">
            <div className="px-4 pb-2.5 pt-3 sm:px-5">
              <div className="flex items-center justify-between gap-3">
                <h2 id={`${base}-skills`} className="text-[15px] font-medium text-text-3">
                  Skills
                </h2>
                {parts.length > 1 && (
                  <button type="button" aria-expanded={allOpen} onClick={toggleAll} className={cn('-mr-2 min-h-10 shrink-0 rounded-lg px-2 text-[13px] font-medium text-text-2 hover:text-text-1', focusRing)}>
                    {allOpen ? 'Collapse all' : 'Expand all'}
                  </button>
                )}
              </div>
              {figures && (
                <p className="text-sm tabular-nums text-text-2" data-version-status>
                  {figures}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1 basis-60">
                <SkillAdder id="version-skill-add" taken={rows.filter((row) => row.on).map((row) => row.skill)} onAdd={add} />
              </div>
              {changed && (
                <div role="radiogroup" aria-label="Skills shown" className={cn(segmentedClass, 'flex shrink-0')} onKeyDown={(event) => onGroupArrowKeys(event, SHOWING, showing, setShowing)} data-role-showing>
                  {SHOWING.map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={showing === key}
                      tabIndex={showing === key ? 0 : -1}
                      onClick={() => setShowing(key)}
                      className={cn(segmentClass(showing === key), 'min-h-9 px-3 text-[13px]')}
                    >
                      {key === 'all' ? 'All' : 'Changes'}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="min-w-0 border-t border-line px-4 pb-3 pt-1 sm:px-5" onMouseLeave={() => point(null)}>
              {draft.skills.length === 0 ? (
                <p className="py-3 text-sm text-text-2">None yet.</p>
              ) : (
                parts.map((part, index) => {
                  const shown = showing === 'changes' ? part.rows.filter((row) => row.differs) : part.rows;
                  if (shown.length === 0) return null;
                  const isOpen = !closed[part.key];
                  const branchId = `${base}-part-${index}`;
                  const used = part.rows.filter((row) => row.on).length;
                  return (
                    <div key={part.key} className="branch-group" data-role-part={part.key} data-open={isOpen || undefined}>
                      <h3>
                        <button type="button" className={cn('branch-group-head', focusRing)} aria-expanded={isOpen} aria-controls={branchId} onClick={() => togglePart(part.key)}>
                          <span className="min-w-0 break-words">{part.name}</span>
                          <span className="shrink-0 text-[13px] font-normal tabular-nums text-text-3" data-group-figure>
                            {used === part.rows.length ? used : `${used} of ${part.rows.length}`}
                          </span>
                          <ChevronDown aria-hidden="true" className={cn('ml-auto h-4 w-4 shrink-0 text-text-3 transition-transform', isOpen && 'rotate-180')} />
                        </button>
                      </h3>
                      {isOpen && (
                        <ul id={branchId} className="branch" aria-label={part.name}>
                          {shown.map((row) => (
                            <RoleRow key={row.skill.id} row={row} runs={draft.runs} onTap={() => tapSkill(row.skill)} onTool={(tool) => tapTool(row.skill, tool)} onPoint={point} />
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {changed && (
              <button type="button" onClick={() => setResetting(true)} className={cn(footRowClass, focusRing)} data-role-reset>
                Back to the standard
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                remove.reset();
                setDeleting(true);
              }}
              className={cn(footRowClass, focusRing)}
              data-version-delete
            >
              Delete this role
            </button>
          </section>

          {factories.length > 0 && (
            <RoleFactories companyId={companyId} companyName={source.company.name} roleId={roleId} occupationId={occupationId} title={title} factories={factories} initial={source.factories ?? []} />
          )}

          {/* A save that was refused stays in view until it is put right. */}
          {save.isError && (
            <div className="sticky bottom-3 z-20 mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line-strong bg-surface p-3" data-version-error>
              <ErrorNote error={save.error} className="min-w-0 flex-1 basis-56" />
              <button
                type="button"
                className={textButtonClass}
                onClick={() => {
                  save.reset();
                  push();
                }}
              >
                Try again
              </button>
              <button
                type="button"
                className={textButtonClass}
                onClick={() => {
                  save.reset();
                  onReload();
                }}
              >
                Reload
              </button>
            </div>
          )}
        </div>
      </div>

      {standardOf && (
        <ConfirmDialog
          open={publishing !== null}
          title={publishing === 'publish' ? `Publish ${title}?` : `Take ${title} off the public pages?`}
          description={
            <p>
              {publishing === 'publish'
                ? `It is shown on ${source.company.name}'s page, on the ${standardOf.title} page and beside ${source.company.name}'s jobs for it. It can be taken back to a draft at any time.`
                : 'It stays here as a draft, seen by your company alone.'}
            </p>
          }
          confirmLabel={publishing === 'publish' ? 'Publish' : 'Unpublish'}
          // Publishing removes nothing: its confirmation is ink.
          tone={publishing === 'publish' ? 'plain' : 'danger'}
          busy={publish.isPending}
          error={publish.error}
          onConfirm={() =>
            publish.mutate(
              { published: publishing === 'publish' },
              {
                onSuccess: (saved) => {
                  setPublished(saved.published);
                  setPublishing(null);
                },
              }
            )
          }
          onCancel={() => {
            publish.reset();
            setPublishing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={resetting}
        title="Back to the standard?"
        description={<p>Every skill of the standard {standardOf?.title} is used again, and the skills of your own come off. The tools you marked stay.</p>}
        confirmLabel="Back to the standard"
        onConfirm={backToStandard}
        onCancel={() => setResetting(false)}
      />
      <ConfirmDialog
        open={deleting}
        title="Delete this role?"
        description={
          <p>
            {standardOf
              ? `${title} is removed for good, with its skills of its own and its tools. The standard ${standardOf.title} stays as it is.`
              : `${title} is removed for good, with its skills and its tools.`}
          </p>
        }
        confirmLabel="Delete role"
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => (roleId ? removeOwn.mutate(roleId, { onSuccess: () => navigate(rolesHref(companyId)) }) : removeVersion.mutate(occupationId, { onSuccess: () => navigate(rolesHref(companyId)) }))}
        onCancel={() => setDeleting(false)}
      />
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </PageContainer>
  );
}

const chipClass =
  'inline-flex min-h-9 max-w-full items-center rounded-full border px-3 text-sm leading-tight transition-colors [overflow-wrap:anywhere] [@media(pointer:coarse)]:min-h-11';

interface RoleRowProps {
  row: Row;
  runs: string[];
  onTap: () => void;
  onTool: (tool: { id: string; name: string }) => void;
  onPoint: (skillId: string | null) => void;
}

/**
 * One skill of the role, hung off its part's trunk: the whole row is the switch, a full finger tall, its mark and
 * its name. A filled check while the role uses it; an open circle and meta ink while it does not. A short upright
 * bar at the row's right edge where it is not as the standard has it. Its tools stand under it while it is used.
 */
function RoleRow({ row, runs, onTap, onTool, onPoint }: RoleRowProps) {
  const { skill, on, differs } = row;
  return (
    <li className="branch-item" data-role-skill={skill.id} data-edit-skill={skill.id} data-on={on} data-differs={differs || undefined} onMouseEnter={() => onPoint(skill.id)}>
      <button type="button" role="checkbox" aria-checked={on} onClick={onTap} onFocus={() => onPoint(skill.id)} className={cn('branch-skill min-h-11 gap-2.5 pr-4', focusRing)}>
        <SkillMark status={on ? 'held' : 'none'} />
        <span className={cn('min-w-0 flex-1 [overflow-wrap:anywhere]', on ? 'text-text-1' : 'text-text-3')}>
          {skill.name}
          <span className="sr-only">{on ? ', in the role' : ', not in the role'}</span>
        </span>
        {differs && <span aria-hidden="true" className="absolute bottom-2 right-0 top-2 w-[3px] rounded-full bg-text-1" data-role-mark />}
      </button>
      {on && skill.tools.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 pb-2.5 pl-[30px]" aria-label={`Tools run for ${skill.name}`} data-edit-tools>
          {skill.tools.map((tool) => {
            const pressed = runs.includes(runKey(skill.id, tool.id));
            return (
              <li key={tool.id} className="max-w-full">
                <button
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => onTool(tool)}
                  data-tool={tool.id}
                  className={cn(chipClass, focusRing, pressed ? 'border-text-1 font-medium text-text-1' : 'border-line-strong text-text-2 hover:bg-surface-hover hover:text-text-1')}
                >
                  {tool.name}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * The name of the company's own role, changed in place: "Rename" opens one field with Save and Cancel. A name a
 * career of the catalogue has, or another of the company's own roles has, is refused beside the field.
 */
function RenameRole({ companyId, roleId, title, onRenamed }: { companyId: string; roleId: string; title: string; onRenamed: (title: string) => void }) {
  const rename = useSaveOwnRole(companyId, roleId);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(title);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useId();
  const opener = useRef<HTMLButtonElement>(null);
  // Closing hands the keyboard back to "Rename" once the button is drawn again: after the commit, never before it.
  const giveBack = useRef(false);
  useEffect(() => {
    if (open) document.getElementById(field)?.focus();
    else if (giveBack.current) {
      giveBack.current = false;
      opener.current?.focus();
    }
  }, [open, field]);

  if (!open) {
    return (
      <button
        ref={opener}
        type="button"
        onClick={() => {
          setValue(title);
          setProblem(null);
          rename.reset();
          setOpen(true);
        }}
        className={cn(textButtonClass, 'mt-3')}
        data-role-rename
      >
        Rename
      </button>
    );
  }
  const close = () => {
    giveBack.current = true;
    setOpen(false);
  };
  const submit = () => {
    if (rename.isPending) return;
    const next = ownRoleTitle(value);
    if (!next) {
      setProblem("A role's name is 2 to 80 characters.");
      return;
    }
    if (next === title) return close();
    rename.mutate(
      { title: next },
      {
        onSuccess: (saved) => {
          onRenamed(saved.title);
          close();
        },
        onError: (error) => setProblem(error instanceof ApiError ? error.message : 'It could not be renamed.'),
      }
    );
  };
  return (
    <form
      className="mt-3 flex w-full max-w-md flex-wrap items-start gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      data-role-rename-form
    >
      <label htmlFor={field} className="sr-only">
        Name of the role
      </label>
      <input
        id={field}
        type="text"
        autoComplete="off"
        maxLength={80}
        value={value}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${field}-problem` : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setProblem(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') close();
        }}
        className={cn(fieldClass, 'min-w-0 flex-1 basis-48')}
      />
      <button type="submit" aria-disabled={rename.isPending || undefined} className={cn(textButtonClass, busyButtonClass, 'min-h-[42px]')}>
        Save
      </button>
      <button type="button" onClick={close} className={cn(textButtonClass, 'min-h-[42px]')}>
        Cancel
      </button>
      {problem && (
        <p id={`${field}-problem`} role="alert" className="w-full text-xs text-danger">
          {problem}
        </p>
      )}
    </form>
  );
}

/**
 * Which of the company's factories have the role, and how many people each needs in it: the company's own model of
 * its workforce, seen by its people alone. A factory is one row, the whole row the switch, as a skill's is; while it
 * has the role, a field for how many people stands at its right. Each change is saved as it is made (a number when
 * the field is left or Enter is pressed), the whole list at once.
 */
function RoleFactories({
  companyId,
  companyName,
  roleId,
  occupationId,
  title,
  factories,
  initial,
}: {
  companyId: string;
  companyName: string;
  roleId: string | null;
  occupationId: string;
  title: string;
  factories: CompanyFactory[];
  initial: RoleFactory[];
}) {
  const placeVersion = useSaveVersion(companyId, occupationId);
  const placeOwn = useSaveOwnRole(companyId, roleId ?? '');
  const place = roleId ? placeOwn : placeVersion;
  const [lines, setLines] = useState<RoleFactory[]>(initial);
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(initial.map((line) => [line.factoryId, line.people === null ? '' : String(line.people)])));
  const [announcement, setAnnouncement] = useState('');
  const base = useId();
  const send = (next: RoleFactory[]) => {
    setLines(next);
    if (roleId) placeOwn.mutate({ factories: next });
    else placeVersion.mutate({ factories: next });
  };
  const has = (id: string) => lines.some((line) => line.factoryId === id);
  const toggle = (factory: CompanyFactory) => {
    const on = has(factory.id);
    setAnnouncement(`${factoryRow({ ...factory, companyId }, companyName).name} ${on ? 'does not have' : 'has'} the role.`);
    send(on ? lines.filter((line) => line.factoryId !== factory.id) : [...lines, { factoryId: factory.id, people: null }]);
  };
  const setPeople = (factory: CompanyFactory) => {
    const raw = (typed[factory.id] ?? '').trim();
    const people = raw === '' ? null : Math.round(Number(raw));
    if (people !== null && !(Number.isFinite(people) && people >= 1 && people <= 100000)) {
      setTyped((current) => ({ ...current, [factory.id]: '' }));
      return;
    }
    const now = lines.find((line) => line.factoryId === factory.id);
    if (!now || now.people === people) return;
    send(lines.map((line) => (line.factoryId === factory.id ? { ...line, people } : line)));
  };
  const total = lines.reduce((sum, line) => sum + (line.people ?? 0), 0);

  return (
    <section className={cn(panelClass, 'mt-4 min-w-0 overflow-clip')} aria-labelledby={`${base}-head`} data-role-factories="">
      <div className="px-4 pb-2.5 pt-3 sm:px-5">
        <h2 id={`${base}-head`} className="text-[15px] font-medium text-text-3">
          Factories
        </h2>
        {lines.length > 0 && (
          <p className="text-sm tabular-nums text-text-2" data-role-factories-figure>
            {[plural(lines.length, 'factory', 'factories'), total > 0 ? plural(total, 'person', 'people') : null].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
      <ul className="border-t border-line" aria-label={`Factories that have ${title}`}>
        {factories.map((factory) => {
          const on = has(factory.id);
          // Named as Your company's Factories names it: its own name beside the company's, its town under it.
          const named = factoryRow({ ...factory, companyId }, companyName);
          const field = `${base}-${factory.id}`;
          return (
            <li key={factory.id} className="flex min-h-12 items-center gap-3 border-t border-line px-4 first:border-t-0 sm:px-5" data-role-factory={factory.id} data-on={on}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(factory)} className={cn('flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left text-sm', focusRing)}>
                <SkillMark status={on ? 'held' : 'none'} />
                <span className={cn('min-w-0 flex-1 [overflow-wrap:anywhere]', on ? 'text-text-1' : 'text-text-3')}>
                  {named.name}
                  {named.line && <span className="block text-[13px] leading-[18px] text-text-3">{named.line}</span>}
                </span>
              </button>
              {on && (
                <span className="flex shrink-0 items-center gap-2">
                  <label htmlFor={field} className="sr-only">{`People at ${named.name}`}</label>
                  <input
                    id={field}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    value={typed[factory.id] ?? ''}
                    onChange={(event) => setTyped((current) => ({ ...current, [factory.id]: event.target.value.replace(/[^0-9]/g, '') }))}
                    onBlur={() => setPeople(factory)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') setPeople(factory);
                    }}
                    className={cn(fieldClass, 'w-20 text-right tabular-nums')}
                    data-role-factory-people
                  />
                  <span aria-hidden="true" className="text-[13px] text-text-3">
                    people
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {place.isError && <ErrorNote error={place.error} className="border-t border-line px-4 py-3 sm:px-5" />}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </section>
  );
}
