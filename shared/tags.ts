/**
 * What a factory makes, as people say it: one of fifteen tags, some with sub-tags. A factory or a company can carry
 * several (Boeing: Aircraft, Space, Military). The 21 NAICS subsectors stay the industries the official statistics
 * are kept by; tags are how the product sorts and filters what it lists.
 *
 * Where a tag comes from, first that applies:
 *   1. the factory's own six-digit NAICS code (`TAG_BY_CODE`, the longest prefix that matches);
 *   2. its company's tags, checked by hand (`data/tags/companies.json`);
 *   3. its subsector (`TAG_BY_SUBSECTOR`).
 * Extra tags are added by an admin, or proposed by a bot for an admin to approve. "Other" is an admin's alone, with
 * a word of its own, and is listed for review.
 *
 * `tests/unit/tags.unit.ts` holds every subsector and every code here to a tag that exists, each definition to its
 * words, and a set of real factories to the tags they plainly have.
 */
import companyTags from '../data/tags/companies.json' with { type: 'json' };

export interface SubTag {
  slug: string;
  name: string;
  /** What puts a factory under it. */
  definition: string;
}

export interface Tag {
  slug: string;
  name: string;
  /** A factory gets it when it makes… */
  definition: string;
  subs: SubTag[];
}

export const TAGS: Tag[] = [
  { slug: 'vehicles', name: 'Vehicles', definition: 'Cars, trucks, buses, rail cars, RVs, motorcycles, trailers, or their parts.', subs: [{ slug: 'parts', name: 'Parts', definition: 'Parts and systems for vehicles: engines, seats, tires, electronics, bodies.' }] },
  { slug: 'aircraft', name: 'Aircraft', definition: 'Planes, helicopters, drones and their engines and parts, and their overhaul on the maker’s own site.', subs: [{ slug: 'engines', name: 'Engines', definition: 'Aircraft engines and their parts.' }] },
  { slug: 'space', name: 'Space', definition: 'Rockets, satellites, spacecraft and their engines and parts.', subs: [] },
  { slug: 'ships', name: 'Ships', definition: 'Ships, submarines and boats, and their parts.', subs: [] },
  { slug: 'military', name: 'Military', definition: 'Weapons, ammunition, and vehicles and systems built for the armed forces. Usually beside another tag.', subs: [] },
  { slug: 'semiconductors', name: 'Semiconductors', definition: 'Chips and wafers, and the equipment and materials made to make them.', subs: [{ slug: 'equipment', name: 'Equipment', definition: 'Machines and materials for making chips.' }] },
  { slug: 'electronics', name: 'Electronics', definition: 'Computers, circuit boards, sensors, instruments and communications equipment.', subs: [] },
  { slug: 'energy', name: 'Energy', definition: 'Batteries, solar, turbines, transformers, motors, wire and cable, and fuels and refining.', subs: [{ slug: 'batteries', name: 'Batteries', definition: 'Battery cells, modules and packs.' }, { slug: 'refining', name: 'Refining', definition: 'Petroleum refining and fuels.' }] },
  { slug: 'medical', name: 'Medical', definition: 'Medical devices, drugs and laboratory products.', subs: [{ slug: 'pharmaceuticals', name: 'Pharmaceuticals', definition: 'Drugs and the chemicals made for them.' }, { slug: 'devices', name: 'Devices', definition: 'Medical and dental instruments, implants and equipment.' }] },
  { slug: 'machinery', name: 'Machinery', definition: 'Machines, tools and robots that other factories and trades use.', subs: [] },
  { slug: 'fabrication', name: 'Fabrication', definition: 'Parts made to someone else’s design: machining, metal fabrication, forging, stamping, coating.', subs: [{ slug: 'machine-shops', name: 'Machine shops', definition: 'Parts cut to order on machine tools.' }, { slug: 'fab-shops', name: 'Fab shops', definition: 'Structural and sheet metal cut, formed and welded to order.' }] },
  { slug: 'materials', name: 'Materials', definition: 'What other makers build with: metals, plastics, textiles, glass, cement, lumber, paper and packaging.', subs: [{ slug: 'metals', name: 'Metals', definition: 'Steel, aluminum and other metals, cast, rolled or drawn.' }, { slug: 'plastics', name: 'Plastics', definition: 'Resins, film, sheet, pipe and foam.' }, { slug: 'textiles', name: 'Textiles', definition: 'Fiber, yarn and fabric.' }, { slug: 'building-materials', name: 'Building materials', definition: 'Cement, glass, brick, lumber, roofing and insulation.' }, { slug: 'packaging', name: 'Packaging', definition: 'Boxes, cans, bottles and containers.' }] },
  { slug: 'chemicals', name: 'Chemicals', definition: 'Industrial chemicals and gases, coatings, adhesives, fertilizers and cleaners.', subs: [] },
  { slug: 'consumer-goods', name: 'Consumer goods', definition: 'Products sold to the public: food and drink, furniture, apparel, appliances, household and sporting goods.', subs: [{ slug: 'food-drink', name: 'Food & Drink', definition: 'Food, beverages and tobacco.' }] },
  { slug: 'other', name: 'Other', definition: 'Set by an admin, with a word of its own, where no tag fits. Listed for review.', subs: [] },
];

