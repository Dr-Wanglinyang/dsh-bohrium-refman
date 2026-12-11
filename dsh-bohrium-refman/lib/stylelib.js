/**
 * The citation-style library: every style this build can render, and the
 * matching that lets a local EndNote style reach one.
 *
 * Three sources are merged behind one searchable catalog:
 *
 * 1. **builtin** — the eight hand-written formatters in `lib/styles.js`, which
 *    need no network and no engine;
 * 2. **local** — every `.csl` on this machine (Zotero's own style directory),
 *    rendered exactly by the vendored citeproc engine;
 * 3. **ens** — every EndNote `.ens` on this machine. Their metadata is read
 *    (`lib/ens.js`); their private template language is not reproduced, so each
 *    one is matched to the closest CSL style by name and rendered with that.
 *    The catalog reports the match and its score, so a weak match is visible
 *    rather than silently pretending to be the journal's own format.
 *
 * The official CSL repository (10,869 styles) is available on demand: the index
 * is downloaded once and cached, a chosen style's XML is fetched and cached
 * when it is first used.
 *
 * @module dsh-bohrium-refman/lib/stylelib
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { discoverEnsStyles } from './ens.js';
import { listStyles as listBuiltinStyles } from './styles.js';
import { dataDir } from './store.js';

/** The official CSL index, one entry per style. */
export const CSL_INDEX_URL = 'https://www.zotero.org/styles-files/styles.json';

/** A style's XML, by slug. */
export const CSL_STYLE_URL = 'https://www.zotero.org/styles';

/** How long a downloaded index stays fresh. */
const INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Largest index download accepted, so a wrong URL cannot fill the disk. */
const INDEX_MAX_BYTES = 12 * 1024 * 1024;

/**
 * Where downloaded CSL styles live.
 * @returns {string}
 */
export function stylesDir() {
  return path.join(dataDir(), 'styles');
}

/** Path of the cached CSL index. */
function indexPath() {
  return path.join(dataDir(), 'style-index.json');
}

/**
 * Journal-title abbreviations EndNote style names lean on, expanded before
 * comparison so `Amer J Psychiatry` can reach `American Journal of Psychiatry`.
 * Longest keys first at replacement time, so `J` does not eat `Jpn`.
 */
const ABBREVIATIONS = new Map(Object.entries({
  amer: 'american', j: 'journal', jnl: 'journal', intl: 'international', sci: 'science',
  rev: 'review', revs: 'reviews', res: 'research', med: 'medicine', assoc: 'association',
  assn: 'association', bull: 'bulletin', proc: 'proceedings', biol: 'biology',
  phys: 'physics', chem: 'chemistry', eng: 'engineering', trans: 'transactions',
  comp: 'comparative', comput: 'computer', environ: 'environmental', occup: 'occupational',
  psych: 'psychiatry', psychol: 'psychology', vet: 'veterinary', ann: 'annals',
  annu: 'annual', soc: 'society', dev: 'development', mol: 'molecular', immunol: 'immunology',
  immun: 'immunology', biochem: 'biochemistry', biophys: 'biophysics', neuro: 'neurology',
  clin: 'clinical', nutr: 'nutrition', agri: 'agriculture', ecosys: 'ecosystem',
  enviro: 'environment', geol: 'geology', geophys: 'geophysics', math: 'mathematics',
  stat: 'statistics', econ: 'economics', econo: 'economics', educ: 'education',
  pediatr: 'pediatrics', obstet: 'obstetrics', gynecol: 'gynecology', surg: 'surgery',
  dent: 'dentistry', dental: 'dentistry', nurs: 'nursing', pharm: 'pharmacy',
  pharmacol: 'pharmacology', toxicol: 'toxicology', microbiol: 'microbiology',
  pathol: 'pathology', radiol: 'radiology', oncol: 'oncology', hematol: 'hematology',
  cardiol: 'cardiology', gastroenterol: 'gastroenterology', neurol: 'neurology',
  geriatr: 'geriatrics', gerontol: 'gerontology', public: 'public', health: 'health',
  behav: 'behavior', ethnol: 'ethnology', anthropol: 'anthropology', sociol: 'sociology',
  polit: 'political', econom: 'economy', finance: 'finance', account: 'accounting',
  manage: 'management', market: 'marketing', bus: 'business', geog: 'geography',
  meteorol: 'meteorology', oceanogr: 'oceanography', biotechnol: 'biotechnology',
  genet: 'genetics', cell: 'cellular', biochemi: 'biochemistry', mater: 'materials',
  metall: 'metallurgy', mech: 'mechanical', electr: 'electrical', commun: 'communication',
  jpn: 'japanese', chin: 'chinese', ger: 'german', fr: 'french', it: 'italian',
  adv: 'advances', astron: 'astronomy', astrophys: 'astrophysics', app: 'applied',
  letters: 'letters', softw: 'software', exper: 'experimental', bioinf: 'bioinformatics',
  otolaryng: 'otolaryngology', otolaryn: 'otolaryngology', laryng: 'laryngology',
  pharma: 'pharmacy', cosmo: 'cosmochimica', geochimica: 'geochimica',
  planetary: 'planetary', plast: 'plasticity', plasticity: 'plasticity',
  endodont: 'endodontic', periodont: 'periodontal', perodont: 'periodontal',
  maxillofac: 'maxillofacial', maxillofacial: 'maxillofacial', imp: 'implant',
  rts: 'rights', hum: 'human', milbank: 'milbank', quatern: 'quaternary',
  arch: 'archives', occupa: 'occupational', hygiene: 'hygiene', equity: 'equity',
  healthqual: 'health', lifeout: 'life', out: 'outcomes', nurs: 'nursing',
  opin: 'opinion', lipid: 'lipid', curr: 'current', currn: 'current',
  theor: 'theoretical', theology: 'theology', dairy: 'dairy', wildl: 'wildlife',
  conserv: 'conservation', behavr: 'behavior', cogn: 'cognitive', cogni: 'cognitive',
}));

/**
 * Abbreviations that stand for more than one word.
 *
 * `Ann Rev Immunology` is `Annual Review of Immunology`, but `Ann` usually means
 * `Annals`; `Phys` is as often `Physical` as `Physics`. Expanding each
 * abbreviation to every spelling it can stand for lets the word comparison find
 * the right journal instead of committing to the wrong expansion.
 */
