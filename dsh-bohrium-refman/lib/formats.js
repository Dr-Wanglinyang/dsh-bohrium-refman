/**
 * Metadata-only exchange formats.
 *
 * Everything here writes structured metadata and nothing else — no PDFs, no
 * attachments. RIS, BibTeX and EndNote XML are the three files Zotero and
 * EndNote both import without a converter, so a pack built from these opens
 * in either application directly; CSL-JSON and CSV are carried along because
 * the first round-trips losslessly and the second is what a person opens in a
 * spreadsheet to eyeball the set.
 */

import {
  ENDNOTE_REF_TYPE, citationKeyOf, cleanDoi, familyOf, initialsOf, normalizeRecord, toCslType, yearOf,
} from './model.js';
import { typeMarker } from './styles.js';

/** Chinese-language output switches the human-readable column headers and label words. */
function language(dictionary, locale) {
  return locale === 'zh' ? dictionary.zh : dictionary.en;
}

/* ------------------------------------------------------------------ CSL ---- */

/**
 * Serialize records as CSL-JSON, the lossless form both ecosystems read.
 * @param {object[]} records normalized records.
 * @returns {string} pretty-printed JSON.
 */
export function toCslJson(records) {
  return `${JSON.stringify((Array.isArray(records) ? records : []).map((record) => normalizeRecord(record)), null, 2)}\n`;
}

/**
 * Parse CSL-JSON back into records.
 * @param {string} text the file contents.
 * @returns {object[]} normalized records.
 */
export function fromCslJson(text) {
  const parsed = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [parsed];
  return list.map((entry) => normalizeRecord(entry));
}

/* ------------------------------------------------------------------ RIS ---- */

/** CSL type → RIS `TY` value. */
const RIS_TYPE = {
  'article-journal': 'JOUR',
  article: 'JOUR',
  'article-magazine': 'MGZN',
  'article-newspaper': 'NEWS',
  book: 'BOOK',
  chapter: 'CHAP',
  'paper-conference': 'CONF',
  thesis: 'THES',
  report: 'RPRT',
  webpage: 'ELEC',
  dataset: 'DATA',
  software: 'COMP',
  patent: 'PAT',
  'entry-encyclopedia': 'ENCYC',
};

/** RIS `TY` value → CSL type, for import. */
const RIS_TYPE_BACK = {
  JOUR: 'article-journal',
  MGZN: 'article-magazine',
  NEWS: 'article-newspaper',
  BOOK: 'book',
  EBOOK: 'book',
  CHAP: 'chapter',
  CONF: 'paper-conference',
  CPAPER: 'paper-conference',
  THES: 'thesis',
  RPRT: 'report',
  ELEC: 'webpage',
  DATA: 'dataset',
  COMP: 'software',
  PAT: 'patent',
  ENCYC: 'entry-encyclopedia',
};

/**
 * Serialize records in RIS, the lowest-common-denominator interchange format.
 * @param {object[]} records normalized records.
 * @returns {string}
 */
export function toRis(records) {
  const blocks = (Array.isArray(records) ? records : []).map((raw) => {
    const record = normalizeRecord(raw);
    const lines = [];
    lines.push(['TY', RIS_TYPE[record.type] ?? 'JOUR']);
    if (record.title !== undefined) lines.push(['TI', record.title]);
    for (const author of record.author ?? []) {
      lines.push(['AU', risName(author)]);
    }
    for (const editor of record.editor ?? []) {
      lines.push(['A2', risName(editor)]);
    }
    if (record['container-title'] !== undefined) {
      // Both tags on purpose: readers differ on which one they treat as the
      // journal/book title, and no reader is confused by the other.
      lines.push([record.type === 'paper-conference' ? 'T2' : 'JO', record['container-title']]);
      lines.push(['JF', record['container-title']]);
    }
    const year = yearOf(record);
    if (year !== undefined) {
      lines.push(['PY', String(year)]);
      const parts = record.issued?.['date-parts']?.[0] ?? [];
      const month = Number(parts[1]);
      if (Number.isFinite(month) && month >= 1 && month <= 12) {
        lines.push(['DA', `${year}/${String(month).padStart(2, '0')}${Number(parts[2]) ? `/${String(parts[2]).padStart(2, '0')}` : ''}`]);
      }
    }
    if (record.volume !== undefined) lines.push(['VL', record.volume]);
    if (record.issue !== undefined) lines.push(['IS', record.issue]);
    if (record.page !== undefined) {
      const [start, end] = String(record.page).split(/\s*[-–]\s*/);
      lines.push(['SP', start]);
      if (end !== undefined && end !== '') lines.push(['EP', end]);
    }
    if (record.publisher !== undefined) lines.push(['PB', record.publisher]);
    if (record['publisher-place'] !== undefined) lines.push(['CY', record['publisher-place']]);
    if (record.edition !== undefined) lines.push(['ET', record.edition]);
    if (record.ISBN !== undefined) lines.push(['SN', record.ISBN]);
    else if (record.ISSN !== undefined) lines.push(['SN', record.ISSN]);
    if (record.DOI !== undefined) lines.push(['DO', record.DOI]);
    if (record.URL !== undefined) lines.push(['UR', record.URL]);
    if (record.abstract !== undefined) lines.push(['AB', record.abstract]);
    for (const keyword of record.keyword ?? []) lines.push(['KW', keyword]);
    if (record.language !== undefined) lines.push(['LA', record.language]);
    if (record.PMID !== undefined) lines.push(['AN', record.PMID]);
    lines.push(['ER', '']);
    return `${lines.map(([tag, value]) => `${tag}  - ${value}`).join('\r\n')}\r\n`;
  });
  return blocks.join('\r\n');
}

