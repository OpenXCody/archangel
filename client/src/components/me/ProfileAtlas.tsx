import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { cn, plural } from '@/lib/utils';
import { employerOf, yearsCovered, type Experience } from '../../lib/experience';
import type { MySkill } from '../../lib/seeker';
import { useAtlasModel } from '../atlas/useAtlasModel';
import WheelStage from '../atlas/WheelStage';
import type { Overlay } from '../atlas/wheel';
import { panelClass } from '../layout/Panel';

/**
 * The head of the Skill Profile: the person at a glance. Their own atlas, the
 * real wheel with every skill they hold laid over it as /atlas lays it (bright
 * is the person), and beside it their figures: skills held, roles held,
 * years, employers. The wheel is a display; "On the Atlas" opens it whole.
 */
export default function ProfileAtlas({ skills, roles }: { skills: readonly MySkill[]; roles: readonly Experience[] }) {
  const { model } = useAtlasModel();
  const heldIds = useMemo(() => skills.filter((skill) => skill.status === 'held').map((skill) => skill.skillId), [skills]);
  const overlay: Overlay | null = useMemo(() => {
    if (!model || heldIds.length === 0) return null;
    const places = heldIds.flatMap((id) => {
      const s = model.skillById.get(id);
      return s === undefined ? [] : [s];
    });
    return { need: places, have: null, held: new Set(places), lit: null };
  }, [model, heldIds]);

  const employers = new Set(roles.map((role) => employerOf(role)).filter(Boolean)).size;
  const years = yearsCovered(roles);
  const tools = new Set([...roles.flatMap((role) => role.tools.map((tool) => tool.id)), ...skills.flatMap((skill) => (skill.tools ?? []).map((tool) => tool.id))]).size;
  const figures = [
    { label: 'Skills held', value: heldIds.length },
    { label: 'Roles', value: roles.length },
    { label: 'Years', value: years },
    { label: 'Employers', value: employers },
    { label: 'Tools', value: tools },
  ].filter((figure) => figure.value > 0);

  return (
    <section className={cn(panelClass, 'mb-8 grid grid-cols-1 overflow-hidden sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]')} aria-label="Your skills on the Atlas" data-profile-atlas>
      <div className="relative min-w-0">
        {model && model.N > 0 ? (
          <WheelStage
            model={model}
            overlay={overlay}
            label={`The ${plural(heldIds.length, 'skill', 'skills')} you hold, drawn on the Atlas of Manufacturing.`}
            className="h-[300px] sm:h-[340px]"
          />
        ) : (
          <div className="h-[300px] sm:h-[340px]" aria-busy="true" />
        )}
      </div>
      <div className="flex flex-col justify-between gap-4 border-t border-line p-4 sm:border-l sm:border-t-0">
        {figures.length > 0 ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-1" data-profile-figures>
            {figures.map((figure) => (
              <div key={figure.label}>
                <dt className="text-[13px] text-text-3">{figure.label}</dt>
                <dd className="text-[22px] font-semibold tabular-nums leading-tight text-text-1">{figure.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-text-2">Your skills light up here as you add the roles you have held.</p>
        )}
        <Link to="/atlas" className="text-sm text-text-1 underline" data-profile-atlas-link>
          On the Atlas
        </Link>
      </div>
    </section>
  );
}
