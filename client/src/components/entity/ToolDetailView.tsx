import { useState } from 'react';
import { formatCompanyName } from '@shared/displayName';
import type { ToolDetail } from '../../lib/api';
import { levelName } from '../../lib/stages';
import { TOOL_KIND_WORD } from '../../lib/tools';
import CompanyLogo from '../CompanyLogo';
import { DetailFacts, DetailHeader, DetailSection, RecordList, RecordRow, ShowAll } from '../layout/Page';
import { CompanyTag, RecordTags } from '../layout/RecordTag';
import { type Head, OpenJobsSection } from './parts';

/** How many rows a list on a tool's page shows before "Show all", and how many open jobs before the link to all. */
const SHOWN = 5;

const jobsWord = (n: number) => `${n.toLocaleString('en-US')} open ${n === 1 ? 'job' : 'jobs'}`;

/** A list that shows its first five and the rest on request. */
function FirstFive<T>({ rows, children, ...rest }: { rows: T[]; children: (row: T) => React.ReactNode } & Record<`data-${string}`, string | undefined>) {
  const [open, setOpen] = useState(false);
  return (
    <RecordList {...rest} footer={rows.length > SHOWN && <ShowAll open={open} total={rows.length} onToggle={() => setOpen((value) => !value)} />}>
      {(open ? rows : rows.slice(0, SHOWN)).map(children)}
    </RecordList>
  );
}

/**
 * A tool's page: a product line a skill is run on ("Fanuc CNC", "Studio
 * 5000"). The kind above the name, the company as a tag where we list it, one
 * line of facts (who makes it, how many open jobs name it); then the open jobs
 * that name it, the companies and the careers whose open jobs do, each with
 * how many, and the skills it serves. It has no paragraph and no map. A part
 * with nothing in it is not drawn.
 */
export default function ToolDetailView({ data, head }: { data: ToolDetail; head: Head }) {
  const maker = data.company ? formatCompanyName(data.company.name) : data.companyAs;
  const facts = [maker ? `Made by ${maker}` : null, data.openJobCount > 0 ? `${jobsWord(data.openJobCount)} name it` : null].filter(Boolean);
  return (
    <>
      <DetailHeader {...head} kind={`Tool · ${TOOL_KIND_WORD[data.kind] ?? 'Tool'}`} title={data.name}>
        {data.company && (
          <RecordTags>
            <CompanyTag company={data.company} data-tool-company="" />
          </RecordTags>
        )}
        {facts.length > 0 && <DetailFacts>{facts.join(' · ')}</DetailFacts>}
      </DetailHeader>

      {data.jobs.length > 0 && <OpenJobsSection jobs={data.jobs.slice(0, SHOWN)} total={data.openJobCount} all={`/jobs?tool=${data.id}`} />}

      {data.companies.length > 0 && (
        <DetailSection id="companies" title="Companies">
          <FirstFive rows={data.companies} data-tool-companies="">
            {(company) => (
              <RecordRow
                key={company.id}
                to={`/companies/${company.slug ?? company.id}`}
                lead={<CompanyLogo name={formatCompanyName(company.name)} domain={company.domain} size={32} />}
                title={formatCompanyName(company.name)}
                subtitle={jobsWord(company.openJobs)}
              />
            )}
          </FirstFive>
        </DetailSection>
      )}

      {data.careers.length > 0 && (
        <DetailSection id="occupations" title="Careers">
          <FirstFive rows={data.careers} data-tool-careers="">
            {(career) => <RecordRow key={career.id} to={`/occupations/${career.id}`} title={career.title} subtitle={jobsWord(career.openJobs)} />}
          </FirstFive>
        </DetailSection>
      )}

      {data.skills.length > 0 && (
        <DetailSection id="skills" title="Skills">
          <RecordList data-tool-skills="">
            {data.skills.map((skill) => (
              <RecordRow key={skill.id} to={`/skills/${skill.id}`} title={skill.name} subtitle={[skill.group?.name, levelName(skill.level)].filter(Boolean).join(' · ') || null} />
            ))}
          </RecordList>
        </DetailSection>
      )}
    </>
  );
}