/** RIS author line: `Family, Given` or a literal corporate name. */
function risName(author) {
  if (author.family === undefined || author.family === '') return author.literal ?? '';
  if (author.given === undefined || author.given === '') return author.family;
  return `${author.family}, ${author.given}`;
}

/**
 * Parse an RIS file.
 *
 * Tolerates the usual deviations: `\r\n` or `\n`, `ER -` or `ER  -`, and
 * two-letter tags either upper or lower case.
 * @param {string} text the file contents.
 * @returns {object[]} normalized records.
 */
export function fromRis(text) {
  const records = [];
  let current = null;
  for (const rawLine of String(text ?? '').split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const match = line.match(/^([A-Za-z][A-Za-z0-9])\s{0,2}-\s?(.*)$/);
    if (match === null) {
      if (current !== null && line !== '') {
        // A wrapped continuation of the previous tag.
        const keys = Object.keys(current.values);
        const last = keys.at(-1);
        current.values[last] = `${current.values[last]} ${line}`.trim();
      }
      continue;
    }
    const tag = match[1].toUpperCase();
    const value = match[2].trim();
    if (tag === 'TY') {
      current = { type: RIS_TYPE_BACK[value.toUpperCase()] ?? 'article-journal', values: {} };
      records.push(current);
      continue;
    }
    if (current === null) continue;
    if (tag === 'ER') {
      current = null;
      continue;
    }
    if (tag === 'AU' || tag === 'A1') current.values.AU = [...(current.values.AU ?? []), value];
    else if (tag === 'A2' || tag === 'ED') current.values.A2 = [...(current.values.A2 ?? []), value];
    else if (tag === 'KW') current.values.KW = [...(current.values.KW ?? []), value];
    else if (current.values[tag] === undefined) current.values[tag] = value;
    else current.values[tag] = `${current.values[tag]} ${value}`;
  }
  for (const entry of records) {
    const values = entry.values;
    const record = {
      type: entry.type,
      title: values.TI ?? values.T1 ?? values.CT,
      'container-title': values.JO ?? values.JF ?? values.T2 ?? values.JA,
      volume: values.VL,
      issue: values.IS,
      page: values.SP === undefined ? undefined : values.EP === undefined ? values.SP : `${values.SP}-${values.EP}`,
      publisher: values.PB,
      'publisher-place': values.CY,
      edition: values.ET,
      DOI: values.DO,
      URL: values.UR,
      abstract: values.AB,
      language: values.LA,
      ISSN: entry.type === 'book' ? undefined : values.SN,
      ISBN: entry.type === 'book' ? values.SN : undefined,
      PMID: values.AN,
      author: (values.AU ?? []).map(splitRisName),
      editor: (values.A2 ?? []).map(splitRisName),
      keyword: values.KW,
      issued: risDate(values),
    };
    records[records.indexOf(entry)] = normalizeRecord(record);
  }
  return records;
}

/** RIS `Family, Given` → CSL name. */
function splitRisName(text) {
  const comma = text.indexOf(',');
  if (comma === -1) return { literal: text.trim() };
  return { family: text.slice(0, comma).trim(), given: text.slice(comma + 1).trim() };
}