const ABBREVIATION_CHOICES = new Map(Object.entries({
  ann: ['annal', 'annual'], biol: ['biology', 'biological'],
  biochem: ['biochemistry', 'biochemical'], biophys: ['biophysics', 'biophysical'],
  chem: ['chemistry', 'chemical'], comp: ['comparative', 'computational', 'computer'],
  curr: ['current'], dev: ['development', 'developmental'],
  econ: ['economics', 'economic'], educ: ['education', 'educational'],
  elect: ['electrical', 'electronic'], environ: ['environment', 'environmental'],
  enviro: ['environment', 'environmental'], exper: ['experimental'],
  genet: ['genetics', 'genetic'], geog: ['geography', 'geographic'],
  geol: ['geology', 'geological'], geophys: ['geophysics', 'geophysical'],
  hist: ['history', 'historical'], immun: ['immunology', 'immunological'],
  immunol: ['immunology', 'immunological'], math: ['mathematics', 'mathematical'],
  mater: ['materials', 'material'], mech: ['mechanical', 'mechanics'],
  med: ['medicine', 'medical'], meteorol: ['meteorology', 'meteorological'],
  microbiol: ['microbiology', 'microbiological'], neuro: ['neurology', 'neuroscience'],
  neurol: ['neurology', 'neurological'], nutr: ['nutrition', 'nutritional'],
  oceanogr: ['oceanography', 'oceanographic'], oncol: ['oncology', 'oncological'],
  pathol: ['pathology', 'pathological'], pediatr: ['pediatrics', 'pediatric'],
  pharmacol: ['pharmacology', 'pharmacological'], phys: ['physics', 'physical'],
  physiol: ['physiology', 'physiological'], polit: ['political', 'politics'],
  psych: ['psychiatry', 'psychology', 'psychosomatic'],
  psychol: ['psychology', 'psychological'], radiol: ['radiology', 'radiological'],
  res: ['research'], rev: ['review', 'reviews'], sci: ['science', 'sciences'],
  sociol: ['sociology', 'sociological'], stat: ['statistics', 'statistical'],
  surg: ['surgery', 'surgical'], toxicol: ['toxicology', 'toxicological'],
  trans: ['transactions', 'translation'], vet: ['veterinary'],
}));

/** Every spelling each abbreviation can stand for, indexed by the abbreviation. */
const ABBREVIATION_VARIANTS = new Map();
for (const [key, value] of ABBREVIATIONS) {
  ABBREVIATION_VARIANTS.set(key, ABBREVIATION_CHOICES.get(key) ?? [value]);
}

/**
 * Normalise a style name into space-separated lowercase words: punctuation
 * removed, EndNote's batch/revision noise stripped, filler words dropped.
 * @param {string} value
 * @returns {string}
 */
export function normalizeStyleName(value) {
  const key = typeof value === 'string' ? value : String(value ?? '');
  const cached = normalizeCache.get(key);
  if (cached !== undefined) return cached;
  const normalized = String(key)
    .toLowerCase()
    // EndNote tags some shipped styles with a batch marker: `[X5] SIAM`.
    .replace(/\[[a-z0-9]{1,3}\]/g, ' ')
    // EndNote stamps a revision date onto many names: `Nature-20230801`.
    .replace(/[-_ ]?(?:19|20)\d{6}\b/g, ' ')
    .replace(/[-_]?\d{5,}\b/g, ' ')
    .replace(/\b(copy|revised|updated|test)\b/g, ' ')
    // `\b` does not apply to CJK, so those words are removed bare.
    .replace(/复制|副本/g, ' ')
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, ' ')
    .split(/\s+/)
    // Filler words carry no identifying weight and both sides write them
    // inconsistently (`J Finance` vs `Journal of Finance`).
    .filter((word) => word !== '' && !FILLER_WORDS.has(word))
    .join(' ')
    .trim();
  if (normalizeCache.size < 500_000) normalizeCache.set(key, normalized);
  return normalized;
}

/** Words that never distinguish two style names. */
const FILLER_WORDS = new Set(['of', 'and', 'the', 'for', 'in', 'on', 'at', 'to', 'a', 'an', 'de', 'und', 'der', 'die', 'das', 'et']);

/**
 * Expand journal-title abbreviations word by word.
 * @param {string} value space-separated normalised name.
 * @returns {string} space-separated name with abbreviations expanded.
 */
function expandAbbreviations(value) {
  return String(value ?? '')
    .split(' ')
    .map((word) => ABBREVIATIONS.get(word) ?? word)
    .join(' ');
}

/** @type {Map<string, string[]>} */
const variantCache = new Map();

/**
 * The word list a name is compared through, memoised for the same reason
 * `canonicalStyleName` is: one matcher pass expands each index row and each
 * query name thousands of times.
 * @param {string} value
 * @returns {string[]}
 */
function variantsOf(value) {
  const key = typeof value === 'string' ? value : String(value ?? '');
  const cached = variantCache.get(key);
  if (cached !== undefined) return cached;
  const variants = variantsOfUncached(key);
  if (variantCache.size < 500_000) variantCache.set(key, variants);
  return variants;
}

/**
 * The comparable form of a name: normalised, expanded, spaces removed.
 * @param {string} value
 * @returns {string}
 */
export function canonicalStyleName(value) {
  const key = typeof value === 'string' ? value : String(value ?? '');
  const cached = canonicalCache.get(key);
  if (cached !== undefined) return cached;
  const canonical = expandAbbreviations(normalizeStyleName(key)).split(' ').join('');
  /* Matching scores thousands of candidate pairs against the same index rows, so
     the fold is memoised; the trailing bound keeps an unusual caller from
     growing the map without end. */
  if (canonicalCache.size < 500_000) canonicalCache.set(key, canonical);
  return canonical;
}

/** @type {Map<string, string>} */
const canonicalCache = new Map();

/** @type {Map<string, string>} */
const normalizeCache = new Map();

