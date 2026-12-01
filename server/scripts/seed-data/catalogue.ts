// The skills, careers and paths of the local sample, read from the curated files
// the migrations are generated from, so the sample is today's catalogue and no
// copy of it is kept here:
//
//   data/skills/catalogue.json   every skill: name, what it is, how it is learned, its tools line, other names
//   data/skills/taxonomy.json    every skill's group (which fixes its domain) and level, in the file's order
//   data/careers/catalogue.json  the civilian careers: title, home, what, ladder, earlier titles
//   data/careers/paths.json      each career's skills
//   data/tools/tools.json        the tools of the skills
//
// The military careers and the four services are not here: they come in through
// their own migrations (0062 onward), as everything else the curated lists say
// does (industries, everyday names, company profiles).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DATA = fileURLToPath(new URL('../../../data/', import.meta.url));

function readData<T>(file: string): T {
  return JSON.parse(readFileSync(`${DATA}${file}`, 'utf8')) as T;
}

interface CatalogueSkill {
  name: string;
  aliases?: string[];
  what: string;
  learned?: string;
  tools?: string[];
}
interface TaxonomyFile {
  domains: Array<{
    slug: string;
    name: string;
    groups: Array<{ slug: string; skills: Array<{ name: string; level: number }> }>;
  }>;
}
interface CatalogueCareer {
  title: string;
  home?: string | null;
  what: string;
  leadsTo?: string[];
  was?: string[];
}
interface PathsFile {
  careers: Array<{ title: string; skills: Array<string | { skill: string }> }>;
}
interface ToolsFile {
  tools: Array<{ name: string; skills: string[] }>;
}

export interface SampleSkill {
  name: string;
  /** The domain's name: `skills.category` holds it (see the taxonomy migrations). */
  category: string | null;
  description: string;
  howLearned: string | null;
  tools: string[] | null;
  groupSlug: string | null;
  level: number | null;
  groupPosition: number | null;
  aliases: string[];
}

export interface SampleCareer {
  title: string;
  description: string;
  home: string | null;
  leadsTo: string[];
  was: string[];
}

export interface SampleCatalogue {
  skills: SampleSkill[];
  careers: SampleCareer[];
  /** A career's title to its skills' names, in the file's order. */
  paths: Map<string, string[]>;
  /** A tool's name to its skills' names, in the file's order. */
  toolSkills: Array<{ tool: string; skills: string[] }>;
}

export function readCatalogue(): SampleCatalogue {
  const catalogue = readData<{ skills: CatalogueSkill[] }>('skills/catalogue.json');
  const taxonomy = readData<TaxonomyFile>('skills/taxonomy.json');
  const careers = readData<{ careers: CatalogueCareer[] }>('careers/catalogue.json');
  const paths = readData<PathsFile>('careers/paths.json');
  const tools = readData<ToolsFile>('tools/tools.json');

  // Where each skill stands: its group, level, place in the group, and its domain's name.
  const placed = new Map<string, { groupSlug: string; level: number; groupPosition: number; domain: string }>();
  for (const domain of taxonomy.domains) {
    for (const group of domain.groups) {
      group.skills.forEach((skill, index) => {
        placed.set(skill.name, { groupSlug: group.slug, level: skill.level, groupPosition: index + 1, domain: domain.name });
      });
    }
  }

  const skills: SampleSkill[] = catalogue.skills.map((skill) => {
    const place = placed.get(skill.name);
    return {
      name: skill.name,
      category: place?.domain ?? null,
      description: skill.what,
      howLearned: skill.learned ?? null,
      tools: skill.tools && skill.tools.length > 0 ? skill.tools : null,
      groupSlug: place?.groupSlug ?? null,
      level: place?.level ?? null,
      groupPosition: place?.groupPosition ?? null,
      aliases: skill.aliases ?? [],
    };
  });

  return {
    skills,
    careers: careers.careers.map((career) => ({
      title: career.title,
      description: career.what,
      home: career.home ?? null,
      leadsTo: career.leadsTo ?? [],
      was: career.was ?? [],
    })),
    paths: new Map(paths.careers.map((career) => [career.title, career.skills.map((line) => (typeof line === 'string' ? line : line.skill))])),
    toolSkills: tools.tools.map((tool) => ({ tool: tool.name, skills: tool.skills })),
  };
}
