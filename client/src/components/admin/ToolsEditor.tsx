import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toolsApi, type ToolKind } from '../../lib/api';
import { publicKeys } from '../../lib/queryKeys';
import { useChangeTools, type EditorTool, type RecordView, type ToolChange } from '../../lib/records';
import { TOOL_KIND_WORD, toolMaker } from '../../lib/tools';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { ErrorNote, busyButtonClass, cardClass, fieldClass, outlineButtonClass, rowClass, selectTriggerClass, textButtonClass } from '../account/parts';
import ConfirmDialog from '../layout/ConfirmDialog';
import Panel from './Panel';
import { useAdminNotice } from './AdminNotice';

const TOOLS_MAX = 40;
const KINDS = Object.keys(TOOL_KIND_WORD) as ToolKind[];
const iconButtonClass = cn(
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-2 transition-colors hover:text-text-1',
  'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:text-text-2'
);

/**
 * A skill's tools, where they are corrected: the product lines the skill is
 * run on, in the order they are shown. A listed tool is found by name and put
 * on the skill; one that is not listed is added by its name and kind; one is
 * renamed in place (wherever it is used), moved up or down, or taken off this
 * skill. Each act is saved as it is made and written to the history. Taking
 * off a tool people have marked says how many and asks first: their marks for
 * this skill go with it.
 */
