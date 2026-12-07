import { Suspense, lazy, useEffect, useId, useState, type FocusEvent, type FormEvent, type PointerEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from '@/components/ui/icons';
import { cn } from '@/lib/utils';
import type { EmployerCompany, EmployerRole } from '../../lib/employer';
import { ApiError } from '../../lib/http';
import { useAddOwnRole, useAddVersion } from '../../lib/versions';
import { ownRoleEditorHref, roleEditorHref, roleHref, roleKey, roleLine } from '../../lib/yourCompany';
import { ownRoleTitle } from '@shared/versions';
import CareerPicker from '../account/CareerPicker';
import { CardNote, ErrorNote, busyButtonClass, fieldClass, textButtonClass } from '../account/parts';
import { DetailSection, RecordList, RecordRow } from '../layout/Page';
import { panelClass, secondaryActionClass } from '../layout/Panel';

import type { WheelWords } from './RolesWheel';

// The wheel's engine is its own chunk: a company with no role yet never asks for it.
const RolesWheel = lazy(() => import('./RolesWheel'));

/**
 * The stage of the company's atlas. Above the list it is as tall as it is wide, to a limit; beside the list (from
 * 1024px) it is as tall as a wheel with its fields named round it needs, and never taller than the window leaves.
 */
const STAGE = 'aspect-square max-h-[30rem] w-full lg:aspect-auto lg:h-[min(34rem,calc(100dvh-var(--header-height)-3.5rem))] lg:max-h-none';

const count = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? word : `${word}s`}`;

/** How many skills the roles have between them, each counted once. */
const skillsOf = (roles: readonly EmployerRole[]): number => new Set(roles.flatMap((role) => role.skillIds)).size;

/** The role a row belongs to, from anything inside it. */
const roleOf = (target: EventTarget | null): string | null => (target instanceof Element ? (target.closest('[data-role-row]')?.getAttribute('data-role-row') ?? null) : null);

/**
 * Your company's Roles view: the company's roles (its versions of careers, and its own roles that are no career of
 * the catalogue), each a row that opens its editor, and the way to add one: choosing a career, or naming a role of
 * the company's own. Beside the list from 1024px, above it under that, the company's own atlas: the wheel with every
 * role's skills laid over it together, and the role whose row is under the pointer or holds the keyboard's focus lit
 * among them. With no role yet there is no wheel.
 */
export default function RolesView({ company }: { company: EmployerCompany }) {
  const navigate = useNavigate();
  const add = useAddVersion(company.companyId);
  const addOwn = useAddOwnRole(company.companyId);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const ownId = useId();
  const roles = company.roles ?? [];
  const [lit, setLit] = useState<string | null>(null);
  const one = roles.find((role) => roleKey(role) === lit) ?? null;
  const busy = add.isPending || addOwn.isPending;
  const [under, setUnder] = useState<WheelWords | null>(null);
  const pickerId = `add-role-${company.companyId}`;

  // The field takes the keyboard as it opens: the press that opened it asked for it.
  useEffect(() => {
    if (adding) document.getElementById(pickerId)?.focus();
  }, [adding, pickerId]);

  const choose = (career: { id: string; title: string } | null) => {
    if (!career || busy) return;
    const open = () => navigate(roleEditorHref(company.companyId, career.id));
    // A career the company already has a role for simply opens.
    if (roles.some((role) => role.occupation?.id === career.id)) return open();
    add.mutate(career.id, {
      onSuccess: open,
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) open();
      },
    });
  };

  // A role of the company's own, by its name. A name a career has is that career's role; one of its own roles' opens it.
  const addNamed = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const title = ownRoleTitle(name);
    if (!title) {
      setNameProblem("A role's name is 2 to 80 characters.");
      document.getElementById(ownId)?.focus();
      return;
    }
    addOwn.mutate(title, {
      onSuccess: (role) => navigate(ownRoleEditorHref(company.companyId, role.role.id)),
      onError: (error) => {
        if (!(error instanceof ApiError) || error.status !== 409) return;
        const said = error.payload as { career?: { id: string; title: string }; existing?: { roleId: string } } | undefined;
        if (said?.career) choose(said.career);
        else if (said?.existing) navigate(ownRoleEditorHref(company.companyId, said.existing.roleId));
      },
    });
  };

  // One listener for the list: the row under a mouse, or the row that holds the keyboard's focus.
  const point = {
    // A mouse over the list but on no row leaves lit the row that holds the focus.
    onPointerOver: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setLit(roleOf(event.target) ?? roleOf(document.activeElement));
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setLit(roleOf(document.activeElement));
    },
    onFocus: (event: FocusEvent) => setLit(roleOf(event.target)),
    onBlur: (event: FocusEvent) => setLit(roleOf(event.relatedTarget)),
  };

  return (
    <div className={cn('grid grid-cols-1 gap-3', roles.length > 0 && 'lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start')} data-roles-view={company.companyId}>
      <div className="min-w-0" {...point}>
        <DetailSection
          title="Roles"
          note={roles.length > 0 ? roles.length.toLocaleString('en-US') : undefined}
          // While a career is being chosen the picker's list hangs out of the card, over what is under it.
          className={cn('mt-0', adding && 'overflow-visible')}
          action={
            !adding && (
              <button
                type="button"
                onClick={() => {
                  add.reset();
                  addOwn.reset();
                  setName('');
                  setNameProblem(null);
                  setAdding(true);
                }}
                className={cn(secondaryActionClass, 'h-9 rounded-lg sm:h-9')}
                data-add-role
              >
                Add a role
              </button>
            )
          }
        >
          {adding && (
            <div className="-mx-4 -mt-3 border-b border-line px-4 py-3" data-add-role-form>
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <label htmlFor={pickerId} className="text-sm font-medium text-text-2">
                  Career
                </label>
                {busy ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-text-3" role="status">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Adding
                  </span>
                ) : (
                  <button type="button" onClick={() => setAdding(false)} className={cn(textButtonClass, busyButtonClass, 'text-xs')}>
                    Cancel
                  </button>
                )}
              </div>
              <CareerPicker id={pickerId} value={null} onChange={choose} disabled={busy} />
              {add.error && !(add.error instanceof ApiError && add.error.status === 409) && <ErrorNote error={add.error} className="mt-2" />}
              <form onSubmit={addNamed} noValidate className="mt-3" data-add-own-role>
                <label htmlFor={ownId} className="mb-1.5 block text-sm font-medium text-text-2">
                  Or name a role of your own
                </label>
                <div className="flex gap-2">
                  <input
                    id={ownId}
                    type="text"
                    autoComplete="off"
                    maxLength={80}
                    value={name}
                    aria-invalid={nameProblem ? true : undefined}
                    aria-describedby={nameProblem ? `${ownId}-problem` : undefined}
                    onChange={(event) => {
                      setName(event.target.value);
                      setNameProblem(null);
                      addOwn.reset();
                    }}
                    className={cn(fieldClass, 'min-w-0 flex-1')}
                  />
                  <button type="submit" aria-disabled={busy || undefined} className={cn(secondaryActionClass, busyButtonClass, 'h-[42px] shrink-0 rounded-lg sm:h-[42px]')}>
                    Add
                  </button>
                </div>
                {nameProblem && (
                  <p id={`${ownId}-problem`} role="alert" className="mt-1.5 text-xs text-danger">
                    {nameProblem}
                  </p>
                )}
                {addOwn.error && !(addOwn.error instanceof ApiError && addOwn.error.status === 409) && <ErrorNote error={addOwn.error} className="mt-2" />}
              </form>
            </div>
          )}
          {roles.length === 0 ? (
            <CardNote className={cn(adding && 'pt-3')}>None yet.</CardNote>
          ) : (
            <RecordList data-roles={company.companyId}>
              {roles.map((role) => (
                <RecordRow
                  key={roleKey(role)}
                  to={roleHref(company.companyId, role)}
                  title={role.title}
                  subtitle={roleLine(role)}
                  data-role-row={roleKey(role)}
                  data-own-role={role.occupation ? undefined : ''}
                  data-lit={lit === roleKey(role) ? '' : undefined}
                />
              ))}
            </RecordList>
          )}
        </DetailSection>
      </div>

      {roles.length > 0 && (
        // After the list for the keyboard and a screen reader (the list is the control); above it on a narrow screen.
        <div className={cn(panelClass, 'order-first lg:sticky lg:top-[calc(var(--header-height)+0.75rem)] lg:order-none')} data-roles-atlas>
          {/* What is drawn, in the list's own words: every role together, or the one that is pointed at. Under a
              mouse, the row's other end names what the pointer is on, in the Atlas's words. */}
          <div className="flex items-baseline justify-between gap-4 px-4 pt-3 text-[13px] leading-[18px] text-text-3">
            <p className="min-w-0 truncate" data-roles-caption>
              <span className="font-medium text-text-1">{one ? one.title : count(roles.length, 'role')}</span>
              {' · '}
              {count(one ? one.skillIds.length : skillsOf(roles), 'skill')}
            </p>
            <p aria-hidden="true" className="hidden min-w-0 truncate text-right lg:block" data-wheel-readout>
              {under &&
                [
                  { text: under.where, strong: false },
                  { text: under.group, strong: true },
                  { text: under.skill, strong: false },
                ]
                  .filter((word) => word.text)
                  .map((word, at) => (
                    <span key={at}>
                      {at > 0 && ' · '}
                      <span className={word.strong ? 'font-medium text-text-1' : undefined}>{word.text}</span>
                    </span>
                  ))}
            </p>
          </div>
          <Suspense fallback={<div className={STAGE} aria-busy="true" />}>
            <RolesWheel roles={roles} lit={lit} companyName={company.companyName} onUnder={setUnder} className={STAGE} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