/**
 * Word-level similarity of two style names, 0..1.
 *
 * Character scores cannot tell `Amer J Resp Crit Care Med` (correctly
 * `american-journal-of-respiratory-and-critical-care-medicine`) from the wrong
 * `the-american-journal-of-sports-medicine`, because both share the same long
 * prefix. Comparing the words themselves separates them: 6 of 7 words agree
 * against 3 of 6.
 *
 * An abbreviation expands to every spelling it can stand for, so `Ann` matches
 * both `Annals` and `Annual`. The shorter name needs two words, so a one-word
 * `AT Rev` cannot claim a full match.
 *
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function wordScore(left, right) {
  const leftWords = variantsOf(left);
  const rightWords = variantsOf(right);
  if (leftWords.length === 0 || rightWords.length === 0) return 0;
  // A journal's name is identified from its start. Without this gate
  // `Amer Economic Review` reaches `Latin American Economic Review` and
  // `J Rural Health` reaches `Australian Journal of Rural Health` on word count
  // alone, while `Amer J Psychiatry` would wrongly reach the British one.
  if (!variantsAlign(leftWords[0], rightWords[0])) return 0;
  const shorter = leftWords.length <= rightWords.length ? leftWords : rightWords;
  const longer = leftWords.length <= rightWords.length ? rightWords : leftWords;
  if (shorter.length < 2 || longer.length === 0) return 0;
  const taken = new Set();
  let matched = 0;
  for (const variants of shorter) {
    const hit = longer.findIndex((candidate, index) => !taken.has(index) && variantsAlign(variants, candidate));
    if (hit !== -1) {
      taken.add(hit);
      matched += 1;
    }
  }
  return matched / longer.length;
}

function variantsOfUncached(value) {
  return String(value ?? '')
    .split(' ')
    .filter(Boolean)
    .map((word) => ABBREVIATION_VARIANTS.get(word) ?? [word]);
}

/** Whether any spelling of one word denotes any spelling of the other. */
function variantsAlign(left, right) {
  for (const a of left) for (const b of right) if (wordsAlign(a, b)) return true;
  return false;
}

/** Whether two words denote the same thing for matching purposes. */
function wordsAlign(word, candidate) {
  if (word === candidate) return true;
  const shorter = word.length <= candidate.length ? word : candidate;
  const longer = word.length <= candidate.length ? candidate : word;
  // `resp` is a prefix of `respiratory`; `endocrine` is not a prefix of
  // `endodontic` despite sharing `endo`, so a bare shared prefix is not enough.
  if (shorter.length >= 4 && longer.startsWith(shorter)) return true;
  return shorter.length >= 5 && word.slice(0, 5) === candidate.slice(0, 5);
}

/** Character 3-grams, which work for CJK as well as for long English names. */
function grams(text) {
  return gramsOf(text);
}

/** @type {Map<string, Set<string>>} */
const gramCache = new Map();

/**
 * Character 3-grams, memoised: one matcher pass asks for the grams of the same
 * query name once per candidate, and of the same index name once per query.
 * @param {string} text
 * @returns {Set<string>}
 */
function gramsOf(text) {
  const key = typeof text === 'string' ? text : String(text ?? '');
  const cached = gramCache.get(key);
  if (cached !== undefined) return cached;
  const set = new Set();
  for (let i = 0; i + 3 <= key.length; i += 1) set.add(key.slice(i, i + 3));
  if (set.size === 0) set.add(key);
  if (gramCache.size < 500_000) gramCache.set(key, set);
  return set;
}

/**
 * Character 12-grams, used to detect one long run shared by two names.
 *
 * A run that long is a real signal even when overall similarity is low:
 * `Chinese Std GBT7714-2015 (numeric)` and
 * `china-national-standard-gb-t-7714-2015-numeric` share only
 * `gbt77142015numeric`, which no 3-gram Jaccard threshold can isolate.
 */
function runs(text) {
  const set = new Set();
  for (let i = 0; i + 12 <= text.length; i += 1) set.add(text.slice(i, i + 12));
  return set;
}

/** Share of the longer name covered by the shorter, 0..1. */
function coverage(shorter, longer) {
  return longer.length === 0 ? 0 : shorter.length / longer.length;
}

/**
 * Normalised edit similarity, 0..1.
 *
 * Abbreviated names differ from their CSL counterparts by a handful of
 * characters — `annalsreviewimmunology` vs `annualreviewimmunology` — which no
 * 3-gram count can score, but which edit distance places at 0.87. The length
 * gate keeps it from firing on `evaluationreview` vs `australiantaxreview`.
 *
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function editScore(left, right) {
  const longer = Math.max(left.length, right.length);
  if (longer === 0) return 0;
  const shorter = Math.min(left.length, right.length);
  if (shorter / longer < 0.55) return 0;
  if (shorter > 120) return 0;
  const cacheKey = `${left}\u0000${right}`;
  const cached = editCache.get(cacheKey);
  if (cached !== undefined) return cached;
  let previous = Array.from({ length: right.length + 1 }, (_unused, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let k = 1; k <= right.length; k += 1) {
      const substitution = previous[k - 1] + (left[i - 1] === right[k - 1] ? 0 : 1);
      current[k] = Math.min(previous[k] + 1, current[k - 1] + 1, substitution);
    }
    previous = current;
  }
  const score = 1 - previous[right.length] / longer;
  if (editCache.size < 200_000) editCache.set(cacheKey, score);
  return score;
}

/** @type {Map<string, number>} */
const editCache = new Map();

/**
 * Compare two style names, with abbreviations expanded and filler words dropped.
 *
 * Words are the primary evidence and characters the fallback, because the two
 * kinds of error pull in opposite directions. `Amer J Resp Crit Care Med`
 * shares a long character prefix with the wrong `the-american-journal-of-sports-
 * medicine`, yet matches the right journal word for word. Conversely
 * `ChineseStdGBT77142015numeric` shares almost no 3-grams with
 * `china-national-standard-gb-t-7714-2015-numeric` but carries the same digits.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} 0..1, where 1 is identical after normalisation.
 */
export function nameScore(a, b) {
  const left = canonicalStyleName(a);
  const right = canonicalStyleName(b);
  if (left === '' || right === '') return 0;
  if (left === right) return 1;
  const words = wordScore(normalizeStyleName(a), normalizeStyleName(b));
  const chars = charScore(left, right);
  if (words >= 0.9) return 0.85;
  if (words >= 0.75) return 0.8;
  if (words >= 0.6 && chars >= 0.5) return 0.75;
  if (words >= 0.5 && chars >= 0.55) return 0.7;
  return chars >= 0.85 ? 0.85 : 0;
}

/**
 * Character-level evidence, 0..0.86.
 * @param {string} left canonical form.
 * @param {string} right canonical form.
 * @returns {number}
 */
function charScore(left, right) {
  // A name shorter than this is a token such as `AT Rev`'s `review` or a bare
  // initial; any overlap with it is coincidental, never identifying.
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  if (shorter.length < 10) return 0;
  // A name folded into a longer one is confident only when it is most of that
  // longer name: `Amer Anthropologist` inside
  // `americananthropologicalassociation` is under half and proves nothing.
  if (longer.includes(shorter)) return coverage(shorter, longer) >= 0.4 ? 0.85 : 0.6;
  if (runIsIdentifying(sharedRunValue(left, right), shorter, longer)) return 0.86;
  const grams = gramScore(left, right);
  const edits = editScore(left, right);
  const weighted = left.slice(0, 2) === right.slice(0, 2) ? edits : edits * 0.85;
  return Math.max(grams, weighted >= 0.85 ? 0.85 : weighted >= 0.7 ? weighted * 0.9 : 0);
}

