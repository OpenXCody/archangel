import type { ToolKind, ToolRow } from './api';

/**
 * Tools: the product lines a skill is run on, a name a person would put on a
 * résumé ("Fanuc CNC", "Studio 5000", "J-STD-001"). One record each, with its
 * kind, its company or its maker's name, and its skills (data/tools/tools.json).
 */

/** A tool's kind in words, as it stands above its name ("Tool · Software"). */
export const TOOL_KIND_WORD: Record<ToolKind, string> = {
  machine: 'Machine',
  control: 'Control',
  robot: 'Robot',
  instrument: 'Instrument',
  software: 'Software',
  standard: 'Standard',
};

/** Who makes a tool, in words: the company we list, else its maker's name; null where nobody does. */
export const toolMaker = (tool: Pick<ToolRow, 'company' | 'companyAs'>): string | null => tool.company?.name ?? tool.companyAs ?? null;

/** A tool's page: its slug where it has one, else its id. */
export const toolPath = (tool: { id: string; slug?: string | null }): string => `/tools/${encodeURIComponent(tool.slug || tool.id)}`;