/** Prefer the structured `DA`/`Y1` date, then fall back to `PY`. */
function risDate(values) {
  for (const key of ['DA', 'Y1', 'PY']) {
    const text = values[key];
    if (text === undefined) continue;
    const match = String(text).match(/(\d{4})(?:[/-](\d{1,2}))?(?:[/-](\d{1,2}))?/);
    if (match === null) continue;
    const parts = [Number(match[1])];
    if (match[2] !== undefined) parts.push(Number(match[2]));
    if (match[3] !== undefined) parts.push(Number(match[3]));
    return { 'date-parts': [parts] };
  }
  return undefined;
}

/* --------------------------------------------------------------- BibTeX ---- */

/** CSL type → BibTeX entry type. */
const BIB_TYPE = {
  'article-journal': 'article',
  article: 'article',
  'article-magazine': 'article',
  'article-newspaper': 'article',
  book: 'book',
  chapter: 'incollection',
  'paper-conference': 'inproceedings',
  thesis: 'phdthesis',
  report: 'techreport',
  webpage: 'misc',
  dataset: 'misc',
  software: 'misc',
  patent: 'misc',
  'entry-encyclopedia': 'incollection',
};

/** BibTeX entry type → CSL type, for import. */
const BIB_TYPE_BACK = {
  article: 'article-journal',
  book: 'book',
  inbook: 'chapter',
  incollection: 'chapter',
  inproceedings: 'paper-conference',
  conference: 'paper-conference',
  proceedings: 'book',
  phdthesis: 'thesis',
  mastersthesis: 'thesis',
  techreport: 'report',
  misc: 'webpage',
  electronic: 'webpage',
  unpublished: 'manuscript',
};

const BIB_FIELD_ORDER = [
  'author', 'editor', 'title', 'journal', 'booktitle', 'year', 'volume', 'number',
  'pages', 'publisher', 'address', 'edition', 'doi', 'url', 'abstract', 'keywords', 'language', 'issn', 'isbn',
];

/**
 * Serialize records as BibTeX.
 * @param {object[]} records normalized records.
 * @returns {string}
 */
export function toBibtex(records) {
  const list = Array.isArray(records) ? records : [];
  const usedKeys = new Set();
  const blocks = list.map((raw) => {
    const record = normalizeRecord(raw);
    const fields = {};
    const authors = (record.author ?? []).map(bibName);
    if (authors.length > 0) fields.author = authors.join(' and ');
    const editors = (record.editor ?? []).map(bibName);
    if (editors.length > 0) fields.editor = editors.join(' and ');
    if (record.title !== undefined) fields.title = record.title;
    if (record.type === 'paper-conference' || record.type === 'chapter') {
      if (record['container-title'] !== undefined) fields.booktitle = record['container-title'];
    } else if (record['container-title'] !== undefined) {
      fields.journal = record['container-title'];
    }
    const year = yearOf(record);
    if (year !== undefined) fields.year = String(year);
    if (record.volume !== undefined) fields.volume = record.volume;
    if (record.issue !== undefined) fields.number = record.issue;
    if (record.page !== undefined) fields.pages = record.page.replace(/\s*[-–]\s*/, '--');
    if (record.publisher !== undefined) fields.publisher = record.publisher;
    if (record['publisher-place'] !== undefined) fields.address = record['publisher-place'];
    if (record.edition !== undefined) fields.edition = record.edition;
    if (record.DOI !== undefined) fields.doi = record.DOI;
    if (record.URL !== undefined) fields.url = record.URL;
    if (record.abstract !== undefined) fields.abstract = record.abstract;
    if (record.keyword !== undefined) fields.keywords = record.keyword.join(', ');
    if (record.language !== undefined) fields.language = record.language;
    if (record.ISSN !== undefined) fields.issn = record.ISSN;
    if (record.ISBN !== undefined) fields.isbn = record.ISBN;
    let key = citationKeyOf(record, 0);
    let suffix = 1;
    while (usedKeys.has(key)) {
      suffix += 1;
      key = citationKeyOf(record, suffix);
    }
    usedKeys.add(key);
    const ordered = BIB_FIELD_ORDER.filter((field) => fields[field] !== undefined);
    const body = ordered.map((field) => `  ${field} = {${escapeBibtex(fields[field])}}`).join(',\n');
    return `@${BIB_TYPE[record.type] ?? 'misc'}{${key},\n${body}\n}\n`;
  });
  return blocks.join('\n');
}