/** The longest 12-character run the two names share, or ''. */
function sharedRunValue(left, right) {
  const leftRuns = runs(left);
  if (leftRuns.size === 0) return '';
  const rightRuns = runs(right);
  let best = '';
  for (const run of leftRuns) if (rightRuns.has(run) && run.length > best.length) best = run;
  return best;
}

/**
 * Whether a shared run is identifying rather than incidental.
 *
 * Only runs carrying a digit count. `Chinese Std GBT7714-2015 (numeric)` and
 * `china-national-standard-gb-t-7714-2015-numeric` share only
 * `gbt77142015numeric`, which carries the standard number and is conclusive.
 * `Earth Sci Rev` and `Fire Science Reviews` share `sciencereviews`, which is
 * two ordinary words and proves nothing — such pairs fall through to the 3-gram
 * score and land in the approximate band instead of being called a match.
 */
function runIsIdentifying(run, shorter, longer) {
  return /\d/.test(run) && coverage(shorter, longer) >= 0.6;
}

/**
 * 3-gram Jaccard similarity, which works for CJK as well as long English names.
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function gramScore(left, right) {
  const ga = grams(left);
  const gb = grams(right);
  let shared = 0;
  for (const gram of ga) if (gb.has(gram)) shared += 1;
  const jaccard = shared / (ga.size + gb.size - shared);
  return jaccard >= 0.5 ? jaccard * 0.8 : 0;
}

/**
 * Build a matcher for one CSL index.
 *
 * Scoring every EndNote style against all 10,869 index entries would be ~11M
 * name comparisons, so the index is prepared once — normalised names, expanded
 * abbreviations, character grams and an inverted gram map — and fuzzy matching
 * only scores the entries that share a gram with the query.
 *
 * @param {Array<{ slug: string, title: string, independent: boolean }>} entries
 * @returns {{ match: (ens: object) => { entry: object, score: number, matchedBy: string } | undefined, size: number }}
 */
export function createStyleMatcher(entries) {
  const list = Array.isArray(entries) ? entries : [];
  /* The index holds both an independent style and its dependents, and Zotero
     ships many spellings of one journal name. Those rows are indistinguishable
     after normalisation, so scoring each of them repeats identical work: a
     10,869-entry index folds to roughly a third of that. The first spelling of a
     canonical name wins, which is what `byCanonical` would have resolved to
     anyway. */
  const seenCanonical = new Set();
  const unique = [];
  for (const entry of list) {
    const key = canonicalStyleName(entry?.title ?? '');
    if (key === '' || seenCanonical.has(key)) continue;
    seenCanonical.add(key);
    unique.push(entry);
  }
  // `titleShort` is the abbreviation EndNote-style names usually match, so it
  // is prepared alongside the full title and the slug.
  const prepared = unique.map((entry) => {
    // `nameScore` normalises its own inputs, so the raw spellings are kept
    // alongside the canonical ones — a canonical string has no spaces left, and
    // the word-level comparison needs them.
    const raw = [entry.title, entry.shortTitle ?? '', entry.slug].map(String).filter((value) => value.trim() !== '');
    const names = [entry.title, entry.shortTitle ?? '', entry.slug]
      .map(canonicalStyleName)
      .filter((name) => name !== '');
    return {
      entry,
      raw,
      names,
      primary: names[0] ?? '',
      grams: grams(names.join(' ')),
      runs: new Set(names.flatMap((name) => [...runs(name)])),
    };
  });

  const byCanonical = new Map();
  for (const row of prepared) {
    for (const name of row.names) if (!byCanonical.has(name)) byCanonical.set(name, row.entry);
  }

  const gramIndex = new Map();
  prepared.forEach((row, position) => {
    for (const gram of row.grams) {
      const bucket = gramIndex.get(gram);
      if (bucket === undefined) gramIndex.set(gram, [position]);
      else bucket.push(position);
    }
  });

  // Grams that many entries share carry little signal; rare ones carry a lot.
  const gramWeight = (gram) => 1 + Math.log10(prepared.length / ((gramIndex.get(gram)?.length ?? 1) + 1));

  // Long runs are indexed separately: two names can share an identifying run
  // while sharing too few 3-grams to survive a Jaccard threshold.
  const runIndex = new Map();
  prepared.forEach((row, position) => {
    for (const run of row.runs) {
      const bucket = runIndex.get(run);
      if (bucket === undefined) runIndex.set(run, [position]);
      else bucket.push(position);
    }
  });

  /**
   * Candidates sharing grams with the query, most evidence first, capped.
   *
   * Grams are weighted by rarity: `ann` sits in hundreds of names and says
   * almost nothing, while `gbt` is nearly unique. Counting shared grams equally
   * would rank the correct entry below the 400-candidate cap.
   */
  const candidatesFor = (query) => {
    const hits = new Map();
    const add = (position, weight) => hits.set(position, (hits.get(position) ?? 0) + weight);
    for (const gram of grams(query)) {
      for (const position of gramIndex.get(gram) ?? []) add(position, gramWeight(gram));
    }
    for (const run of runs(query)) {
      for (const position of runIndex.get(run) ?? []) add(position, 8);
    }
    return [...hits.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 400)
      .map(([position]) => prepared[position]);
  };

  // The raw spelling is kept here on purpose: word-level comparison needs the
  // spaces, so a canonical string must never be handed to `nameScore`.
  const scoreAgainst = (value, row) => {
    let score = 0;
    for (const raw of row.raw) score = Math.max(score, nameScore(value, raw));
    return score;
  };

  /* One EndNote library asks about ~1,350 candidate strings, but they fold to
     ~645 distinct canonical keys — the file name, style name and short title of
     one style usually normalise together, and many styles share a journal
     spelling. Resolving a key is 8–45 ms of gram scoring, so the per-key answer
     is remembered; a repeat is then free.

     Only the entry and score are cached. `matchedBy` names the candidate that
     found it, and the same key reached as a file name for one style and a style
     name for another must keep reporting its own; the caller re-attaches it. */
  const resolved = new Map();

  /** Resolve one candidate string to `{ entry, score }`, remembering the answer. */
  const resolveKey = (key, value) => {
    const remembered = resolved.get(key);
    if (remembered !== undefined) return remembered;
    const exact = byCanonical.get(key);
    let answer = exact !== undefined ? { entry: exact, score: 1, exact: true } : undefined;
    if (answer === undefined) {
      for (const row of candidatesFor(key)) {
        const score = scoreAgainst(value, row);
        if (score > 1e-6 && (answer === undefined || score > answer.score)) answer = { entry: row.entry, score, exact: false };
      }
    }
    if (answer !== undefined) resolved.set(key, answer);
    return answer;
  };

  const match = (ens) => {
    const candidates = [
      [ens?.slug, 'file name'],
      [ens?.name, 'style name'],
      [ens?.shortTitle, 'short title'],
    ];
    let best;
    for (const [value, matchedBy] of candidates) {
      if (value === undefined || value === null || String(value).trim() === '') continue;
      const key = canonicalStyleName(value);
      if (key === '') continue;
      const answer = resolveKey(key, value);
      if (answer === undefined) continue;
      // An exact name is final: the candidate order decides the reported source.
      if (answer.exact) return { entry: answer.entry, score: answer.score, matchedBy };
      if (best === undefined || answer.score > best.score) best = { entry: answer.entry, score: answer.score, matchedBy };
    }
    return best;
  };

  return { match, size: prepared.length };
}

