/**
 * Industries as the app says them, on the map and on a career's page alike.
 * The data carries the 21 NAICS manufacturing subsectors by their full titles
 * ("Fabricated Metal Product Manufacturing"); in a product about
 * manufacturing the last word says nothing, and the rest reads better as
 * plain words.
 */
const SHORT: Record<string, string> = {
  'Apparel Manufacturing': 'Apparel',
  'Beverage and Tobacco Product Manufacturing': 'Beverages',
  'Chemical Manufacturing': 'Chemicals',
  'Computer and Electronic Product Manufacturing': 'Electronics',
  'Electrical Equipment, Appliance, and Component Manufacturing': 'Electrical equipment',
  'Fabricated Metal Product Manufacturing': 'Metal parts',
  'Food Manufacturing': 'Food',
  'Furniture and Related Product Manufacturing': 'Furniture',
  'Leather and Allied Product Manufacturing': 'Leather products',
  'Machinery Manufacturing': 'Machinery',
  'Miscellaneous Manufacturing': 'Medical and other',
  'Nonmetallic Mineral Product Manufacturing': 'Glass and cement',
  'Paper Manufacturing': 'Paper',
  'Petroleum and Coal Products Manufacturing': 'Refining',
  'Plastics and Rubber Products Manufacturing': 'Plastics and rubber',
  'Primary Metal Manufacturing': 'Steel and metals',
  'Printing and Related Support Activities': 'Printing',
  'Textile Mills': 'Textile mills',
  'Textile Product Mills': 'Textile products',
  'Transportation Equipment Manufacturing': 'Vehicles and aerospace',
  'Wood Product Manufacturing': 'Wood products',
};

/** "Fabricated Metal Product Manufacturing" as "Metal parts". */
export function industryLabel(name: string): string {
  return SHORT[name] ?? name.replace(/\s+Manufacturing$/i, '');
}

/*
 * What a factory makes, in the words people use for it: Automotive, Aerospace, Semiconductors. Read from its own
 * NAICS code (the longest prefix the table knows); without one, the short name of its subsector. The 21 subsectors
 * stay the industries the official statistics are kept by (an industry's page, Explore's Industries).
 */
const EVERYDAY: [string, string][] = [
  ['332992', 'Defense'], ['332993', 'Defense'], ['332994', 'Defense'], ['336992', 'Defense'],
  ['33591', 'Batteries'],
  ['3361', 'Automotive'], ['3362', 'Automotive'], ['3363', 'Automotive'],
  ['3364', 'Aerospace'], ['3365', 'Rail'], ['3366', 'Shipbuilding'],
  ['3341', 'Computers'], ['3342', 'Communications equipment'], ['3344', 'Semiconductors'], ['3345', 'Instruments'],
  ['3254', 'Pharmaceuticals'], ['3391', 'Medical devices'], ['3241', 'Refining'],
  ['311', 'Food'], ['312', 'Beverages'],
];

export function everydayIndustry(naics: string | null | undefined, subsector: string | null | undefined): string | null {
  const code = (naics ?? '').trim();
  if (code) {
    for (const [prefix, word] of EVERYDAY) if (code.startsWith(prefix)) return word;
  }
  const industry = industryByName(subsector);
  return industry ? industryLabel(industry.name) : null;
}

/**
 * The 21 manufacturing subsectors, in NAICS order. `name` is the title a
 * plant carries (factories.primary_naics_description); `slug` is the
 * industry's page (/industries/chemicals); `code` is the NAICS subsector the
 * official statistics are published under.
 */
