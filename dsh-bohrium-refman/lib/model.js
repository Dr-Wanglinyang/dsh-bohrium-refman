/**
 * Internal reference model.
 *
 * The canonical record shape is CSL-JSON (the format Zotero stores in and
 * citeproc consumes), because it is the one vocabulary both Zotero and the
 * CSL/EndNote conversion world agree on. Everything else (RIS, BibTeX,
 * EndNote XML, Crossref, OpenAlex, PubMed) is mapped in and out of this shape.
 */

/** Map from loose/source-specific type words to a CSL type. */
const TYPE_MAP = new Map(Object.entries({
  'journal-article': 'article-journal',
  'journal article': 'article-journal',
  article: 'article-journal',
  journalarticle: 'article-journal',
  'article-journal': 'article-journal',
  'proceedings-article': 'paper-conference',
  'conference-paper': 'paper-conference',
  'conference proceedings': 'paper-conference',
  'paper-conference': 'paper-conference',
  proceedings: 'paper-conference',
  book: 'book',
  'book-section': 'chapter',
  'book-chapter': 'chapter',
  chapter: 'chapter',
  'book-part': 'chapter',
  thesis: 'thesis',
  dissertation: 'thesis',
  'phd-thesis': 'thesis',
  report: 'report',
  'tech-report': 'report',
  preprint: 'article',
  'posted-content': 'article',
  dataset: 'dataset',
  'webpage': 'webpage',
  web: 'webpage',
  'website': 'webpage',
  software: 'software',
  patent: 'patent',
  'edited-book': 'book',
  monograph: 'book',
  'reference-entry': 'entry-encyclopedia',
}));

/**
 * CSL type → EndNote `ref-type` name and numeric id, for EndNote XML.
 *
 * EndNote has **two unrelated numbering systems** for reference types, and
 * conflating them silently imports every record as the wrong kind:
 *
 *  - the internal `reference_type` column of an `.enl` SQLite library, where
 *    `0` is Journal Article — see `ENDNOTE_TYPE_NAME` in `lib/enl.js`, which
 *    owns that table;
 *  - the `ref-type` element of EndNote's *XML export*, where `17` is Journal
 *    Article. This map describes the second one only.
 *
 * The ids below follow the XML numbering EndNote has emitted since version 16,
 * cross-checked against the maintained EndNote XML translator that Zotero
 * ships (its `exportRefNumber` table, exercised against real EndNote 16 and 20
 * exports). Importers key on the `name` attribute first and fall back to the
 * number, so the name is what must be right; the number keeps EndNote itself
 * resolving the record correctly.
 */
export const ENDNOTE_REF_TYPE = {
  article: ['Journal Article', '17'],
  'article-journal': ['Journal Article', '17'],
  'article-magazine': ['Magazine Article', '19'],
  'article-newspaper': ['Newspaper Article', '23'],
  book: ['Book', '6'],
  chapter: ['Book Section', '5'],
  'paper-conference': ['Conference Paper', '47'],
  thesis: ['Thesis', '32'],
  report: ['Report', '27'],
  webpage: ['Web Page', '12'],
  dataset: ['Dataset', '59'],
  software: ['Computer Program', '9'],
  patent: ['Patent', '25'],
  'entry-encyclopedia': ['Encyclopedia', '53'],
  'entry-dictionary': ['Dictionary', '52'],
  manuscript: ['Manuscript', '36'],
  map: ['Map', '20'],
  graphic: ['Artwork', '2'],
  motion_picture: ['Film or Broadcast', '21'],
  broadcast: ['Film or Broadcast', '21'],
  legislation: ['Statute', '31'],
  legal_case: ['Case', '7'],
  personal_communication: ['Personal Communication', '26'],
  interview: ['Personal Communication', '26'],
  song: ['Music', '61'],
  periodical: ['Serial', '46'],
  standard: ['Standard', '47'],
  pamphlet: ['Pamphlet', '45'],
  'post-weblog': ['Blog', '56'],
  post: ['Web Page', '12'],
  document: ['Generic', '13'],
};