/** BibTeX name: `von Last, First` — family first, so commas inside names survive. */
function bibName(author) {
  if (author.family === undefined || author.family === '') return author.literal ?? '';
  const given = author.given ?? '';
  const initials = initialsOf(given, { dots: false, spaced: true });
  return given === '' ? author.family : `${author.family}, ${initials === '' ? given : initials}`;
}

/** Escape the characters BibTeX treats specially inside a field value. */
function escapeBibtex(value) {
  return String(value)
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/"/g, '\\"');
}

/**
 * Parse a BibTeX file.
 * @param {string} text the file contents.
 * @returns {object[]} normalized records.
 */
export function fromBibtex(text) {
  const records = [];
  const entryPattern = /@(\w+)\s*\{\s*([^,]*),([\s\S]*?)\n\s*\}\s*(?=@|$)/g;
  for (const match of String(text ?? '').matchAll(entryPattern)) {
    const entryType = match[1].toLowerCase();
    if (['comment', 'preamble', 'string'].includes(entryType)) continue;
    const fields = parseBibFields(match[3]);
    const journal = fields.journal ?? fields.booktitle;
    const record = {
      type: BIB_TYPE_BACK[entryType] ?? 'article-journal',
      title: cleanBibValue(fields.title),
      'container-title': cleanBibValue(journal),
      volume: cleanBibValue(fields.volume),
      issue: cleanBibValue(fields.number),
      page: cleanBibValue(fields.pages)?.replace(/--/g, '-'),
      publisher: cleanBibValue(fields.publisher),
      'publisher-place': cleanBibValue(fields.address),
      edition: cleanBibValue(fields.edition),
      DOI: cleanBibValue(fields.doi),
      URL: cleanBibValue(fields.url),
      abstract: cleanBibValue(fields.abstract),
      language: cleanBibValue(fields.language),
      ISSN: cleanBibValue(fields.issn),
      ISBN: cleanBibValue(fields.isbn),
      author: splitBibNames(fields.author),
      editor: splitBibNames(fields.editor),
      keyword: cleanBibValue(fields.keywords)?.split(/\s*[,;]\s*/).filter((word) => word !== ''),
      issued: fields.year === undefined ? undefined : { 'date-parts': [[Number(cleanBibValue(fields.year))]] },
    };
    records.push(normalizeRecord(record));
  }
  return records;
}

/** Split a BibTeX field body into `name → raw value`, honouring brace nesting. */
function parseBibFields(body) {
  const fields = {};
  let depth = 0;
  let current = '';
  for (const character of body) {
    if (character === '{') depth += 1;
    if (character === '}') depth -= 1;
    if (character === ',' && depth === 0) {
      assignBibField(fields, current);
      current = '';
      continue;
    }
    current += character;
  }
  assignBibField(fields, current);
  return fields;
}

/** Assign one `name = value` fragment. */
function assignBibField(fields, fragment) {
  const match = fragment.match(/^\s*(\w[\w-]*)\s*=\s*([\s\S]*)$/);
  if (match === null) return;
  fields[match[1].toLowerCase()] = match[2].trim().replace(/,\s*$/, '');
}

/** Strip BibTeX delimiters, braces and escapes. */
function cleanBibValue(value) {
  if (value === undefined) return undefined;
  let text = String(value).trim();
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('"') && text.endsWith('"'))) {
    text = text.slice(1, -1);
  }
  text = text.replace(/[{}]/g, '')
    .replace(/\\textbackslash\{\}/g, '\\')
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/\\textasciitilde\{\}/g, '~')
    .replace(/\\textasciicircum\{\}/g, '^')
    .replace(/\\"/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return text === '' ? undefined : text;
}

/** `A and B and C` → CSL names. */
function splitBibNames(value) {
  if (value === undefined) return [];
  return String(value)
    .split(/\s+and\s+/i)
    .map((name) => cleanBibValue(name))
    .filter((name) => name !== undefined)
    .map((name) => {
      if (name.includes(',')) {
        const [family, ...rest] = name.split(',');
        return { family: family.trim(), given: rest.join(',').trim() };
      }
      return { literal: name };
    });
}

/* -------------------------------------------------------- EndNote XML ---- */

