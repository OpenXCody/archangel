import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, X } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn, focusRing, labelClass, plural } from '@/lib/utils';
import { toolsApi, type ToolRow } from '../../lib/api';
import { useCompanySearch, type FoundCompany } from '../../lib/employerCompanies';
import { employerOf, useMyExperiences, useRemoveExperience, useSaveExperience, yearsOf, type Experience, type ExperienceInput } from '../../lib/experience';
import { ApiError } from '../../lib/http';
import { recordQuery } from '../../lib/queries';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import CareerPicker, { type CareerOption } from '../account/CareerPicker';
import { CardNote, ErrorNote, Field, LoadError, RowsSkeleton, busyButtonClass, fieldClass, textButtonClass } from '../account/parts';
import CompanyLogo from '../CompanyLogo';
import { SkillAdder } from '../jobs/JobSkillTags';
import ConfirmDialog from '../layout/ConfirmDialog';
import { PageSection } from '../layout/Page';
import { secondaryActionClass } from '../layout/Panel';

/**
 * Background, on the Skill Profile: the roles a person has held, as a résumé
 * lists them, the one held now first. Each says what they were called, who
 * for and where, the years, and the skills and tools it took; a role is
 * added or changed in one form (a career from the catalogue or a title of
 * their own, an employer we list or one written out, the factory, the years,
 * the career's skills to keep or take off, others added, the tools they
 * ran). The skills a role took are marked held: the role is the proof.
 */
export default function BackgroundSection() {
  const roles = useMyExperiences();
  const [editing, setEditing] = useState<Experience | 'new' | null>(null);
  const list = roles.data ?? [];

  return (
    <PageSection
      title="Background"
      description="The roles you have held. Each one's skills count as held."
      actions={
        editing === null && list.length > 0 ? (
          <button type="button" onClick={() => setEditing('new')} className={cn(secondaryActionClass, 'h-9 rounded-lg px-3 text-sm')} data-add-role-held>
            Add a role
          </button>
        ) : null
      }
    >
      <div data-background>
        {roles.isPending ? (
          <RowsSkeleton rows={2} />
        ) : roles.isError ? (
          <LoadError error={roles.error} onRetry={() => void roles.refetch()} retrying={roles.isFetching} />
        ) : (
          <>
            {editing === 'new' && <RoleForm role={null} onDone={() => setEditing(null)} />}
            {list.length === 0 && editing === null && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardNote>None yet. Add the roles you have held, and the skills each took.</CardNote>
                <Button type="button" onClick={() => setEditing('new')} className="h-10" data-add-role-held>
                  Add a role
                </Button>
              </div>
            )}
            {list.length > 0 && (
              <ul className="divide-y divide-line" data-roles-held>
                {list.map((role) =>
                  editing !== null && editing !== 'new' && editing.id === role.id ? (
                    <li key={role.id} className="py-3">
                      <RoleForm role={role} onDone={() => setEditing(null)} />
                    </li>
                  ) : (
                    <RoleRow key={role.id} role={role} onEdit={() => setEditing(role)} />
                  )
                )}
              </ul>
            )}
          </>
        )}
      </div>
    </PageSection>
  );
}

function RoleRow({ role, onEdit }: { role: Experience; onEdit: () => void }) {
  const remove = useRemoveExperience();
  const [asking, setAsking] = useState(false);
  const where = [employerOf(role), role.factory?.name && role.factory.name !== employerOf(role) ? role.factory.name : null].filter(Boolean).join(' · ');
  const years = yearsOf(role);
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0" data-role-held={role.id}>
      {role.company && <CompanyLogo name={role.company.name} domain={role.company.domain} size={32} />}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text-1">
          {role.occupation ? (
            <Link to={`/occupations/${role.occupation.id}`} className="hover:underline">
              {role.title}
            </Link>
          ) : (
            role.title
          )}
        </p>
        {(where || years) && <p className="text-[13px] text-text-2">{[where, years].filter(Boolean).join(' · ')}</p>}
        {(role.skills.length > 0 || role.tools.length > 0) && (
          <p className="mt-0.5 text-[13px] text-text-3" data-role-held-skills>
            {role.skills.length > 0 ? plural(role.skills.length, 'skill', 'skills') : ''}
            {role.skills.length > 0 && role.tools.length > 0 ? ' · ' : ''}
            {role.tools.map((tool) => tool.name).join(', ')}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <button type="button" onClick={onEdit} className={textButtonClass} data-edit-role-held>
          Change
        </button>
        <button type="button" onClick={() => setAsking(true)} className={textButtonClass}>
          Remove
        </button>
      </div>
      <ConfirmDialog
        open={asking}
        title={`Remove ${role.title}?`}
        description={<p>It comes off your background. The skills it took stay on your list.</p>}
        confirmLabel="Remove"
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate(role.id, { onSuccess: () => setAsking(false) })}
        onCancel={() => setAsking(false)}
      />
    </li>
  );
}