/** Every type name CSL 1.0.2 defines, so a valid type is never rewritten. */
const CSL_TYPES = new Set([
  'article', 'article-journal', 'article-magazine', 'article-newspaper', 'bill',
  'book', 'broadcast', 'chapter', 'classic', 'collection', 'dataset', 'document',
  'entry', 'entry-dictionary', 'entry-encyclopedia', 'event', 'figure', 'graphic',
  'hearing', 'interview', 'legal_case', 'legislation', 'manuscript', 'map',
  'motion_picture', 'musical_score', 'pamphlet', 'paper-conference', 'patent',
  'performance', 'periodical', 'personal_communication', 'post', 'post-weblog',
  'regulation', 'report', 'review', 'review-book', 'software', 'song', 'speech',
  'standard', 'thesis', 'treaty', 'webpage',
]);

/**
 * Normalize a source type string to a CSL type.
 *
 * A value that is already a CSL type is passed through: Zotero's CSL-JSON and
 * our own EndNote XML both carry canonical names, and rewriting them (which a
 * plain lookup miss once did, folding every type into `article-journal`) would
 * quietly destroy the type of every record that made the round trip.
 * @param {string | undefined} type raw type from any source.
 * @returns {string} a CSL type; `article-journal` when unknown.
 */
export function toCslType(type) {
  if (typeof type !== 'string') return 'article-journal';
  const key = type.trim().toLowerCase();
  if (key === '') return 'article-journal';
  return TYPE_MAP.get(key) ?? (CSL_TYPES.has(key) ? key : 'article-journal');
}

/**
 * Strip a DOI to its bare form (`10.xxxx/yyy`).
 * @param {string | undefined} value any DOI-ish string or URL.
 * @returns {string | undefined} the bare DOI, lowercased, or undefined.
 */
export function cleanDoi(value) {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(/10\.\d{4,9}\/[^\s"'<>]+/i);
  if (match === null) return undefined;
  return match[0].replace(/[.,;)\]]+$/, '').toLowerCase();
}

/**
 * Recognize what a user-supplied identifier string is.
 * @param {string} raw a DOI, PubMed id, arXiv id, ISBN, or a free-text title.
 * @returns {{ kind: 'doi' | 'pmid' | 'arxiv' | 'isbn' | 'query', value: string }}
 */
export function detectIdentifier(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return { kind: 'query', value: '' };
  const doi = cleanDoi(text);
  if (doi !== undefined && /^(doi:|https?:\/\/(dx\.)?doi\.org\/)?\s*10\./i.test(text)) {
    return { kind: 'doi', value: doi };
  }
  const pmid = text.match(/^(?:pmid:\s*)?(\d{4,9})$/i);
  if (pmid !== null) return { kind: 'pmid', value: pmid[1] };
  const arxiv = text.match(/(?:arxiv:\s*)?(\d{4}\.\d{4,5}(?:v\d+)?)/i);
  if (arxiv !== null) return { kind: 'arxiv', value: arxiv[1] };
  const isbn = text.match(/^(?:isbn[:\s-]*)?((?:97[89][-\s]?)?\d{9}[\dXx])$/);
  if (isbn !== null) return { kind: 'isbn', value: isbn[1].replace(/[-\s]/g, '') };
  return { kind: 'query', value: text };
}

/**
 * Build a CSL author object from a source-shaped name.
 * @param {{ family?: string, given?: string, name?: string, literal?: string }} raw
 * @returns {{ family?: string, given?: string, literal?: string } | undefined}
 */
export function makeAuthor(raw) {
  if (raw === null || typeof raw !== 'object') return undefined;
  const family = typeof raw.family === 'string' ? raw.family.trim() : '';
  const given = typeof raw.given === 'string' ? raw.given.trim() : '';
  const literal = typeof raw.literal === 'string' ? raw.literal.trim() : '';
  if (family !== '') return given === '' ? { family } : { family, given };
  const full = literal !== '' ? literal : typeof raw.name === 'string' ? raw.name.trim() : '';
  if (full === '') return undefined;
  if (full.includes(',')) {
    const [first, ...rest] = full.split(',');
    const restName = rest.join(',').trim();
    if (first.trim() !== '' && restName !== '') return { family: first.trim(), given: restName };
  }
  const parts = full.split(/\s+/);
  if (parts.length === 1) return { literal: full };
  return { family: parts.at(-1), given: parts.slice(0, -1).join(' ') };
}

/**
 * Normalize an author list, dropping unusable entries.
 * @param {unknown} list source author array.
 * @returns {Array<{ family?: string, given?: string, literal?: string }>}
 */
export function normalizeAuthors(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    const author = makeAuthor(entry);
    if (author !== undefined) out.push(author);
  }
  return out;
}

