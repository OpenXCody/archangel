import { Link } from 'react-router-dom';
import { ArrowRight } from '@/components/ui/icons';
import { cn, plural } from '@/lib/utils';
import { levelName } from '../../lib/stages';
import type { TaxonomyDomain } from '../../lib/api';
import { useKept } from '../../lib/kept';
import { atlasHref } from '../atlas/state';
import { Band, Panel, PanelHead, panelRowClass, secondaryActionClass } from '../layout/Panel';

/**
 * The Skills list in the taxonomy's own order, in the contained system
 * (`components/layout/Panel.tsx`).
 *
 * Each domain is a `Band`: a raised bar with its name at section size and how
 * many skills and groups it holds, closed when the page arrives, so the list
 * opens as an index of the sixteen domains with nothing cut short. Opened, the
 * bar holds under the header while its domain is on screen, its sentence
 * stands under it, and its skill groups follow in the taxonomy's order, one
 * panel each, the width of the page: the group's name and size over its
 * skills, which stand in columns that read down (two from a tablet, three
 * from a laptop), under the group's one sentence. A skill is its name, and under it its level and how many
 * careers use it ("Intermediate · 9 careers").
 * The domain ends in the way to the atlas, a button, opened on the field
 * that holds most of that domain's groups (`atlasHref`), and the next domain
 * begins with its own bar, which nobody can miss.
 */
export default function SkillTree({ domains }: { domains: TaxonomyDomain[] }) {
  // A list narrowed to one domain is that domain, open, whatever the person did to its bar in the whole list:
  // what they open and close there is kept apart from what they open and close in the index of all sixteen.
  const one = domains.length === 1;
  // Nothing is open when the list arrives; going Back to it returns it as it was left.
  const [open, setOpen] = useKept<Record<string, boolean>>('skills list', NONE);
  const keyOf = (slug: string) => (one ? `only:${slug}` : slug);
  const isOpen = (state: Record<string, boolean>, slug: string) => state[keyOf(slug)] ?? one;
  const toggle = (slug: string) => setOpen((current) => ({ ...current, [keyOf(slug)]: !isOpen(current, slug) }));

  return (
    <div className="space-y-2" data-skill-tree>
      {domains.map((domain) => {
        const skills = domain.groups.reduce((sum, group) => sum + group.skills.length, 0);
        return (
          <Band
            key={domain.slug}
            title={domain.name}
            meta={
              <>
                <span className="block text-text-2">{plural(skills, 'skill', 'skills')}</span>
                <span className="block">{plural(domain.groups.length, 'group', 'groups')}</span>
              </>
            }
            description={domain.description}
            open={isOpen(open, domain.slug)}
            onToggle={() => toggle(domain.slug)}
            actions={
              <Link to={atlasHref({ domain: domain.slug })} className={secondaryActionClass} data-band-atlas>
                {domain.name} on the atlas
                <ArrowRight aria-hidden="true" className="h-4 w-4 text-text-2" />
              </Link>
            }
            data-skill-domain={domain.slug}
          >
            <div className="space-y-3">
              {domain.groups.map((group) => (
                <Panel key={group.slug} data-skill-group={group.slug}>
                  <PanelHead title={group.name} meta={plural(group.skills.length, 'skill', 'skills')} />
                  {group.description && (
                    <p className="border-b border-line px-4 py-3 text-sm leading-relaxed text-text-2" data-group-about>
                      {group.description}
                    </p>
                  )}
                  {/* Columns read down: the group's skills stay in its own order, top to bottom, then across. */}
                  <ul className="-mt-px gap-0 [column-rule:1px_solid_var(--line)] md:columns-2 lg:columns-3">
                    {group.skills.map((skill) => (
                      <li key={skill.id} className="break-inside-avoid border-t border-line">
                        <Link to={`/skills/${skill.id}`} className={cn(panelRowClass, 'min-h-11 py-2')}>
                          <span className="min-w-0">
                            <span className="block break-words text-sm leading-snug text-text-1" data-skill-name>{skill.name}</span>
                            {/* Its level, and how many careers use it: what a person needs to know before opening it. */}
                            <span className="block text-[13px] leading-5 text-text-3" data-skill-line>
                              {[levelName(skill.level), skill.careers > 0 ? plural(skill.careers, 'career', 'careers') : null].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>
              ))}
            </div>
          </Band>
        );
      })}
    </div>
  );
}

/** No domain opened or closed by hand yet. */
const NONE: Record<string, boolean> = {};