/**
 * Parse the CSL index into a flat, comparable shape.
 * @param {string} jsonText
 * @returns {Array<{ slug: string, title: string, independent: boolean, format: string, fields: string[] }>}
 */
export function parseCslIndex(jsonText) {
  const parsed = JSON.parse(jsonText);
  const rows = Array.isArray(parsed) ? parsed : (parsed?.['default'] ?? []);
  if (!Array.isArray(rows)) throw new Error('unrecognised CSL index shape');
  return rows.map(flattenIndexRow).filter((row) => row.slug !== '');
}

/**
 * One index row in flat form, from either the repository's raw JSON or this
 * module's own cache (which stores the already-flat rows).
 *
 * Both shapes must be accepted: the cache is written flat and used to be read
 * back through the raw parser, which found no `name` on a `slug` row, dropped
 * every entry and silently refetched the whole 1.8 MB index on every call.
 *
 * @param {object} row
 * @returns {{ slug: string, title: string, shortTitle: string, independent: boolean, format: string, fields: string[] }}
 */
function flattenIndexRow(row) {
  const slug = String(row?.slug ?? row?.name ?? '');
  return {
    slug,
    title: String(row?.title ?? ''),
    shortTitle: String(row?.shortTitle ?? row?.titleShort ?? ''),
    // The repository flags dependents with a number; the flat form with a boolean.
    independent: typeof row?.independent === 'boolean'
      ? row.independent
      : row?.dependent !== true && Number(row?.dependent ?? 0) !== 1,
    format: String(row?.format ?? row?.categories?.format ?? ''),
    fields: Array.isArray(row?.fields)
      ? row.fields.map(String)
      : (Array.isArray(row?.categories?.fields) ? row.categories.fields.map(String) : []),
  };
}

/**
 * The last index array handed out, kept under the mtime it was read from.
 *
 * Array identity matters beyond allocation: the style matcher is cached per
 * index array identity, so returning a freshly parsed array on every call would
 * discard a ~2 s matcher each time and re-match all 10,869 rows. Handing back the
 * same array for the same file version keeps that cache warm.
 *
 * @type {{ mtime: number, entries: object[] } | undefined}
 */
let indexEntriesCache;

/**
 * The CSL index as it sits on disk, or `undefined` when there is no readable
 * cache. Shared by `cslIndex` and the legacy-selector resolver so both read one
 * shape and only one of them ever goes to the network.
 *
 * @returns {{ entries: object[], fetchedAt: string | null, mtime: number } | undefined}
 */
function readIndexCache() {
  try {
    const stat = statSync(indexPath());
    if (indexEntriesCache !== undefined && indexEntriesCache.mtime === stat.mtimeMs) {
      return { entries: indexEntriesCache.entries, fetchedAt: indexEntriesCache.fetchedAt, mtime: stat.mtimeMs };
    }
    const parsed = JSON.parse(readFileSync(indexPath(), 'utf8'));
    const rows = Array.isArray(parsed) ? parsed : (parsed?.entries ?? []);
    if (!Array.isArray(rows)) return undefined;
    const entries = rows.map(flattenIndexRow).filter((row) => row.slug !== '');
    const fetchedAt = parsed?.fetchedAt ?? null;
    indexEntriesCache = { mtime: stat.mtimeMs, entries, fetchedAt };
    return { entries, fetchedAt, mtime: stat.mtimeMs };
  } catch {
    return undefined;
  }
}

/**
 * The CSL index, from cache when fresh and from the network otherwise. Never
 * throws: an offline machine gets whatever is cached, or an empty list.
 *
 * @param {{ signal?: AbortSignal, refresh?: boolean, ttlMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{
 *   entries: Array<{ slug: string, title: string, independent: boolean, format: string, fields: string[] }>,
 *   source: 'cache' | 'network' | 'none',
 *   fetchedAt: string | null,
 *   error?: string,
 * }>}
 */
