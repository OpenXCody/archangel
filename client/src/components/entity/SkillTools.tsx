import { useState } from 'react';
import type { ToolRow } from '../../lib/api';
import { toolMaker, toolPath } from '../../lib/tools';
import { DetailSection, RecordList, RecordRow, ShowAll } from '../layout/Page';

/** How many of a skill's tools are listed before "Show all". */
const TOOLS_SHOWN = 5;

/**
 * A skill's tools: the product lines it is run on, in the order they are
 * shown, each a row with its company (or its maker's name) in the grey line,
 * opening the tool's page. Nothing on a skill's page marks anything.
 */
export default function SkillTools({ tools }: { tools: ToolRow[] }) {
  const [showAll, setShowAll] = useState(false);
  if (tools.length === 0) return null;
  const shown = showAll ? tools : tools.slice(0, TOOLS_SHOWN);
  return (
    <DetailSection id="tools" title="Tools">
      <RecordList
        data-skill-tools=""
        footer={tools.length > TOOLS_SHOWN && <ShowAll open={showAll} total={tools.length} onToggle={() => setShowAll((value) => !value)} />}
      >
        {shown.map((tool) => (
          <RecordRow key={tool.id} to={toolPath(tool)} title={tool.name} subtitle={toolMaker(tool)} data-tool={tool.id} />
        ))}
      </RecordList>
    </DetailSection>
  );
}