/** XML-escape text content. */
function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Serialize records as EndNote XML, the format EndNote imports natively and
 * Zotero also reads.
 * @param {object[]} records normalized records.
 * @returns {string}
 */
export function toEndnoteXml(records) {
  const list = Array.isArray(records) ? records : [];
  const items = list.map((raw, position) => {
    const record = normalizeRecord(raw);
    const [typeName, typeNumber] = ENDNOTE_REF_TYPE[record.type] ?? ['Journal Article', '17'];
    const contributors = [];
    for (const author of record.author ?? []) {
      contributors.push(`      <author>${xmlEscape(fullName(author))}</author>`);
    }
    for (const editor of record.editor ?? []) {
      contributors.push(`      <secondary-author>${xmlEscape(fullName(editor))}</secondary-author>`);
    }
    const year = yearOf(record);
    const parts = record.issued?.['date-parts']?.[0] ?? [];
    const yearBlock = year === undefined
      ? ''
      : `      <year>${year}</year>\n`
        + (Number(parts[1]) ? `      <month>${String(parts[1]).padStart(2, '0')}</month>\n` : '')
        + (Number(parts[2]) ? `      <day>${String(parts[2]).padStart(2, '0')}</day>\n` : '');
    const keywords = (record.keyword ?? []).map((word) => `      <keyword>\n        <keyword>${xmlEscape(word)}</keyword>\n      </keyword>`).join('\n');
    return [
      `  <record>`,
      `    <rec-number>${position + 1}</rec-number>`,
      `    <ref-type name="${xmlEscape(typeName)}">${typeNumber}</ref-type>`,
      contributors.length === 0 ? '' : `    <contributors>\n      <authors>\n${contributors.filter((line) => line.includes('<author>')).join('\n')}\n      </authors>\n${contributors.some((line) => line.includes('<secondary-author>')) ? `      <secondary-authors>\n${contributors.filter((line) => line.includes('<secondary-author>')).join('\n')}\n      </secondary-authors>\n` : ''}    </contributors>`,
      `    <titles>\n      <title>${xmlEscape(record.title ?? '')}</title>\n${record['container-title'] === undefined ? '' : `      <secondary-title>${xmlEscape(record['container-title'])}</secondary-title>\n`}    </titles>`,
      `    <periodical>\n      <full-title>${xmlEscape(record['container-title'] ?? '')}</full-title>\n${record.ISSN === undefined ? '' : `      <issn>${xmlEscape(record.ISSN)}</issn>\n`}    </periodical>`,
      `    <pages>${xmlEscape(record.page ?? '')}</pages>`,
      `    <volume>${xmlEscape(record.volume ?? '')}</volume>`,
      `    <number>${xmlEscape(record.issue ?? '')}</number>`,
      record.publisher === undefined ? '' : `    <publisher>${xmlEscape(record.publisher)}</publisher>`,
      record['publisher-place'] === undefined ? '' : `    <pub-location>${xmlEscape(record['publisher-place'])}</pub-location>`,
      record.DOI === undefined && record.URL === undefined ? '' : `    <urls>\n${record.URL === undefined ? '' : `      <related-urls>\n        <url>${xmlEscape(record.URL)}</url>\n      </related-urls>\n`}${record.DOI === undefined ? '' : `      <pdf-urls>\n        <url>https://doi.org/${xmlEscape(record.DOI)}</url>\n      </pdf-urls>\n`}    </urls>`,
      record.edition === undefined ? '' : `    <edition>${xmlEscape(record.edition)}</edition>`,
      record.ISBN === undefined ? '' : `    <isbn>${xmlEscape(record.ISBN)}</isbn>`,
      `    <dates>\n${yearBlock}    </dates>`,
      record.abstract === undefined ? '' : `    <abstract>${xmlEscape(record.abstract)}</abstract>`,
      keywords === '' ? '' : `    <keywords>\n${keywords}\n    </keywords>`,
      `    <electronic-resource-num>${xmlEscape(record.DOI ?? '')}</electronic-resource-num>`,
      `  </record>`,
    ].filter((line) => line !== '').join('\n');
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xml>\n<records>\n${items.join('\n')}\n</records>\n</xml>\n`;
}

/** One contributor as `Family, Given`, the form EndNote stores. */
function fullName(person) {
  if (person.family === undefined || person.family === '') return person.literal ?? '';
  return person.given === undefined || person.given === '' ? person.family : `${person.family}, ${person.given}`;
}

/** Read the text of the first child element with a given name. */
function xmlChild(xml, name) {
  const match = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return match === null ? undefined : decodeXml(stripXmlTags(match[1].trim()));
}

/** Read every child element with a given name. */
function xmlChildren(xml, name) {
  const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi');
  return [...xml.matchAll(pattern)].map((match) => decodeXml(match[1].trim()));
}

/**
 * Strip nested markup from a leaf element's text content. EndNote exports wrap
 * author and title text in a `<style …>…</style>` element; a raw read of the
 * inner text would keep those tags and pollute the name. Raw `<`/`>` here can
 * only be markup, because a literal one arrives as `&lt;`/`&gt;`, so removing
 * every `<…>` run is safe. Never applied to container blocks such as `record`,
 * which must keep their nested elements for further parsing.
 */
function stripXmlTags(text) {
  return text.replace(/<[^>]*>/g, '');
}

/** Decode the XML entities this module emits. */
function decodeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

/** EndNote ref-type number → CSL type. */
const ENDNOTE_TYPE_BACK = new Map(Object.entries(ENDNOTE_REF_TYPE).map(([csl, [, number]]) => [String(number), csl]));

/**
 * EndNote ref-type name → CSL type.
 *
 * The name is preferred over the number: EndNote's XML numbering drifted across
 * versions (a Book is `6` in EndNote 16/20 exports, `1` in the shipped type
 * table) while the names are stable, and every importer that reads this format
 * — Zotero's included — keys on the name first for exactly that reason.
 */
/**
 * EndNote ref-type name → CSL type. Built first-wins, because a few names are
 * shared by two CSL types (both `webpage` and `post` export as "Web Page"); the
 * CSL type listed first is the canonical reading of that name.
 */
const ENDNOTE_NAME_BACK = (() => {
  const map = new Map();
  for (const [csl, [name]] of Object.entries(ENDNOTE_REF_TYPE)) {
    const key = name.toLowerCase();
    if (!map.has(key)) map.set(key, csl);
  }
  return map;
})();

/** Extra spellings real EndNote exports use for a name variant. */
const ENDNOTE_NAME_ALIASES = {
  'conference proceedings': 'paper-conference',
  'electronic source': 'webpage',
  'classical works': 'book',
  'legal rule/regulation': 'report',
  encyclopedia: 'entry-encyclopedia',
  dictionary: 'entry-dictionary',
  generic: 'document',
  'journal article': 'article-journal',
};

/**
 * Resolve an EndNote XML `ref-type`, preferring its name and falling back to
 * its number.
 * @param {string} block one `<record>` body.
 * @returns {string} a CSL type.
 */
function endnoteXmlType(block) {
  const tag = block.match(/<ref-type\b[^>]*>/i)?.[0] ?? '';
  const name = (tag.match(/name="([^"]*)"/i) ?? [])[1];
  if (typeof name === 'string') {
    const key = name.trim().toLowerCase();
    const byName = ENDNOTE_NAME_BACK.get(key) ?? ENDNOTE_NAME_ALIASES[key];
    if (byName !== undefined) return byName;
  }
  const number = (block.match(/<ref-type[^>]*>(\d+)</i) ?? [])[1];
  return ENDNOTE_TYPE_BACK.get(String(number)) ?? 'article-journal';
}

/**
 * Parse EndNote XML.
 * @param {string} text the file contents.
 * @returns {object[]} normalized records.
 */
export function fromEndnoteXml(text) {
  const records = [];
  for (const block of xmlChildren(text, 'record')) {
    const authors = [];
    const authorBlock = (block.match(/<authors>([\s\S]*?)<\/authors>/i) ?? [])[1] ?? '';
    for (const name of xmlChildren(authorBlock, 'author')) authors.push(splitEndnoteName(stripXmlTags(name)));
    const editorBlock = (block.match(/<secondary-authors>([\s\S]*?)<\/secondary-authors>/i) ?? [])[1] ?? '';
    const editors = [];
    for (const name of xmlChildren(editorBlock, 'secondary-author')) editors.push(splitEndnoteName(stripXmlTags(name)));
    const keywordBlock = (block.match(/<keywords>([\s\S]*?)<\/keywords>/i) ?? [])[1] ?? '';
    const keywords = xmlChildren(keywordBlock, 'keyword');
    const year = xmlChild(block, 'year');
    const month = xmlChild(block, 'month');
    const day = xmlChild(block, 'day');
    const urls = (block.match(/<urls>([\s\S]*?)<\/urls>/i) ?? [])[1] ?? '';
    const relatedUrls = (urls.match(/<related-urls>([\s\S]*?)<\/related-urls>/i) ?? [])[1] ?? '';
    const firstUrl = xmlChildren(relatedUrls, 'url')[0];
    const doiFromUrl = (xmlChildren(urls, 'url').find((url) => url.includes('doi.org/')) ?? '');
    const record = {
      type: endnoteXmlType(block),
      title: xmlChild(block, 'title'),
      'container-title': xmlChild(block, 'secondary-title') ?? xmlChild(block, 'full-title'),
      volume: xmlChild(block, 'volume'),
      issue: xmlChild(block, 'number'),
      page: xmlChild(block, 'pages'),
      publisher: xmlChild(block, 'publisher'),
      'publisher-place': xmlChild(block, 'pub-location'),
      edition: xmlChild(block, 'edition'),
      ISBN: xmlChild(block, 'isbn'),
      ISSN: xmlChild(block, 'issn'),
      DOI: cleanDoi(xmlChild(block, 'electronic-resource-num') ?? doiFromUrl),
      URL: firstUrl,
      abstract: xmlChild(block, 'abstract'),
      author: authors,
      editor: editors,
      keyword: keywords,
      issued: year === undefined
        ? undefined
        : { 'date-parts': [[Number(year), ...(month === undefined ? [] : [Number(month)]), ...(day === undefined ? [] : [Number(day)])]] },
    };
    records.push(normalizeRecord(record));
  }
  return records;
}

/** EndNote `Family, Given` → CSL name. */
function splitEndnoteName(text) {
  const comma = text.indexOf(',');
  if (comma === -1) return { literal: text };
  return { family: text.slice(0, comma).trim(), given: text.slice(comma + 1).trim() };
}

/* ------------------------------------------------------------------ CSV ---- */

/** Quote one CSV cell. */
function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Serialize records as CSV with a header row, for spreadsheet review.
 * @param {object[]} records normalized records.
 * @param {{ locale?: 'en' | 'zh' }} [options]
 * @returns {string}
 */
export function toCsv(records, options = {}) {
  const headers = language({
    en: ['Authors', 'Year', 'Title', 'Journal / Book', 'Volume', 'Issue', 'Pages', 'Publisher', 'DOI', 'URL', 'Type', 'Keywords'],
    zh: ['作者', '年份', '标题', '期刊 / 图书', '卷', '期', '页码', '出版社', 'DOI', 'URL', '类型', '关键词'],
  }, options.locale);
  const rows = [headers.map(csvCell).join(',')];
  for (const raw of Array.isArray(records) ? records : []) {
    const record = normalizeRecord(raw);
    const authors = (record.author ?? []).map((person) => familyOf(person)).filter((name) => name !== '').join('; ');
    rows.push([
      authors,
      yearOf(record) ?? '',
      record.title ?? '',
      record['container-title'] ?? '',
      record.volume ?? '',
      record.issue ?? '',
      record.page ?? '',
      record.publisher ?? '',
      record.DOI ?? '',
      record.URL ?? '',
      record.type ?? '',
      (record.keyword ?? []).join('; '),
    ].map(csvCell).join(','));
  }
  return `${rows.join('\r\n')}\r\n`;
}

/* ----------------------------------------------------- formatted list ---- */

/**
 * Render a numbered bibliography as a plain text file.
 * @param {object[]} records normalized records.
 * @param {{ entries?: Array<{ index: number, text: string }>, locale?: 'en' | 'zh' }} [options]
 * @returns {string}
 */
export function toFormattedText(records, options = {}) {
  const { entries, locale = 'en' } = options;
  const heading = language({ en: 'References', zh: '参考文献' }, locale);
  const lines = [heading, ''];
  if (Array.isArray(entries) && entries.length > 0) {
    for (const entry of entries) lines.push(entry.text);
    return `${lines.join('\n')}\n`;
  }
  let position = 0;
  for (const raw of Array.isArray(records) ? records : []) {
    const record = normalizeRecord(raw);
    position += 1;
    lines.push(`[${position}] ${record.title ?? ''}`);
  }
  return `${lines.join('\n')}\n`;
}

/** BibTeX month names, kept for callers that want an explicit month field. */
export const BIB_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Re-exported so the pack module has one import site for markup helpers. */
export { toCslType, typeMarker };