export async function cslIndex(options = {}) {
  const { signal, refresh = false, ttlMs = INDEX_TTL_MS, fetchImpl = fetch } = options;
  const file = indexPath();
  const cached = readIndexCache();
  const fresh = cached !== undefined && Date.now() - cached.mtime < ttlMs;
  if (!refresh && fresh && cached.entries.length > 0) {
    return { entries: cached.entries, source: 'cache', fetchedAt: cached.fetchedAt };
  }
  try {
    const response = await fetchImpl(CSL_INDEX_URL, { signal, headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > INDEX_MAX_BYTES) throw new Error('index larger than expected');
    const entries = parseCslIndex(text);
    const fetchedAt = new Date().toISOString();
    try {
      mkdirSync(dataDir(), { recursive: true });
      writeFileSync(file, JSON.stringify({ fetchedAt, entries }), 'utf8');
      // Keep the very array just written as the cached one, so a caller that
      // read it from the network and the next caller that reads it from disk
      // share an identity and therefore the prepared matcher.
      indexEntriesCache = { mtime: statSync(file).mtimeMs, entries, fetchedAt };
    } catch {
      /* a cache write failure must not lose the result */
    }
    return { entries, source: 'network', fetchedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (cached !== undefined && cached.entries.length > 0) {
      return { entries: cached.entries, source: 'cache', fetchedAt: cached.fetchedAt, error: message };
    }
    return { entries: [], source: 'none', fetchedAt: null, error: message };
  }
}

/** EndNote's online style finder. The legacy `.asp` URL redirects here. */
export const ENDNOTE_WEB_URL = 'https://endnote.com/downloads/styles/';

/** How long the parsed EndNote listing stays fresh. */
const ENDNOTE_WEB_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Largest EndNote listing accepted, so a wrong URL cannot fill the disk. */
const ENDNOTE_WEB_MAX_BYTES = 4 * 1024 * 1024;

function endnoteWebPath() {
  return path.join(dataDir(), 'endnote-web-styles.json');
}

/** @type {{ mtime: number, entries: object[], fetchedAt: string | null } | undefined} */
let endnoteWebCache;

function readEndnoteWebCache() {
  try {
    const stat = statSync(endnoteWebPath());
    if (endnoteWebCache !== undefined && endnoteWebCache.mtime === stat.mtimeMs) {
      return { entries: endnoteWebCache.entries, fetchedAt: endnoteWebCache.fetchedAt, mtime: stat.mtimeMs };
    }
    const parsed = JSON.parse(readFileSync(endnoteWebPath(), 'utf8'));
    const entries = Array.isArray(parsed) ? parsed : (parsed?.entries ?? []);
    if (!Array.isArray(entries)) return undefined;
    const fetchedAt = parsed?.fetchedAt ?? null;
    endnoteWebCache = { mtime: stat.mtimeMs, entries, fetchedAt };
    return { entries, fetchedAt, mtime: stat.mtimeMs };
  } catch {
    return undefined;
  }
}

/** Strip tags and entities from a scraped cell. */
function plainCell(value) {
  return String(value ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse EndNote's style-finder table into `{ slug, name, citationStyle,
 * discipline, url }` rows. The site is a WordPress table; its static HTML ships
 * the first page, so this is a live supplement rather than a full mirror.
 * @param {string} html
 * @returns {Array<{ slug: string, name: string, citationStyle: string, discipline: string, url: string }>}
 */
function parseEndnoteWebHtml(html) {
  const out = [];
  const rows = String(html ?? '').split(/<tr[^>]*>/i);
  for (const chunk of rows.slice(1)) {
    const end = chunk.indexOf('</tr>');
    const row = end === -1 ? chunk : chunk.slice(0, end);
    const link = row.match(/<a[^>]*href="([^"]*\/styles\/([^/"\s]+)\/)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (link === null) continue;
    const slug = decodeURIComponent(link[2]).trim();
    const name = plainCell(link[3]);
    if (slug === '' || name === '') continue;
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => plainCell(cell[1]));
    out.push({ slug, name, citationStyle: cells[1] ?? '', discipline: cells[2] ?? '', url: link[1] });
  }
  return out;
}

/**
 * EndNote's online style listing, parsed and cached. Never throws: an offline
 * machine gets the cache, or an empty list with the error attached.
 * @param {{ signal?: AbortSignal, refresh?: boolean, ttlMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ entries: object[], source: 'cache' | 'network' | 'none', fetchedAt: string | null, error?: string }>}
 */
export async function endnoteWebStyles(options = {}) {
  const { signal, refresh = false, ttlMs = ENDNOTE_WEB_TTL_MS, fetchImpl = fetch } = options;
  const file = endnoteWebPath();
  const cached = readEndnoteWebCache();
  const fresh = cached !== undefined && Date.now() - cached.mtime < ttlMs;
  if (!refresh && fresh && cached.entries.length > 0) {
    return { entries: cached.entries, source: 'cache', fetchedAt: cached.fetchedAt };
  }
  try {
    const response = await fetchImpl(ENDNOTE_WEB_URL, { signal, headers: { accept: 'text/html' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > ENDNOTE_WEB_MAX_BYTES) throw new Error('EndNote listing larger than expected');
    const entries = parseEndnoteWebHtml(text);
    const fetchedAt = new Date().toISOString();
    try {
      mkdirSync(dataDir(), { recursive: true });
      writeFileSync(file, JSON.stringify({ fetchedAt, entries }), 'utf8');
      endnoteWebCache = { mtime: statSync(file).mtimeMs, entries, fetchedAt };
    } catch {
      /* a cache write failure must not lose the result */
    }
    return { entries, source: 'network', fetchedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (cached !== undefined && cached.entries.length > 0) {
      return { entries: cached.entries, source: 'cache', fetchedAt: cached.fetchedAt, error: message };
    }
    return { entries: [], source: 'none', fetchedAt: null, error: message };
  }
}

/**
 * Find the CSL style that best matches an EndNote style.
 *
 * Candidates are tried in descending confidence — the file name, the style
 * name, the short title — and a candidate only counts when its score clears the
 * threshold, so an unmatched style is reported as unmatched.
 *
 * @param {{ slug: string, name: string, shortTitle: string }} ens
 * @param {Array<{ slug: string, title: string, independent: boolean }>} entries
 * @returns {{ entry: object, score: number, matchedBy: string } | undefined}
 */
export function matchEnsToCsl(ens, entries) {
  const matcher = matcherFor(entries);
  return matcher.match(ens);
}

/** One prepared matcher per index array identity, since building it is costly. */
const matcherCache = new WeakMap();

/**
 * A matcher for an index array, built once and reused.
 * @param {Array<object>} entries
 * @returns {ReturnType<typeof createStyleMatcher>}
 */
function matcherFor(entries) {
  if (!Array.isArray(entries)) return createStyleMatcher([]);
  let matcher = matcherCache.get(entries);
  if (matcher === undefined) {
    matcher = createStyleMatcher(entries);
    matcherCache.set(entries, matcher);
  }
  return matcher;
}

/**
 * Every `.csl` on this machine: Zotero's style directory plus the profile copy.
 * @param {{ dirs?: string[], refresh?: boolean }} [options]
 * @returns {Array<{ file: string, slug: string, title: string, independent: boolean }>}
 */
export function localCslStyles(options = {}) {
  const { dirs, refresh = false } = options;
  const key = (dirs ?? defaultCslDirs()).join('|');
  if (!refresh && cslCache !== undefined && cslCache.key === key) return cslCache.value;
  const list = [];
  const seen = new Set();
  for (const dir of dirs ?? defaultCslDirs()) {
    let names;
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of names) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.csl')) continue;
      const file = path.join(dir, entry.name);
      if (seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      let xml = '';
      try {
        xml = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const title = (xml.match(/<title>([\s\S]*?)<\/title>/) ?? [])[1] ?? path.basename(file, '.csl');
      const slug = (xml.match(/<id>[^<]*\/styles\/([^<\s/]+)<\/id>/) ?? [])[1] ?? path.basename(file, '.csl');
      list.push({
        file,
        slug,
        title: title.replace(/&amp;/g, '&').trim(),
        independent: !xml.includes('independent-parent'),
      });
    }
  }
  list.sort((a, b) => a.title.localeCompare(b.title));
  cslCache = { key, value: list };
  return list;
}

/** @type {{ key: string, value: ReturnType<typeof localCslStyles> } | undefined} */
let cslCache;

/**
 * Directories that may hold user CSL files.
 * @returns {string[]}
 */
export function defaultCslDirs() {
  const home = os.homedir();
  const list = [];
  const configured = process.env.DSH_CSL_STYLE_DIR;
  if (typeof configured === 'string' && configured.trim() !== '') list.push(configured.trim());
  if (process.env.APPDATA !== undefined) {
    const zoteroProfileRoot = path.join(process.env.APPDATA, 'Zotero', 'Zotero', 'Profiles');
    try {
      for (const profile of readdirSync(zoteroProfileRoot, { withFileTypes: true })) {
        if (profile.isDirectory()) list.push(path.join(zoteroProfileRoot, profile.name, 'styles'));
      }
    } catch {
      /* no Zotero profile: fine */
    }
  }
  list.push(path.join(home, 'Zotero', 'styles'));
  return [...new Set(list)];
}

/**
 * Read a local CSL style's XML by slug or file path.
 * @param {string} want slug or path.
 * @returns {{ xml: string, slug: string, title: string } | undefined}
 */
export function readLocalCsl(want) {
  const query = String(want ?? '').trim();
  if (query === '') return undefined;
  if (existsSync(query) && query.toLowerCase().endsWith('.csl')) {
    const xml = readFileSync(query, 'utf8');
    return { xml, slug: path.basename(query, '.csl'), title: (xml.match(/<title>([\s\S]*?)<\/title>/) ?? [])[1] ?? path.basename(query, '.csl') };
  }
  const hit = localCslStyles().find((style) => style.slug === query || style.file === query);
  if (hit === undefined) return undefined;
  return { xml: readFileSync(hit.file, 'utf8'), slug: hit.slug, title: hit.title };
}

/**
 * The CSL slug an `ens:<slug>` selector stands for, or `undefined` when the
 * EndNote style has no CSL counterpart.
 *
 * An EndNote `.ens` has no renderer of its own — it is rendered by the CSL style
 * it matched — so `ens:<slug>` was never a style any endpoint could fetch. The
 * catalog now publishes the resolved `csl:<slug>` instead, and this keeps a
 * caller that still holds the older selector working: a cache-warm panel, or a
 * model that read a style list before this field existed.
 *
 * @param {string} selector a value from the style catalog.
 * @returns {string} the CSL slug, or `''` when nothing can render it.
 */
export function cslSlugForSelector(selector) {
  const want = String(selector ?? '').trim();
  if (!want.startsWith('ens:')) return '';
  const bare = want.slice(4);
  const found = discoverEnsStyles().styles.find((style) => style.slug === bare || style.name === bare);
  if (found === undefined) return '';
  const local = localCslStyles().find((style) => style.slug === found.slug);
  if (local !== undefined) return local.slug;
  const cached = cslIndexCacheEntry();
  if (cached === undefined) return '';
  return matchEnsToCsl(found, cached)?.entry?.slug ?? '';
}

/**
 * The cached CSL index, if one is already on disk. Never fetches, so a legacy
 * selector cannot turn a formatting call into a network round trip.
 * @returns {object[] | undefined}
 */
function cslIndexCacheEntry() {
  const cached = readIndexCache();
  if (cached === undefined || !Array.isArray(cached.entries) || cached.entries.length === 0) return undefined;
  return cached.entries;
}

/**
 * A CSL style's XML, from the on-disk cache or the official repository.
 *
 * Dependent styles carry no template of their own: their `independent-parent`
 * is fetched in the same call so the caller always gets something renderable.
 *
 * @param {string} slug
 * @param {{ signal?: AbortSignal, refresh?: boolean, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ xml: string, slug: string, parent?: string, title: string, fetched: boolean }>}
 */
export async function styleXml(slug, options = {}) {
  const { signal, refresh = false, fetchImpl = fetch } = options;
  const want = String(slug ?? '').trim();
  if (want === '') throw new Error('styleXml needs a style slug');
  const local = readLocalCsl(want);
  if (local !== undefined) {
    const followed = await followParent(local, { signal, refresh, fetchImpl });
    return { ...followed, fetched: false };
  }

  const dir = stylesDir();
  const file = path.join(dir, `${want.replace(/[^A-Za-z0-9._-]/g, '_')}.csl`);
  let xml;
  let fetched = false;
  if (!refresh && existsSync(file)) {
    xml = readFileSync(file, 'utf8');
  } else {
    xml = await downloadCsl(want, { signal, fetchImpl });
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, xml, 'utf8');
    } catch {
      /* cache-only failure */
    }
    fetched = true;
  }
  const title = (xml.match(/<title>([\s\S]*?)<\/title>/) ?? [])[1] ?? want;
  const followed = await followParent({ xml, slug: want, title: title.trim() }, { signal, refresh, fetchImpl, fetched });
  return { ...followed, fetched };
}

/** Fetch one CSL style body. */
async function downloadCsl(slug, { signal, fetchImpl = fetch }) {
  const response = await fetchImpl(`${CSL_STYLE_URL}/${encodeURIComponent(slug)}`, {
    signal,
    // The style server negotiates strictly and answers 406 to the style media
    // type, so this asks for plain XML.
    headers: { accept: 'application/xml, text/xml;q=0.9, */*;q=0.8' },
  });
  if (!response.ok) throw new Error(`style "${slug}" not available (HTTP ${response.status})`);
  const text = await response.text();
  if (!text.includes('<style')) throw new Error(`style "${slug}" did not return CSL XML`);
  return text;
}

/**
 * Resolve a dependent style to its parent, so the result always has a template.
 * @param {{ xml: string, slug: string, title: string }} style
 * @param {{ signal?: AbortSignal, refresh?: boolean, fetchImpl?: typeof fetch, fetched?: boolean }} options
 * @returns {Promise<{ xml: string, slug: string, title: string, parent?: string }>}
 */
async function followParent(style, options = {}) {
  const needsParent = style.xml.includes('independent-parent') && !style.xml.includes('<citation');
  if (!needsParent) return style;
  const href = (style.xml.match(/rel="independent-parent"[^>]*href="([^"]+)"/) ?? style.xml.match(/href="([^"]+)"[^>]*rel="independent-parent"/) ?? [])[1];
  if (href === undefined) return style;
  const parentSlug = href.split('/').pop();
  if (parentSlug === undefined || parentSlug === '') return style;
  try {
    const parent = await styleXml(parentSlug, { ...options, refresh: false });
    return { xml: parent.xml, slug: style.slug, title: style.title, parent: parentSlug };
  } catch {
    // Without the parent there is no template, so the dependent style is
    // returned as-is and the caller reports it as unusable rather than
    // rendering something wrong.
    return style;
  }
}

/**
 * The whole catalog, filtered and ranked for a search box.
 *
 * Sources are ordered so the most trustworthy match surfaces first: a built-in
 * style, then a local CSL file, then an EndNote style (with its match), then an
 * unmatched official CSL style.
 *
 * Every row carries both an identity (`id`, stable and unique within the list)
 * and a `value`: the string to hand to the formatter. They differ exactly where
 * a row is not a style of its own — an EndNote `.ens` renders with the CSL style
 * it matched, so its `value` is that slug — and a row with nothing to render
 * carries an empty `value`, which means it must not be picked at all.
 *
 * @param {{
 *   query?: string,
 *   sources?: string[],
 *   limit?: number,
 *   ensStyles?: object[],
 *   cslEntries?: object[],
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Array<{
 *   id: string, value: string, title: string, source: string, kind: string,
 *   endnote: string, slug: string, csl: string, score: number, matchedBy: string,
 *   category: string, publisher: string, file: string, note: string,
 * }>}
 */
export function catalog(options = {}) {
  const {
    query = '',
    sources = ['builtin', 'local', 'ens', 'ens-web', 'csl'],
    limit = 500,
    ensStyles,
    ensWebStyles,
    cslEntries,
  } = options;
  const wanted = new Set(sources);
  const rows = [];

  if (wanted.has('builtin')) {
    for (const style of listBuiltinStyles()) {
      rows.push({
        id: style.id,
        value: style.id,
        title: style.title,
        source: 'builtin',
        kind: style.kind,
        endnote: style.endnote ?? '',
        slug: '',
        csl: '',
        score: 1,
        matchedBy: 'built-in',
        category: '',
        publisher: '',
        file: '',
        note: '',
      });
    }
  }

  const localList = localCslStyles();
  const localBySlug = new Map(localList.map((style) => [style.slug, style]));
  if (wanted.has('local')) {
    for (const style of localList) {
      rows.push({
        id: `csl:${style.slug}`,
        value: `csl:${style.slug}`,
        title: style.title,
        source: 'local',
        kind: '',
        endnote: '',
        slug: style.slug,
        csl: style.slug,
        score: 1,
        matchedBy: 'local CSL file',
        category: '',
        publisher: '',
        file: style.file,
        note: style.independent ? '' : 'dependent style: its parent supplies the template',
      });
    }
  }

  const entries = Array.isArray(cslEntries) ? cslEntries : [];
  const hasIndex = entries.length > 0;
  const matcher = hasIndex ? matcherFor(entries) : undefined;
  if (wanted.has('ens')) {
    for (const ens of ensStyles ?? discoverEnsStyles().styles) {
      const match = matcher?.match(ens);
      const localHit = match === undefined ? localBySlug.get(ens.slug) : undefined;
      const strong = match !== undefined && match.score >= 0.85;
      const slug = match?.entry?.slug ?? localHit?.slug ?? '';
      rows.push({
        id: `ens:${ens.slug}`,
        value: slug === '' ? '' : `csl:${slug}`,
        title: ens.name,
        source: 'ens',
        kind: '',
        endnote: ens.name,
        slug,
        csl: slug,
        score: match?.score ?? (localHit !== undefined ? 1 : 0),
        matchedBy: match !== undefined ? `CSL "${match.entry.title}" (${match.matchedBy})` : (localHit !== undefined ? 'local CSL file' : ''),
        category: ens.category,
        publisher: ens.publisher,
        file: ens.file,
        note: match === undefined && localHit === undefined
          ? 'no CSL counterpart found: pick another style or use a custom template'
          : (strong ? '' : 'approximate CSL counterpart'),
      });
    }
  }

  if (wanted.has('ens-web')) {
    for (const ens of Array.isArray(ensWebStyles) ? ensWebStyles : []) {
      const match = matcher?.match({ slug: ens.slug, name: ens.name, shortTitle: ens.name });
      const localHit = match === undefined ? localBySlug.get(ens.slug) : undefined;
      const slug = match?.entry?.slug ?? localHit?.slug ?? '';
      rows.push({
        id: `ensweb:${ens.slug}`,
        value: slug === '' ? '' : `csl:${slug}`,
        title: ens.name,
        source: 'ens-web',
        kind: '',
        endnote: ens.name,
        slug,
        csl: slug,
        score: match?.score ?? (localHit !== undefined ? 1 : 0),
        matchedBy: match !== undefined ? `CSL "${match.entry.title}"` : (localHit !== undefined ? 'local CSL file' : ''),
        category: ens.discipline ?? '',
        publisher: ens.citationStyle ?? '',
        file: '',
        note: slug === ''
          ? 'no CSL counterpart found: pick another style or use a custom template'
          : 'EndNote 官网样式，按匹配的 CSL 样式渲染',
      });
    }
  }

  if (wanted.has('csl')) {
    for (const entry of entries) {
      if (localBySlug.has(entry.slug)) continue;
      rows.push({
        id: `csl:${entry.slug}`,
        value: `csl:${entry.slug}`,
        title: entry.title,
        source: 'csl',
        kind: '',
        endnote: '',
        slug: entry.slug,
        csl: entry.slug,
        score: 1,
        matchedBy: 'official CSL style',
        category: Array.isArray(entry.fields) ? entry.fields.join(', ') : '',
        publisher: '',
        file: '',
        note: entry.independent ? '' : 'dependent style: its parent supplies the template',
      });
    }
  }

  const needle = String(query ?? '').trim().toLowerCase();
  const filtered = needle === ''
    ? rows
    : rows.filter((row) => `${row.title} ${row.endnote} ${row.slug} ${row.category} ${row.publisher}`.toLowerCase().includes(needle));
  return filtered.slice(0, Math.max(1, limit));
}

/**
 * Fold EndNote styles into rows for the panel's picker, with their match.
 * @param {{ ensStyles?: object[], cslEntries?: object[], limit?: number }} [options]
 * @returns {Array<object>}
 */
export function ensCatalog(options = {}) {
  return catalog({ ...options, sources: ['ens'] });
}
