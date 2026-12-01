// Sample versions of careers for the local seed (server/scripts/seed-versions.ts).
//
// LOCAL ONLY, and only for the sample's made-up companies (FICTIONAL_COMPANIES in
// companies.ts): so the screens that show a company's version of a career have
// something to show on a developer's machine. Nothing in this file is true of any
// company, and nothing like it may ever be written for a real one: what a real
// company runs is said by its own people, through the app (a unit check holds
// every name here to the made-up list).
//
// Careers, skills and tools are named as the catalogue names them (tools as data/tools/tools.json does). A name the
// database does not have is skipped and said so, since the standard paths change.

export interface SampleVersion {
  /** One of FICTIONAL_COMPANIES, by name. */
  company: string;
  /** A career's title. */
  career: string;
  /** Skills of the career's standard path that this version leaves out. */
  leavesOut: string[];
  /** Skills it adds to the path. */
  adds: string[];
  /** Skill name to the tools it runs for that skill. */
  runs: Record<string, string[]>;
}

export const SAMPLE_VERSIONS: SampleVersion[] = [
  {
    company: 'Pacific Aerospace Components',
    career: 'CNC Machinist',
    leavesOut: ['Manual Lathe Operation', 'Manual Mill Operation'],
    adds: ['Thread Measurement'],
    runs: {
      'CNC Control Operation': ['Haas CNC machines', 'Okuma machine tools', 'Heidenhain TNC control'],
      '5-Axis Machining': ['DMG Mori machine tools', 'Hermle 5-axis machining centers'],
      'CAM Programming': ['NX CAM'],
      'CMM Operation': ['PC-DMIS'],
    },
  },
  {
    company: 'Pacific Aerospace Components',
    career: 'CNC Machine Operator',
    leavesOut: ['Overhead Crane Operation'],
    adds: ['Multi-Axis Turning'],
    runs: { 'CNC Control Operation': ['Haas CNC machines', 'Okuma machine tools'], 'Multi-Axis Turning': ['Okuma machine tools'] },
  },
  {
    company: 'Apex Manufacturing Corp',
    career: 'CNC Machinist',
    leavesOut: [],
    adds: ['Deburring and Hand Finishing'],
    runs: { 'CNC Control Operation': ['Fanuc CNC', 'Mazak machine tools'], 'Multi-Axis Turning': ['Mazak machine tools'] },
  },
  {
    company: 'Apex Manufacturing Corp',
    career: 'Welder',
    leavesOut: ['Submerged Arc Welding'],
    adds: ['Robotic Arc Welding'],
    runs: { 'Robotic Arc Welding': ['Fanuc robots', 'Yaskawa Motoman'] },
  },
  // A version with no changes: it says only that the company hires for the career.
  { company: 'Summit Semiconductor', career: 'Wafer Fab Operator', leavesOut: [], adds: [], runs: {} },
];