export interface TagRef {
  tag: string;
  sub?: string;
}

const BY_SLUG = new Map(TAGS.map((tag) => [tag.slug, tag]));

export function tagBySlug(slug: string | null | undefined): Tag | undefined {
  return slug ? BY_SLUG.get(slug) : undefined;
}

/** "Food & Drink", or the tag's own name where there is no sub-tag. */
export function tagLabel(ref: TagRef): string {
  const tag = BY_SLUG.get(ref.tag);
  if (!tag) return ref.tag;
  return (ref.sub && tag.subs.find((sub) => sub.slug === ref.sub)?.name) || tag.name;
}

/** Six-digit NAICS (2022) prefixes, longest first where they overlap. */
export const TAG_BY_CODE: [prefix: string, ref: TagRef][] = [
  // Defense before the industries its codes sit in.
  ['332992', { tag: 'military' }], ['332993', { tag: 'military' }], ['332994', { tag: 'military' }], ['336992', { tag: 'military' }],
  // Aircraft, space, ships, vehicles.
  ['336411', { tag: 'aircraft' }], ['336412', { tag: 'aircraft', sub: 'engines' }], ['336413', { tag: 'aircraft' }],
  ['336414', { tag: 'space' }], ['336415', { tag: 'space' }], ['336419', { tag: 'space' }],
  ['3366', { tag: 'ships' }],
  ['3363', { tag: 'vehicles', sub: 'parts' }], ['326211', { tag: 'vehicles', sub: 'parts' }],
  ['3361', { tag: 'vehicles' }], ['3362', { tag: 'vehicles' }], ['3365', { tag: 'vehicles' }], ['3369', { tag: 'vehicles' }],
  // Chips, and the machines and materials for them.
  ['334413', { tag: 'semiconductors' }], ['333242', { tag: 'semiconductors', sub: 'equipment' }],
  // Energy.
  ['335910', { tag: 'energy', sub: 'batteries' }], ['335911', { tag: 'energy', sub: 'batteries' }], ['335912', { tag: 'energy', sub: 'batteries' }],
  ['3353', { tag: 'energy' }], ['33592', { tag: 'energy' }], ['333611', { tag: 'energy' }], ['333613', { tag: 'energy' }],
  ['324', { tag: 'energy', sub: 'refining' }],
  // Medical.
  ['3254', { tag: 'medical', sub: 'pharmaceuticals' }], ['3391', { tag: 'medical', sub: 'devices' }], ['334510', { tag: 'medical', sub: 'devices' }], ['334517', { tag: 'medical', sub: 'devices' }],
  // Materials that are packaging, then the rest of materials.
  ['3222', { tag: 'materials', sub: 'packaging' }], ['332431', { tag: 'materials', sub: 'packaging' }], ['327213', { tag: 'materials', sub: 'packaging' }], ['326160', { tag: 'materials', sub: 'packaging' }],
  ['3252', { tag: 'materials', sub: 'plastics' }], ['3261', { tag: 'materials', sub: 'plastics' }],
  ['331', { tag: 'materials', sub: 'metals' }], ['313', { tag: 'materials', sub: 'textiles' }], ['314', { tag: 'materials', sub: 'textiles' }],
  ['327', { tag: 'materials', sub: 'building-materials' }], ['321', { tag: 'materials', sub: 'building-materials' }], ['3221', { tag: 'materials' }],
  // Parts made to order.
  ['3327', { tag: 'fabrication', sub: 'machine-shops' }], ['3323', { tag: 'fabrication', sub: 'fab-shops' }], ['332', { tag: 'fabrication' }],
  // Electronics, machinery, chemicals, consumer goods.
  ['334', { tag: 'electronics' }], ['3359', { tag: 'electronics' }],
  ['333', { tag: 'machinery' }],
  ['325', { tag: 'chemicals' }], ['3262', { tag: 'materials', sub: 'plastics' }],
  ['311', { tag: 'consumer-goods', sub: 'food-drink' }], ['312', { tag: 'consumer-goods', sub: 'food-drink' }],
  ['315', { tag: 'consumer-goods' }], ['316', { tag: 'consumer-goods' }], ['337', { tag: 'consumer-goods' }], ['3352', { tag: 'consumer-goods' }], ['3351', { tag: 'consumer-goods' }],
  ['323', { tag: 'consumer-goods' }], ['339', { tag: 'consumer-goods' }],
];