/** Surname (or literal) text of one author. */
export function familyOf(author) {
  if (author === null || typeof author !== 'object') return '';
  return (author.family ?? author.literal ?? '').trim();
}

/**
 * Latin initials of a given name: `Ann Bee` → `A. B.` / `AB` / `A B`.
 * @param {string} given the given-name text.
 * @param {{ dots?: boolean, spaced?: boolean, upper?: boolean }} [style]
 * @returns {string}
 */
export function initialsOf(given, style = {}) {
  const { dots = true, spaced = true, upper = false } = style;
  const text = String(given ?? '').trim();
  if (text === '') return '';
  const words = text.split(/[\s\-]+/).filter((word) => word !== '');
  const initials = [];
  for (const word of words) {
    // Hyphenated given names take one initial per segment, as CSL styles do.
    const bare = word.replace(/[^A-Za-z\u00C0-\u024F]/g, '');
    if (bare === '') continue;
    initials.push(bare[0]);
  }
  let joined = initials.join(spaced && dots ? '. ' : spaced ? ' ' : '');
  if (dots) joined = `${joined}.`;
  return upper ? joined.toUpperCase() : joined;
}

/** Whether a name looks CJK (no spaces, CJK code points). */
export function isCjkName(author) {
  const text = `${author?.family ?? ''}${author?.given ?? ''}`;
  return /[\u3400-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(text);
}

/**
 * Strip markup and decode entities from a metadata text field.
 *
 * Crossref and publisher feeds carry JATS/HTML fragments in titles and
 * abstracts; the stored record must be plain text so every exporter is safe.
 * @param {string} text raw field text.
 * @returns {string} plain text.
 */
export function stripMarkup(text) {
  return String(text)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    // Numeric entities come in decimal (`&#8201;`) and hex (`&#x2009;`) form;
    // publishers' feeds use both, and an unconverted one leaks into every
    // export as literal `&#x2009;` text.
    .replace(/&#x([0-9a-f]+);/gi, (match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
    // `&amp;` is decoded last so an escaped entity such as `&amp;#x2009;`
    // becomes `&#x2009;` rather than being decoded twice.
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Read a CSL `date-parts` field into `{ year, month, day }`.
 * @param {unknown} date CSL date object, string, or number.
 * @returns {{ year?: number, month?: number, day?: number }}
 */
export function readDate(date) {
  if (date === null || date === undefined) return {};
  if (typeof date === 'number') return { year: date };
  if (typeof date === 'string') {
    const year = date.match(/\d{4}/);
    return year === null ? {} : { year: Number(year[0]) };
  }
  if (typeof date !== 'object') return {};
  const parts = date['date-parts'];
  if (Array.isArray(parts) && Array.isArray(parts[0])) {
    const [year, month, day] = parts[0];
    const out = {};
    if (Number.isFinite(Number(year))) out.year = Number(year);
    if (Number.isFinite(Number(month))) out.month = Number(month);
    if (Number.isFinite(Number(day))) out.day = Number(day);
    return out;
  }
  const raw = date.raw ?? date.literal ?? date.year;
  if (raw !== undefined) return readDate(typeof raw === 'object' ? raw : String(raw));
  return {};
}

/** Published year of a record, trying issued then published then created. */
export function yearOf(record) {
  for (const key of ['issued', 'published', 'published-print', 'published-online', 'created']) {
    const date = readDate(record?.[key]);
    if (date.year !== undefined) return date.year;
  }
  return undefined;
}

/**
 * Normalize a source record into the canonical CSL-JSON shape.
 *
 * Unknown fields are dropped deliberately: the export contract promises
 * structured metadata only, and letting source-specific blobs through would
 * make the package differ per provider.
 * @param {object} raw a partially-shaped record.
 * @returns {object} a CSL-JSON record.
 */
export function normalizeRecord(raw) {
  const record = {};
  if (raw === null || typeof raw !== 'object') return record;
  record.type = toCslType(raw.type);
  const doi = cleanDoi(raw.DOI ?? raw.doi);
  if (doi !== undefined) record.DOI = doi;
  for (const key of [
    'id', 'title', 'container-title', 'collection-title', 'volume', 'issue',
    'page', 'publisher', 'publisher-place', 'edition', 'URL', 'abstract',
    'language', 'ISSN', 'ISBN', 'PMID', 'PMCID', 'arxiv', 'source',
  ]) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim() !== '') {
      // Metadata arrives with publisher markup (<i>, JATS tags, HTML entities)
      // often enough that it has to be neutralised here rather than in every
      // exporter — the pack promises plain text.
      record[key] = stripMarkup(value.trim());
    } else if (typeof value === 'number') record[key] = String(value);
  }
  const author = normalizeAuthors(raw.author);
  if (author.length > 0) record.author = author;
  const editor = normalizeAuthors(raw.editor);
  if (editor.length > 0) record.editor = editor;
  const keyword = Array.isArray(raw.keyword)
    ? raw.keyword.map((word) => String(word).trim()).filter((word) => word !== '')
    : typeof raw.keyword === 'string'
      ? raw.keyword.split(/[;；,，]/).map((word) => word.trim()).filter((word) => word !== '')
      : [];
  if (keyword.length > 0) record.keyword = [...new Set(keyword)];
  for (const key of ['issued', 'published', 'created']) {
    if (raw[key] !== undefined) {
      const date = readDate(raw[key]);
      if (date.year !== undefined) {
        record[key] = { 'date-parts': [[date.year, ...(date.month === undefined ? [] : [date.month]), ...(date.day === undefined ? [] : [date.day])]] };
      }
    }
  }
  if (record.issued === undefined && record.published !== undefined) record.issued = record.published;
  if (record.id === undefined) record.id = identifierFor(record);
  return record;
}

/**
 * Stable short identity for a record: DOI, else PMID, else title hash-ish.
 * @param {object} record a normalized record.
 * @returns {string}
 */
export function identifierFor(record) {
  if (typeof record?.DOI === 'string') return `doi:${record.DOI}`;
  if (typeof record?.PMID === 'string') return `pmid:${record.PMID}`;
  const title = typeof record?.title === 'string' ? record.title : '';
  let hash = 0;
  for (let index = 0; index < title.length; index += 1) {
    hash = (hash * 31 + title.charCodeAt(index)) | 0;
  }
  return `t:${Math.abs(hash).toString(36)}`;
}

/**
 * Whether a record carries enough metadata to be worth importing.
 *
 * Library programs keep placeholder rows that hold no citation data at all — a
 * Zotero item created but never filled in arrives as just `{type, id}`. Exporting
 * one produces a blank entry (`TY  - JOUR` / `ER  -`) that imports into the other
 * program as an empty reference, which is worse than omitting it. A record with
 * any of an identifier, a title, an author or a container title is kept.
 * @param {object} record a normalized record.
 * @returns {boolean}
 */
export function hasContent(record) {
  if (record === null || typeof record !== 'object') return false;
  if (typeof record.DOI === 'string' && record.DOI !== '') return true;
  if (typeof record.PMID === 'string' && record.PMID !== '') return true;
  if (typeof record.title === 'string' && record.title.trim() !== '') return true;
  if (typeof record['container-title'] === 'string' && record['container-title'].trim() !== '') return true;
  if (Array.isArray(record.author) && record.author.length > 0) return true;
  return false;
}

/**
 * BibTeX citation key: `familyYear` plus a disambiguating suffix.
 * @param {object} record a normalized record.
 * @param {number} [index] position in the exported list.
 * @returns {string}
 */
export function citationKeyOf(record, index = 0) {
  const family = familyOf(record?.author?.[0]).replace(/[^A-Za-z0-9\u00C0-\u024F]/g, '');
  const year = yearOf(record);
  const base = `${family === '' ? 'anon' : family}${year === undefined ? '' : year}`;
  return `${base === '' ? `ref${index + 1}` : base}${index === 0 ? '' : `_${index + 1}`}`;
}

/**
 * Whether two records denote the same work.
 * @param {object} a one record.
 * @param {object} b another record.
 * @returns {boolean}
 */
export function sameRecord(a, b) {
  const doiA = cleanDoi(a?.DOI);
  const doiB = cleanDoi(b?.DOI);
  if (doiA !== undefined && doiB !== undefined) return doiA === doiB;
  if (typeof a?.PMID === 'string' && typeof b?.PMID === 'string') return a.PMID === b.PMID;
  const titleA = String(a?.title ?? '').toLowerCase().replace(/\W+/g, '');
  const titleB = String(b?.title ?? '').toLowerCase().replace(/\W+/g, '');
  return titleA !== '' && titleA === titleB;
}
