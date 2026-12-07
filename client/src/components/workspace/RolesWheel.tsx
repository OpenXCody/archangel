import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import type { EmployerRole } from '../../lib/employer';
import { LoadError } from '../account/parts';
import { wordsOf, type Hit } from '../atlas/camera';
import { placesOf } from '../atlas/model';
import { useAtlasModel } from '../atlas/useAtlasModel';
import WheelStage from '../atlas/WheelStage';
import { roleKey } from '../../lib/yourCompany';
import type { Overlay } from '../atlas/wheel';

/**
 * A company's own atlas: the wheel at rest with every one of its roles laid
 * over it together, as one route in the accent. The role the list beside it
 * points at (`lit`: a career's id) keeps the accent's full strength and the
 * rest step back. It says what a mouse is on (`onUnder`), for the caption over
 * it to name.
 *
 * The wheel is looked at, not worked: the list is the control. Its own chunk
 * of code (the engine), asked for only by a company that has a role.
 */
/** What the pointer is on, in the Atlas's words: where it lies, its group, its skill; each '' where the pointer names none. */
export interface WheelWords {
  where: string;
  group: string;
  skill: string;
}

interface RolesWheelProps {
  roles: readonly EmployerRole[];
  /** The career whose role is pointed at in the list, or null. */
  lit: string | null;
  companyName: string;
  /** What a mouse is on, on the wheel; null when it leaves. */
  onUnder?: (words: WheelWords | null) => void;
  className?: string;
}

export default function RolesWheel({ roles, lit, companyName, onUnder, className }: RolesWheelProps) {
  const { taxonomy, model } = useAtlasModel();

  const need = useMemo(() => (model ? placesOf(model, roles.flatMap((role) => role.skillIds)) : null), [model, roles]);
  const one = useMemo(() => roles.find((role) => roleKey(role) === lit) ?? null, [roles, lit]);
  const litPlaces = useMemo(() => (model && one ? new Set(placesOf(model, one.skillIds)) : null), [model, one]);
  const overlay: Overlay | null = useMemo(() => (need ? { need, have: null, held: null, lit: litPlaces } : null), [need, litPlaces]);

  if (taxonomy.isError && !model) {
    return (
      <div className={cn('p-4', className)}>
        <LoadError error={taxonomy.error} onRetry={() => void taxonomy.refetch()} retrying={taxonomy.isFetching} />
      </div>
    );
  }
  if (!model || model.N === 0) return <div className={className} aria-busy={!model || undefined} />;

  return (
    <WheelStage
      model={model}
      overlay={overlay}
      onHover={(hit: Hit | null) => onUnder?.(hit ? wordsOf(model, hit) : null)}
      label={`The skills of ${companyName}'s roles drawn on the Atlas of Manufacturing. The list of roles holds the same in words.`}
      className={className}
    />
  );
}
