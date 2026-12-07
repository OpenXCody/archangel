import { factoryNameBesideCompany } from '@shared/factoryName';
import { cityState } from '@shared/places';
import type { EmployerCompany, EmployerFactory, EmployerRole } from './employer';

/**
 * Your company (`/employer`): the workspace of a person here to hire. One
 * company at a time, named in the address (`?company=<id or slug>`; without
 * it, the person's first), and three views of it, also in the address
 * (`?view=roles`, `?view=factories`; Jobs is the page as it opens and writes
 * nothing). What a row says about a role or a factory is worked out here, so
 * a unit test holds the words.
 */

export const COMPANY_VIEWS = ['jobs', 'roles', 'factories', 'talent', 'supply'] as const;
export type CompanyView = (typeof COMPANY_VIEWS)[number];

export const COMPANY_VIEW_LABEL: Record<CompanyView, string> = { jobs: 'Jobs', roles: 'Roles', factories: 'Factories', talent: 'Talent', supply: 'Supply' };

/** The view an address names; Jobs for none, and for a word that is no view. */
export function readCompanyView(value: string | null | undefined): CompanyView {
  return (COMPANY_VIEWS as readonly string[]).includes(value ?? '') ? (value as CompanyView) : 'jobs';
}

/** The company an address names among the person's own, by id or slug; null when it names none of them. */
export function companyAt<T extends Pick<EmployerCompany, 'companyId' | 'slug'>>(companies: readonly T[], named: string | null | undefined): T | null {
  if (!named) return null;
  const wanted = named.trim().toLowerCase();
  return companies.find((company) => company.companyId === wanted || (company.slug ?? '').toLowerCase() === wanted) ?? null;
}

/**
 * The address of Your company at a company and a view. The first company and the Jobs view are the page as it
 * opens, and are not written: pass `company` only for another than the first.
 */
export function yourCompanyHref({ company, view, post }: { company?: string | null; view?: CompanyView; post?: boolean } = {}): string {
  const params = new URLSearchParams();
  if (post) params.set('post', '1');
  if (company) params.set('company', company);
  if (view && view !== 'jobs') params.set('view', view);
  const query = params.toString();
  return query ? `/employer?${query}` : '/employer';
}

/**
 * Where a company's people change one of its roles (its version of a career): Your company, with the company and
 * the career in the address.
 */
export function roleEditorHref(companyId: string, occupationId: string): string {
  return `/employer?company=${companyId}&career=${occupationId}`;
}

/** Where a company's people change one of its own roles (no career behind it): Your company, with the role in the address. */
export function ownRoleEditorHref(companyId: string, roleId: string): string {
  return `/employer?company=${companyId}&role=${roleId}`;
}

/** A role's editor: its career's, or for the company's own role, its own. */
export function roleHref(companyId: string, role: Pick<EmployerRole, 'id' | 'occupation'>): string {
  return role.occupation ? roleEditorHref(companyId, role.occupation.id) : ownRoleEditorHref(companyId, role.id);
}

/** What a role is known by in the list and on the wheel: its career, or for the company's own role, its own id. */
export function roleKey(role: Pick<EmployerRole, 'id' | 'occupation'>): string {
  return role.occupation?.id ?? role.id;
}

/** A company's Roles view, by the company's id or slug: where a role's editor goes back to. */
export function rolesHref(company: string): string {
  return yourCompanyHref({ company, view: 'roles' });
}

const skills = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'skill' : 'skills'}`;

/**
 * The one grey line under a role: how many skills it has, and only where it differs from the standard career, how:
 * "24 skills", "22 skills · 22 of the standard's 23", "25 skills · all 23 of the standard · 2 of your own",
 * "24 skills · 22 of the standard's 23 · 2 of your own" (the role editor's own words), led by "Draft" until it is
 * published. The company's own role, which has no standard and is not published, says so: "12 skills · your own role".
 */
export function roleLine(role: Pick<EmployerRole, 'standard' | 'used' | 'own'> & { occupation?: EmployerRole['occupation']; published?: boolean }): string {
  const total = role.used + role.own;
  if (role.occupation === null) return total === 0 ? 'No skills · your own role' : `${skills(total)} · your own role`;
  // A version not yet published says so first: it is the company's alone until it is.
  const line = roleCount(role, total);
  return role.published === false ? `Draft · ${line}` : line;
}

function roleCount(role: Pick<EmployerRole, 'standard' | 'used' | 'own'>, total: number): string {
  if (total === 0) return 'No skills';
  const parts = [skills(total)];
  const short = role.used < role.standard;
  if (short) parts.push(`${role.used.toLocaleString('en-US')} of the standard's ${role.standard.toLocaleString('en-US')}`);
  else if (role.own > 0 && role.standard > 0) parts.push(`all ${role.standard.toLocaleString('en-US')} of the standard`);
  if (role.own > 0 && role.standard > 0) parts.push(`${role.own.toLocaleString('en-US')} of your own`);
  return parts.join(' · ');
}

/**
 * A factory's row under its company: its own name beside the company's (the town where it has no other), then one
 * grey line of the town (where the name has not said it), its people where known and its open jobs where it has any.
 */
export function factoryRow(factory: EmployerFactory, companyName: string): { name: string; line: string | null } {
  const place = cityState(factory.city, factory.state);
  const own = factoryNameBesideCompany(factory, companyName);
  const name = own ?? (place || companyName);
  const people = factory.workforceSize ?? null;
  const open = factory.openJobs ?? 0;
  const line = [
    own && place ? place : null,
    people !== null && people > 0 ? `${people.toLocaleString('en-US')} ${people === 1 ? 'person' : 'people'}` : null,
    open > 0 ? `${open.toLocaleString('en-US')} open ${open === 1 ? 'job' : 'jobs'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return { name, line: line || null };
}

/** A company's factories in the order its list opens on: most people first (a headcount not known last), then by name. */
export function factoriesInOrder(factories: readonly EmployerFactory[], companyName: string): EmployerFactory[] {
  const name = (factory: EmployerFactory) => factoryRow(factory, companyName).name;
  return [...factories].sort(
    (a, b) => (b.workforceSize ?? -1) - (a.workforceSize ?? -1) || name(a).localeCompare(name(b), 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id)
  );
}

/**
 * The roles a factory has, as its row in Your company's Factories says them under its line: each role's name with how
 * many people the factory needs in it where the company has said ("Welder 12 · Design Architect 3"), in the roles'
 * order. Empty when no role is placed there.
 */
export function factoryRoles(factoryId: string, roles: readonly Pick<EmployerRole, 'title' | 'factories'>[]): string {
  return roles
    .flatMap((role) => {
      const line = role.factories?.find((each) => each.factoryId === factoryId);
      return line ? [line.people === null ? role.title : `${role.title} ${line.people.toLocaleString('en-US')}`] : [];
    })
    .join(' · ');
}