export const INDUSTRIES = [
  { code: '311', slug: 'food', name: 'Food Manufacturing' },
  { code: '312', slug: 'beverages-tobacco', name: 'Beverage and Tobacco Product Manufacturing' },
  { code: '313', slug: 'textile-mills', name: 'Textile Mills' },
  { code: '314', slug: 'textile-products', name: 'Textile Product Mills' },
  { code: '315', slug: 'apparel', name: 'Apparel Manufacturing' },
  { code: '316', slug: 'leather', name: 'Leather and Allied Product Manufacturing' },
  { code: '321', slug: 'wood', name: 'Wood Product Manufacturing' },
  { code: '322', slug: 'paper', name: 'Paper Manufacturing' },
  { code: '323', slug: 'printing', name: 'Printing and Related Support Activities' },
  { code: '324', slug: 'petroleum-coal', name: 'Petroleum and Coal Products Manufacturing' },
  { code: '325', slug: 'chemicals', name: 'Chemical Manufacturing' },
  { code: '326', slug: 'plastics-rubber', name: 'Plastics and Rubber Products Manufacturing' },
  { code: '327', slug: 'glass-cement', name: 'Nonmetallic Mineral Product Manufacturing' },
  { code: '331', slug: 'primary-metals', name: 'Primary Metal Manufacturing' },
  { code: '332', slug: 'fabricated-metals', name: 'Fabricated Metal Product Manufacturing' },
  { code: '333', slug: 'machinery', name: 'Machinery Manufacturing' },
  { code: '334', slug: 'electronics', name: 'Computer and Electronic Product Manufacturing' },
  { code: '335', slug: 'electrical-equipment', name: 'Electrical Equipment, Appliance, and Component Manufacturing' },
  { code: '336', slug: 'transportation-equipment', name: 'Transportation Equipment Manufacturing' },
  { code: '337', slug: 'furniture', name: 'Furniture and Related Product Manufacturing' },
  { code: '339', slug: 'miscellaneous', name: 'Miscellaneous Manufacturing' },
] as const;

export type Industry = (typeof INDUSTRIES)[number];

/** Manufacturing as a whole, as the official statistics code it. */
export const MANUFACTURING_CODE = '31-33';

const BY_SLUG: Record<string, Industry> = Object.fromEntries(INDUSTRIES.map((industry) => [industry.slug, industry]));
const BY_NAME: Record<string, Industry> = Object.fromEntries(INDUSTRIES.map((industry) => [industry.name.toLowerCase(), industry]));

/** The industry a page address names, or undefined. */
export function industryBySlug(slug: string | null | undefined): Industry | undefined {
  return slug ? BY_SLUG[slug.toLowerCase()] : undefined;
}

/** The industry a plant's classification names ("Chemical Manufacturing"), or undefined. */
export function industryByName(name: string | null | undefined): Industry | undefined {
  return name ? BY_NAME[name.trim().toLowerCase()] : undefined;
}

/**
 * The address of an industry's page, by the name a plant carries, narrowed to
 * a place when one is given: a state code, or a focus area's id. Null when
 * the name is not one of the 21, so a caller leaves the text unlinked.
 */
export function industryPath(name: string | null | undefined, place?: { state?: string | null; area?: string | null }): string | null {
  const industry = industryByName(name);
  if (!industry) return null;
  const query = place?.area ? `?area=${encodeURIComponent(place.area)}` : place?.state ? `?state=${encodeURIComponent(place.state)}` : '';
  return `/industries/${industry.slug}${query}`;
}

/**
 * An industry as it is printed, or null when the value is not one: the short
 * name of one of the 21, and nothing for a blank, for "Manufacturing" (every
 * plant here is that) or for any other free text. The one test of whether a
 * value is an industry worth a line; nothing on screen compares the text itself.
 */
export function shownIndustry(name: string | null | undefined): string | null {
  const industry = industryByName(name);
  return industry ? industryLabel(industry.name) : null;
}

/**
 * A company's industry: the one most of its plants are in. Give it each
 * plant's own industry; a plant with none, or with one that is not of the 21,
 * does not count, and a tie goes to the name that sorts first (the server
 * breaks it the same way: `companyIndustry` in server/lib/industries.ts).
 * Null when no plant carries an industry.
 */
export function leadingIndustry(names: Iterable<string | null | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const raw of names) {
    const name = industryByName(raw)?.name;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  let lead: string | null = null;
  for (const [name, count] of counts) {
    const best = lead === null ? 0 : (counts.get(lead) ?? 0);
    if (count > best || (count === best && lead !== null && name < lead)) lead = name;
  }
  return lead;
}
