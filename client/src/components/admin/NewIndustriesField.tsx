import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn, plural } from '@/lib/utils';
import { MAX_NEW_INDUSTRIES } from '@shared/newIndustries';
import type { CountedNewIndustry } from '../../lib/api';
import { useSimilarNewIndustries } from '../../lib/records';
import { fieldClass, outlineButtonClass, textButtonClass } from '../account/parts';
import Picker from './Picker';

/** A new industry as the form holds it: its name, and whether the admin insisted it is new beside a near label. */
export interface ChosenNewIndustry {
  name: string;
  /** Not a label yet: saving the company adds it. */
  isNew?: boolean;
  /** Added although it comes close to a label that exists. */
  insisted?: boolean;
}

/** What the company's save sends for the field: each label by name, one insisted on as `{ name, new: true }`. */
export const newIndustriesBody = (value: ChosenNewIndustry[]): (string | { name: string; new: true })[] =>
  value.map((label) => (label.insisted ? { name: label.name, new: true as const } : label.name));

/** One row of the list under the box: a label there is, or the typed name as a new one. */
interface Choice {
  id: string;
  name: string;
  detail: string;
  /** The labels this new name comes close to: choosing it stops and offers them first. */
  near?: CountedNewIndustry[];
  isNew?: boolean;
}

interface NewIndustriesFieldProps {
  /** Id for the search box, so the label and a refusal's focus can find it. */
  id: string;
  value: ChosenNewIndustry[];
  onChange: (value: ChosenNewIndustry[]) => void;
  invalid?: boolean;
  describedBy?: string;
}

const carried = (label: CountedNewIndustry): string => plural(label.companies, 'company', 'companies');

/**
 * A company's new industries: up to two, in the order they are said. Each is found among the labels there are as
 * the admin types (the closest first, whatever the letter case, plural or spacing) or added as a new one. A new
 * name close to a label that exists ("Drone" beside "Drones") stops and offers that label first; the admin can
 * still say it is a different one. Nothing is written until the company is saved, and the server checks it again.
 */
export default function NewIndustriesField({ id, value, onChange, invalid, describedBy }: NewIndustriesFieldProps) {
  const full = value.length >= MAX_NEW_INDUSTRIES;
  // A new name that comes close to a label: held here until the admin takes the label or insists.
  const [stopped, setStopped] = useState<{ name: string; near: CountedNewIndustry[] } | null>(null);
  const has = (name: string) => value.some((label) => label.name.toLowerCase() === name.toLowerCase());
  const add = (label: ChosenNewIndustry) => {
    setStopped(null);
    if (!has(label.name) && !full) onChange([...value, label]);
  };

  const useOptions = (term: string) => {
    const found = useSimilarNewIndustries(term);
    const answer = found.data;
    const labels = answer ? [...(answer.existing ? [answer.existing] : []), ...answer.similar] : [];
    const data: Choice[] | undefined = answer && [
      ...labels.filter((label) => !has(label.name)).map((label) => ({ id: `label:${label.slug}`, name: label.name, detail: carried(label) })),
      // The typed name as a new label: only when it can be one and is not one already.
      ...(answer.name && !answer.problem && !answer.existing && !has(answer.name)
        ? [{ id: `new:${answer.name}`, name: answer.name, detail: 'Add as a new industry', near: answer.similar.filter((label) => label.near), isNew: true }]
        : []),
    ];
    const taken = answer?.existing && has(answer.existing.name) ? `${answer.existing.name} is already on this company.` : undefined;
    return { data, isPending: found.isPending, isError: found.isError, error: found.error, note: answer?.problem ?? taken };
  };

  const choose = (choice: Choice | null) => {
    if (!choice) return;
    if (choice.isNew && choice.near && choice.near.length > 0) setStopped({ name: choice.name, near: choice.near });
    else add({ name: choice.name, isNew: choice.isNew });
  };

  const move = (index: number) => {
    const next = [...value];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    onChange(next);
  };

  return (
    <div className="space-y-2" data-new-industries-field aria-describedby={describedBy}>
      {value.length > 0 && (
        <ol className={cn(fieldClass, 'divide-y divide-line !py-0', invalid && 'border-danger/60')}>
          {value.map((label, index) => (
            <li key={label.name} className="flex min-h-11 items-center gap-3 py-1.5" data-new-industry-chosen={label.name}>
              <span className="w-4 shrink-0 text-sm tabular-nums text-text-3">{index + 1}</span>
              <span className="min-w-0 flex-1 break-words text-sm text-text-1">
                {label.name}
                {label.isNew && <span className="ml-2 text-text-3">New</span>}
              </span>
              {index > 0 && (
                <button type="button" onClick={() => move(index)} aria-label={`Move ${label.name} up`} className={cn(textButtonClass, 'flex min-h-9 shrink-0 items-center')}>
                  Up
                </button>
              )}
              <button
                type="button"
                // With both chosen there is no search box: the first row answers for the field.
                id={full && index === 0 ? id : undefined}
                onClick={() => onChange(value.filter((each) => each.name !== label.name))}
                aria-label={`Remove ${label.name}`}
                className={cn(textButtonClass, 'flex min-h-9 shrink-0 items-center')}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}
      {!full && (
        <Picker<Choice>
          id={id}
          value={null}
          onChange={choose}
          useOptions={useOptions}
          placeholder={value.length > 0 ? 'Add a second' : 'Housing, Drones'}
          listLabel="New industries"
          detail={(choice) => choice.detail}
          invalid={invalid && value.length === 0}
        />
      )}
      {stopped && !full && (
        <div role="alert" className="rounded-lg border border-line-strong px-3 py-2.5 text-sm" data-new-industry-stop={stopped.name}>
          <p className="text-text-1">
            {stopped.near.length === 1
              ? `“${stopped.near[0].name}” is already a new industry, on ${carried(stopped.near[0])}.`
              : `${stopped.near.map((label) => `“${label.name}”`).join(' and ')} are already new industries.`}{' '}
            Is “{stopped.name}” the same?
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            {stopped.near.map((label) => (
              <Button key={label.slug} type="button" variant="outline" onClick={() => add({ name: label.name })} className={cn('h-9', outlineButtonClass)} data-new-industry-use={label.slug}>
                Use {label.name}
              </Button>
            ))}
            <button type="button" onClick={() => add({ name: stopped.name, isNew: true, insisted: true })} className={cn(textButtonClass, 'flex min-h-9 items-center')} data-new-industry-insist>
              No, add “{stopped.name}” as a different one
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