/** Where only the subsector is known: its usual tag. */
export const TAG_BY_SUBSECTOR: Record<string, TagRef> = {
  'Food Manufacturing': { tag: 'consumer-goods', sub: 'food-drink' },
  'Beverage and Tobacco Product Manufacturing': { tag: 'consumer-goods', sub: 'food-drink' },
  'Textile Mills': { tag: 'materials', sub: 'textiles' },
  'Textile Product Mills': { tag: 'materials', sub: 'textiles' },
  'Apparel Manufacturing': { tag: 'consumer-goods' },
  'Leather and Allied Product Manufacturing': { tag: 'consumer-goods' },
  'Wood Product Manufacturing': { tag: 'materials', sub: 'building-materials' },
  'Paper Manufacturing': { tag: 'materials', sub: 'packaging' },
  'Printing and Related Support Activities': { tag: 'consumer-goods' },
  'Petroleum and Coal Products Manufacturing': { tag: 'energy', sub: 'refining' },
  'Chemical Manufacturing': { tag: 'chemicals' },
  'Plastics and Rubber Products Manufacturing': { tag: 'materials', sub: 'plastics' },
  'Nonmetallic Mineral Product Manufacturing': { tag: 'materials', sub: 'building-materials' },
  'Primary Metal Manufacturing': { tag: 'materials', sub: 'metals' },
  'Fabricated Metal Product Manufacturing': { tag: 'fabrication' },
  'Machinery Manufacturing': { tag: 'machinery' },
  'Computer and Electronic Product Manufacturing': { tag: 'electronics' },
  'Electrical Equipment, Appliance, and Component Manufacturing': { tag: 'energy' },
  'Transportation Equipment Manufacturing': { tag: 'vehicles' },
  'Furniture and Related Product Manufacturing': { tag: 'consumer-goods' },
  'Miscellaneous Manufacturing': { tag: 'consumer-goods' },
};

/** Tags checked by hand for a company, by its name as our data writes it. */
export const COMPANY_TAGS: Record<string, TagRef[]> = Object.fromEntries(
  Object.entries((companyTags as { companies: Record<string, string[]> }).companies).map(([name, refs]) => [
    name.toLowerCase(),
    refs.map((ref) => {
      const [tag, sub] = ref.split('/');
      return sub ? { tag, sub } : { tag };
    }),
  ])
);

export function tagForCode(naics: string | null | undefined): TagRef | null {
  const code = (naics ?? '').trim();
  if (!code) return null;
  let best: [string, TagRef] | null = null;
  for (const entry of TAG_BY_CODE) if (code.startsWith(entry[0]) && (!best || entry[0].length > best[0].length)) best = entry;
  return best ? best[1] : null;
}

/** A factory's tags: its own code's, else its company's checked by hand, else its subsector's. Never empty where any is known. */
export function factoryTags(factory: { naics?: string | null; subsector?: string | null; companyName?: string | null }): TagRef[] {
  const own = tagForCode(factory.naics);
  if (own) return [own];
  const company = factory.companyName ? COMPANY_TAGS[factory.companyName.trim().toLowerCase()] : undefined;
  if (company && company.length > 0) return company;
  const bySubsector = factory.subsector ? TAG_BY_SUBSECTOR[factory.subsector] : undefined;
  return bySubsector ? [bySubsector] : [];
}

/**
 * A company's tags from its factories' codes as a list carries them (`codes`: each six-digit code with how many of
 * its factories carry it; `uncoded`: how many carry none, which take its hand tags, else its leading industry's):
 * the same pool `companyTagPool` makes from the factories themselves. With no codes given, its hand tags, else its
 * leading industry's.
 */
export function companyTagsFrom(company: { name: string; industry?: string | null; codes?: readonly { naics: string; n: number }[] | null; uncoded?: number | null }): TagRef[] {
  const codes = company.codes ?? [];
  const factories: { naics?: string | null; subsector?: string | null; companyName?: string | null }[] = [];
  for (const code of codes) for (let i = 0; i < Math.min(code.n, 500); i++) factories.push({ naics: code.naics, subsector: company.industry, companyName: company.name });
  const rest = codes.length === 0 ? 1 : Math.min(company.uncoded ?? 0, 500);
  for (let i = 0; i < rest; i++) factories.push({ subsector: company.industry, companyName: company.name });
  return companyTagPool(factories);
}

/** A company's tags: every tag its factories have, the most common first, ties by the tags' own order. */
export function companyTagPool(factories: { naics?: string | null; subsector?: string | null; companyName?: string | null }[]): TagRef[] {
  const counts = new Map<string, { ref: TagRef; count: number }>();
  for (const factory of factories) {
    for (const ref of factoryTags(factory)) {
      const key = `${ref.tag}/${ref.sub ?? ''}`;
      const entry = counts.get(key) ?? { ref, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  const order = (ref: TagRef) => TAGS.findIndex((tag) => tag.slug === ref.tag);
  return [...counts.values()].sort((a, b) => b.count - a.count || order(a.ref) - order(b.ref)).map((entry) => entry.ref);
}