export default function ToolsEditor({ record, onChanged }: { record: RecordView; onChanged: () => Promise<unknown> }) {
  const notice = useAdminNotice();
  const change = useChangeTools(record.id);
  const tools = record.toolsRun ?? [];
  const [adding, setAdding] = useState('');
  const [kind, setKind] = useState<ToolKind>('machine');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<EditorTool | null>(null);
  const typed = useDebouncedValue(adding.replace(/\s+/g, ' ').trim(), 250);
  const found = useQuery({
    queryKey: publicKeys.picker('tool', typed),
    queryFn: () => toolsApi.search(typed, 8),
    enabled: typed.length >= 2,
    staleTime: 30_000,
  });
  const has = new Set(tools.map((tool) => tool.id));
  const offered = (found.data ?? []).filter((tool) => !has.has(tool.id));
  const exact = (found.data ?? []).some((tool) => tool.name.toLowerCase() === typed.toLowerCase());
  const full = tools.length >= TOOLS_MAX;

  const send = (what: ToolChange, said: string, after?: () => void, focus?: string) => {
    if (change.isPending) return;
    change.mutate(what, {
      onSuccess: async () => {
        await onChanged();
        after?.();
        notice.say(said, { focus });
      },
    });
  };

  const create = () => {
    const name = adding.replace(/\s+/g, ' ').trim();
    if (!name || full) return;
    send({ act: 'create', name, kind }, `Added ${name} to the tools of ${record.name}.`, () => setAdding(''));
  };
  const rename = (tool: EditorTool) => {
    const name = (renaming?.name ?? '').replace(/\s+/g, ' ').trim();
    if (!name || name === tool.name) {
      setRenaming(null);
      return;
    }
    send({ act: 'rename', toolId: tool.id, name }, `Renamed ${tool.name} to ${name}.`, () => setRenaming(null));
  };
  const move = (index: number, by: -1 | 1) => {
    const order = tools.map((tool) => tool.id);
    const to = index + by;
    if (to < 0 || to >= order.length) return;
    [order[index], order[to]] = [order[to], order[index]];
    send({ act: 'order', order }, `Moved ${tools[index].name} ${by < 0 ? 'up' : 'down'}.`);
  };
  const remove = (tool: EditorTool) =>
    send({ act: 'remove', toolId: tool.id }, `Took ${tool.name} off the tools of ${record.name}.`, () => setRemoving(null), '#tool-add');

  return (
    <Panel title="Tools" description="The product lines this skill is run on, in the order they are shown. A person who has the skill marks the ones they have run.">
      <div className={cardClass} data-tools-editor>
        {tools.length === 0 ? (
          <p className="text-sm text-text-2">None yet.</p>
        ) : (
          <ul>
            {tools.map((tool, index) => (
              <li key={tool.id} className={cn(rowClass, 'flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5')} data-tool-row={tool.id}>
                {renaming?.id === tool.id ? (
                  <form
                    className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      rename(tool);
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={`New name for ${tool.name}`}
                      value={renaming.name}
                      maxLength={80}
                      onChange={(event) => setRenaming({ id: tool.id, name: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') setRenaming(null);
                      }}
                      className={cn(fieldClass, 'min-h-9 flex-1 basis-40 py-1')}
                    />
                    <button type="submit" aria-busy={change.isPending} aria-disabled={change.isPending} className={cn(textButtonClass, 'flex min-h-9 items-center')}>
                      Save
                    </button>
                    <button type="button" onClick={() => setRenaming(null)} className={cn(textButtonClass, 'flex min-h-9 items-center')}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 basis-20 break-words text-sm text-text-1">
                      {tool.name}
                      <span className="block text-xs text-text-3">{[TOOL_KIND_WORD[tool.kind], toolMaker(tool)].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="flex shrink-0 items-center">
                      <button
                        type="button"
                        aria-label={`Move ${tool.name} up`}
                        aria-disabled={index === 0 || change.isPending}
                        onClick={() => move(index, -1)}
                        className={iconButtonClass}
                      >
                        <ChevronUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${tool.name} down`}
                        aria-disabled={index === tools.length - 1 || change.isPending}
                        onClick={() => move(index, 1)}
                        className={iconButtonClass}
                      >
                        <ChevronDown className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          change.reset();
                          setRenaming({ id: tool.id, name: tool.name });
                        }}
                        aria-label={`Rename ${tool.name}`}
                        className={cn(textButtonClass, 'ml-1 flex min-h-9 items-center')}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          change.reset();
                          // Nobody marked it: nothing to ask about.
                          if (tool.people > 0) setRemoving(tool);
                          else remove(tool);
                        }}
                        aria-label={`Take ${tool.name} off`}
                        className={cn(textButtonClass, 'ml-3 flex min-h-9 items-center')}
                        data-remove-tool
                      >
                        Take off
                      </button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        <form
          className={cn('pt-4', tools.length > 0 && 'mt-3 border-t border-line')}
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <label htmlFor="tool-add" className="mb-1.5 block text-sm font-medium text-text-2">
            Add a tool
          </label>
          <input
            id="tool-add"
            value={adding}
            maxLength={80}
            autoComplete="off"
            placeholder="A tool's name, as people say it"
            onChange={(event) => {
              change.reset();
              setAdding(event.target.value);
            }}
            className={cn(fieldClass, 'max-w-[24rem]')}
          />
          {typed.length >= 2 && offered.length > 0 && (
            <ul className="mt-2 max-w-[24rem]" aria-label="Tools that are listed" data-tool-found>
              {offered.map((tool) => (
                <li key={tool.id} className={rowClass}>
                  <button
                    type="button"
                    aria-disabled={change.isPending || full}
                    onClick={() => {
                      if (full) return;
                      send({ act: 'add', toolId: tool.id }, `Added ${tool.name} to the tools of ${record.name}.`, () => setAdding(''));
                    }}
                    className="flex min-h-11 w-full flex-col items-start justify-center py-1.5 text-left text-sm text-text-1 hover:bg-surface-hover"
                  >
                    {tool.name}
                    <span className="text-xs text-text-3">{[TOOL_KIND_WORD[tool.kind], toolMaker(tool)].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {typed.length >= 1 && !exact && (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,12rem)_auto]">
              <label className="sr-only" htmlFor="tool-kind">
                Kind
              </label>
              <select id="tool-kind" value={kind} onChange={(event) => setKind(event.target.value as ToolKind)} className={selectTriggerClass}>
                {KINDS.map((each) => (
                  <option key={each} value={each}>
                    {TOOL_KIND_WORD[each]}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                variant="outline"
                aria-disabled={!adding.trim() || change.isPending || full}
                aria-busy={change.isPending}
                className={cn('h-[42px] justify-self-start', outlineButtonClass, busyButtonClass)}
              >
                Add new tool
              </Button>
            </div>
          )}
          {full && <p className="mt-1.5 text-xs text-text-3">A skill has at most {TOOLS_MAX} tools.</p>}
        </form>
        {/* While the question is open the refusal is shown in it. */}
        {!removing && <ErrorNote error={change.error} className="mt-3" />}

        <ConfirmDialog
          open={Boolean(removing)}
          title="Take tool off"
          description={
            <>
              <p>
                <span className="font-medium text-text-1">{removing?.name}</span>, a tool of {record.name}.
              </p>
              <p data-tool-people>
                {removing?.people === 1 ? '1 person has marked it. Their mark goes with it.' : `${(removing?.people ?? 0).toLocaleString('en-US')} people have marked it. Their marks go with it.`}
              </p>
              <p>The tool stays, with its other skills. Cannot be undone.</p>
            </>
          }
          confirmLabel="Take off"
          busy={change.isPending}
          error={change.error}
          onConfirm={() => {
            if (removing) remove(removing);
          }}
          onCancel={() => setRemoving(null)}
        />
      </div>
    </Panel>
  );
}