/** One skill in the form: its id and name, and whether it came with the career. */
interface FormSkill {
  id: string;
  name: string;
  fromCareer: boolean;
}

const THIS_YEAR = new Date().getFullYear();

function RoleForm({ role, onDone }: { role: Experience | null; onDone: () => void }) {
  const base = useId();
  const save = useSaveExperience();
  const [military, setMilitary] = useState(false);
  const [career, setCareer] = useState<CareerOption | null>(role?.occupation ? { id: role.occupation.id, title: role.occupation.title } : null);
  const [title, setTitle] = useState(role && !role.occupation ? role.title : (role?.title ?? ''));
  const [company, setCompany] = useState<{ id: string; name: string } | null>(role?.company ? { id: role.company.id, name: role.company.name } : null);
  const [employer, setEmployer] = useState(role?.employer ?? '');
  const [factoryId, setFactoryId] = useState(role?.factory?.id ?? '');
  const [started, setStarted] = useState(role?.startedYear ? String(role.startedYear) : '');
  const [ended, setEnded] = useState(role?.endedYear ? String(role.endedYear) : '');
  const [now, setNow] = useState(role ? role.endedYear === null && role.startedYear !== null : false);
  const [skills, setSkills] = useState<FormSkill[]>(role ? role.skills.map((skill) => ({ ...skill, fromCareer: false })) : []);
  const [on, setOn] = useState<string[]>(role ? role.skills.map((skill) => skill.id) : []);
  const [tools, setTools] = useState<{ id: string; name: string }[]>(role?.tools ?? []);

  // The career's own record: its path's skills to keep or take off, and its service (a military career's employer).
  const detail = useQuery({ ...recordQuery('occupations', career?.id ?? null), enabled: Boolean(career), staleTime: 5 * 60_000 });
  const filledFor = useRef<string | null>(role?.occupation?.id ?? null);
  useEffect(() => {
    const data = detail.data;
    if (!data || !career || filledFor.current === career.id) return;
    filledFor.current = career.id;
    const path = data.skills.map((skill) => ({ id: skill.id, name: skill.name, fromCareer: true }));
    setSkills((was) => [...path, ...was.filter((skill) => !skill.fromCareer && !path.some((each) => each.id === skill.id))]);
    setOn((was) => [...new Set([...path.map((skill) => skill.id), ...was.filter((id) => !path.some((each) => each.id === id))])]);
    if (data.service && !company) setCompany({ id: data.service.id, name: data.service.name });
  }, [detail.data, career, company]);

  const companyDetail = useQuery({ ...recordQuery('companies', company?.id ?? null), enabled: Boolean(company), staleTime: 5 * 60_000 });
  const factories = useMemo(
    () => [...(companyDetail.data?.factories ?? [])].sort((a, b) => (a.state ?? '').localeCompare(b.state ?? '') || (a.city ?? '').localeCompare(b.city ?? '') || a.name.localeCompare(b.name)),
    [companyDetail.data]
  );

  const field = save.error instanceof ApiError ? ((save.error.payload as { field?: string } | undefined)?.field ?? null) : null;
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const body: ExperienceInput = {
      title: title.trim() || career?.title || '',
      occupationId: career?.id ?? null,
      companyId: company?.id ?? null,
      employer: company ? null : employer.trim() || null,
      factoryId: company && factoryId ? factoryId : null,
      startedYear: started ? Number(started) : null,
      endedYear: now ? null : ended ? Number(ended) : null,
      skills: on,
      tools: tools.map((tool) => tool.id),
    };
    save.mutate({ id: role?.id ?? null, body }, { onSuccess: onDone });
  };

  return (
    <form onSubmit={send} className="flex flex-col gap-4 rounded-xl border border-line-strong p-4" data-role-form>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <p className={labelClass}>{role ? `Change ${role.title}` : 'A role you have held'}</p>
        <button type="button" onClick={() => setMilitary((was) => !was)} className={textButtonClass} aria-pressed={military} data-military-role>
          {military ? 'A civilian career instead' : 'A military rating instead'}
        </button>
      </div>
      <Field label={military ? 'Rating, MOS or specialty' : 'Career'} htmlFor={`${base}-career`} hint="Choose the career it was, or write your own title below.">
        <CareerPicker
          id={`${base}-career`}
          value={career}
          military={military}
          onChange={(next) => {
            setCareer(next);
            if (next && !title) setTitle('');
          }}
        />
      </Field>
      <Field label="What you were called" htmlFor={`${base}-title`} optional={Boolean(career)}>
        <input id={`${base}-title`} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder={career?.title ?? 'Line Lead'} className={fieldClass} aria-invalid={field === 'title' || undefined} />
      </Field>

      <EmployerField base={base} company={company} employer={employer} onCompany={(next) => { setCompany(next); setFactoryId(''); }} onEmployer={setEmployer} />
      {company && factories.length > 0 && (
        <Field label="Factory" htmlFor={`${base}-factory`} optional>
          <select id={`${base}-factory`} value={factoryId} onChange={(event) => setFactoryId(event.target.value)} className={fieldClass} data-role-factory>
            <option value="">Not said</option>
            {factories.map((factory) => (
              <option key={factory.id} value={factory.id}>
                {[factory.city && factory.state ? `${factory.city}, ${factory.state}` : factory.state, factory.name].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </Field>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Started" htmlFor={`${base}-from`} optional className="w-28">
          <input id={`${base}-from`} inputMode="numeric" value={started} onChange={(event) => setStarted(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="2016" className={fieldClass} />
        </Field>
        {!now && (
          <Field label="Ended" htmlFor={`${base}-to`} optional className="w-28">
            <input id={`${base}-to`} inputMode="numeric" value={ended} onChange={(event) => setEnded(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder={String(THIS_YEAR)} className={fieldClass} aria-invalid={field === 'endedYear' || undefined} />
          </Field>
        )}
        <button type="button" role="checkbox" aria-checked={now} onClick={() => setNow((was) => !was)} className={cn('mb-1 flex min-h-10 items-center gap-2 text-sm text-text-1', focusRing)}>
          <span aria-hidden="true" className={cn('grid h-5 w-5 place-items-center rounded border', now ? 'border-text-1 bg-inverse-bg text-inverse-text' : 'border-line-strong')}>
            {now && <Check className="h-3.5 w-3.5" />}
          </span>
          I hold it now
        </button>
      </div>

      <fieldset>
        <legend className={cn(labelClass, 'mb-2')}>
          Skills it took {on.length > 0 && <span className="tabular-nums">· {on.length}</span>}
        </legend>
        {skills.length === 0 ? (
          <p className="mb-2 text-[13px] text-text-3">{career ? (detail.isPending ? 'Loading its skills.' : 'None yet.') : 'Choose a career for its skills, or add them one by one.'}</p>
        ) : (
          <ul className="mb-2 flex flex-wrap gap-1.5" data-role-skills>
            {skills.map((skill) => {
              const pressed = on.includes(skill.id);
              return (
                <li key={skill.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={pressed}
                    onClick={() => setOn((was) => (pressed ? was.filter((id) => id !== skill.id) : [...was, skill.id]))}
                    className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm [@media(pointer:coarse)]:min-h-11', focusRing, pressed ? 'border-text-1 text-text-1' : 'border-line-strong text-text-3')}
                    data-role-skill={skill.id}
                  >
                    {pressed && <Check aria-hidden="true" className="h-3.5 w-3.5" />}
                    {skill.name}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <SkillAdder
          id={`${base}-skill`}
          taken={skills.filter((skill) => on.includes(skill.id)).map((skill) => ({ id: skill.id, name: skill.name }))}
          onAdd={(skill) => {
            setSkills((was) => (was.some((each) => each.id === skill.id) ? was : [...was, { id: skill.id, name: skill.name, fromCareer: false }]));
            setOn((was) => (was.includes(skill.id) ? was : [...was, skill.id]));
          }}
        />
      </fieldset>

      <ToolField base={base} tools={tools} onChange={setTools} />

      {save.isError && <ErrorNote error={save.error} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" aria-disabled={save.isPending || (!career && title.trim().length < 2)} aria-busy={save.isPending} className={cn('h-10', busyButtonClass)} data-save-role-held>
          {role ? 'Save' : 'Add to my background'}
        </Button>
        <button type="button" onClick={onDone} className={textButtonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Who the role was for: a company we list, found by name, or the name written out when we do not list it. */
function EmployerField({
  base,
  company,
  employer,
  onCompany,
  onEmployer,
}: {
  base: string;
  company: { id: string; name: string } | null;
  employer: string;
  onCompany: (company: { id: string; name: string } | null) => void;
  onEmployer: (name: string) => void;
}) {
  const [typed, setTyped] = useState(employer);
  const term = useDebouncedValue(typed.trim());
  const found = useCompanySearch(company ? '' : term);
  const rows: FoundCompany[] = found.data?.companies ?? [];
  if (company) {
    return (
      <Field label="Employer" htmlFor={`${base}-employer`}>
        <div className="flex min-h-10 items-center gap-2" id={`${base}-employer`}>
          <span className="text-sm text-text-1" data-role-company>
            {company.name}
          </span>
          <button type="button" aria-label={`Not ${company.name}`} onClick={() => onCompany(null)} className={cn('grid h-8 w-8 place-items-center rounded-md text-text-3 hover:text-text-1', focusRing)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </Field>
    );
  }
  return (
    <Field label="Employer" htmlFor={`${base}-employer`} optional hint="Choose it if we list it; otherwise its name is kept as you write it.">
      <input
        id={`${base}-employer`}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          onEmployer(event.target.value);
        }}
        maxLength={120}
        placeholder="Company name"
        autoComplete="off"
        className={fieldClass}
        data-role-employer
      />
      {term.length >= 2 && rows.length > 0 && (
        <ul className="mt-1.5 flex flex-col" aria-label="Companies we list">
          {rows.slice(0, 5).map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => onCompany({ id: row.id, name: row.name })} className={cn('flex min-h-10 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-sm text-text-1 hover:bg-surface-hover', focusRing)} data-role-company-option={row.id}>
                <span className="min-w-0 truncate">{row.name}</span>
                {row.where && <span className="shrink-0 text-[13px] text-text-3">{row.where}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

/** The tools the person ran in the role, found by name. */
function ToolField({ base, tools, onChange }: { base: string; tools: { id: string; name: string }[]; onChange: (tools: { id: string; name: string }[]) => void }) {
  const [typed, setTyped] = useState('');
  const term = useDebouncedValue(typed.trim());
  const found = useQuery({ queryKey: ['tools', 'search', term], queryFn: () => toolsApi.search(term, 8), enabled: term.length >= 2, staleTime: 60_000 });
  const rows: ToolRow[] = (found.data ?? []).filter((tool) => !tools.some((each) => each.id === tool.id));
  return (
    <Field label="Tools you ran" htmlFor={`${base}-tools`} optional hint="Machines, controls, software and standards: Haas, Fanuc, SolidWorks, J-STD-001.">
      {tools.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" data-role-tools>
          {tools.map((tool) => (
            <li key={tool.id}>
              <button type="button" onClick={() => onChange(tools.filter((each) => each.id !== tool.id))} className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-full border border-text-1 px-3 text-sm text-text-1', focusRing)} aria-label={`${tool.name}, take it off`}>
                {tool.name}
                <X aria-hidden="true" className="h-3.5 w-3.5 text-text-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input id={`${base}-tools`} value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Find a tool" autoComplete="off" className={fieldClass} data-role-tool-search />
      {term.length >= 2 && rows.length > 0 && (
        <ul className="mt-1.5 flex flex-col">
          {rows.map((tool) => (
            <li key={tool.id}>
              <button
                type="button"
                onClick={() => {
                  onChange([...tools, { id: tool.id, name: tool.name }]);
                  setTyped('');
                }}
                className={cn('flex min-h-10 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-sm text-text-1 hover:bg-surface-hover', focusRing)}
                data-role-tool-option={tool.id}
              >
                <span className="min-w-0 truncate">{tool.name}</span>
                <span className="shrink-0 text-[13px] capitalize text-text-3">{tool.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

