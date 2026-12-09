/**
 * Citation styles.
 *
 * Two rendering paths share one interface. A curated set of built-in styles is
 * formatted here directly, and any CSL style — the 10,000-odd journals in the
 * official repository, or one of the EndNote styles mapped onto them — is
 * rendered by the vendored citeproc engine when the caller passes its XML in
 * `csl`. Callers pass either and get the same shape back.
 */

import { familyOf, hasContent, initialsOf, isCjkName, normalizeRecord, yearOf } from './model.js';
import { renderWithCsl } from './citeproc.js';

/** CJK names are written as-is: no inversion, no initials. */
function plainName(person) {
  const literal = person.literal ?? '';
  if (person.family === undefined && person.given === undefined) return literal;
  if (isCjkName(person)) return `${person.family ?? ''}${person.given ?? ''}`;
  return undefined;
}

/** `Family, A. B.` — inverted with spaced dotted initials. */
function invertedDotted(person) {
  const plain = plainName(person);
  if (plain !== undefined) return plain;
  const initials = initialsOf(person.given, { dots: true, spaced: true });
  return initials === '' ? person.family : `${person.family}, ${initials}`;
}

/** `A. B. Family` — given name first, dotted initials. */
function givenFirstDotted(person) {
  const plain = plainName(person);
  if (plain !== undefined) return plain;
  const initials = initialsOf(person.given, { dots: true, spaced: true });
  return initials === '' ? person.family : `${initials} ${person.family}`;
}

/** `Family AB` — Vancouver, no punctuation between initials. */
function vancouverName(person) {
  const plain = plainName(person);
  if (plain !== undefined) return plain;
  const initials = initialsOf(person.given, { dots: false, spaced: false });
  return initials === '' ? person.family : `${person.family} ${initials}`;
}

/**
 * `Family A B` — GB/T 7714-2015.
 *
 * The standard's own examples render a foreign author as `LOWRY O H`: surname,
 * then every initial separated by a space and carrying no abbreviation dot.
 * (An unsupported claim that the initials run together produces `KucskoG`,
 * which is not a form the standard uses.)
 */
function gbName(person) {
  const plain = plainName(person);
  if (plain !== undefined) return plain;
  const initials = initialsOf(person.given, { dots: false, spaced: true });
  return initials === '' ? person.family : `${person.family} ${initials}`;
}

/** `Family, A.B.` — Harvard, dotted but unspaced initials. */
function harvardName(person) {
  const plain = plainName(person);
  if (plain !== undefined) return plain;
  const initials = initialsOf(person.given, { dots: true, spaced: false });
  return initials === '' ? person.family : `${person.family}, ${initials}`;
}

/**
 * Join a name list with a style's separator, conjunction and truncation rule.
 * @param {object[]} people CSL name objects.
 * @param {(person: object) => string} format one name.
 * @param {{ separator?: string, conjunction?: string, max?: number, etal?: string }} [options]
 * @returns {string} the joined name list.
 */
function joinNames(people, format, options = {}) {
  const { separator = ', ', conjunction, max, etal = 'et al.' } = options;
  const list = (Array.isArray(people) ? people : []).filter((person) => person !== null && typeof person === 'object');
  if (list.length === 0) return '';
  if (max !== undefined && list.length > max) {
    return `${list.slice(0, max).map(format).join(separator)} ${etal}`;
  }
  const names = list.map(format);
  if (names.length === 1 || conjunction === undefined || conjunction === '') return names.join(separator);
  return `${names.slice(0, -1).join(separator)} ${conjunction} ${names.at(-1)}`;
}

/** Collapse whitespace; undefined becomes an empty string. */
function cleanText(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

/** Join non-empty fragments. */
function joinParts(parts, separator = ' ') {
  return parts.filter((part) => part !== undefined && part !== null && part !== '').join(separator);
}

/** Drop a trailing full stop so a caller can supply its own punctuation. */
function stripFinalPeriod(text) {
  return text.endsWith('.') ? text.slice(0, -1) : text;
}

/** Pages with an en dash. */
function enDash(page) {
  return cleanText(page).replace(/\s*-\s*/g, '–');
}

/** `Volume(Issue)`, `vol. V, no. I`, or whichever half exists. */
function volumeIssue(volume, issue, options = {}) {
  const { volumePrefix = '', issuePrefix = '', issueInParens = true } = options;
  if (volume !== '' && issue !== '') {
    return issueInParens ? `${volumePrefix}${volume}(${issue})` : `${volumePrefix}${volume}, ${issuePrefix}${issue}`;
  }
  if (volume !== '') return `${volumePrefix}${volume}`;
  if (issue !== '') return issueInParens ? `(${issue})` : `${issuePrefix}${issue}`;
  return '';
}

/** `https://doi.org/…`, the form Zotero and EndNote both render. */
function doiUrl(doi) {
  return doi === '' ? '' : `https://doi.org/${doi}`;
}

/** English titles capitalise their first letter; CJK titles stay untouched. */
function sentenceCase(title) {
  if (title === '' || /[\u3000-\u9fff]/.test(title)) return title;
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** Every field a style may read, resolved once per record. */
function contextOf(record) {
  const source = record ?? {};
  return {
    type: cleanText(source.type) === '' ? 'article-journal' : cleanText(source.type),
    authors: Array.isArray(source.author) ? source.author : [],
    year: yearOf(source),
    title: cleanText(source.title),
    journal: cleanText(source['container-title']),
    volume: cleanText(source.volume),
    issue: cleanText(source.issue),
    page: cleanText(source.page),
    publisher: cleanText(source.publisher),
    place: cleanText(source['publisher-place']),
    doi: cleanText(source.DOI),
    url: cleanText(source.URL),
  };
}

/** Citation name fragment: `Smith` / `Smith & Jones` / `Smith et al.`. */
function citationAuthors(record) {
  const people = Array.isArray(record?.author) ? record.author : [];
  if (people.length === 0) return cleanText(record?.['container-title'] ?? record?.title);
  const first = familyOf(people[0]);
  if (people.length === 1) return first;
  if (people.length === 2) return `${first} & ${familyOf(people[1])}`;
  return `${first} et al.`;
}

/** GB/T 7714 literature-type marker: [J] journal, [M] monograph, [C] conference… */
export function typeMarker(type) {
  switch (type) {
    case 'article-journal':
    case 'article-magazine':
    case 'article-newspaper':
      return '[J]';
    case 'paper-conference':
      return '[C]';
    case 'book':
    case 'chapter':
      return '[M]';
    case 'thesis':
      return '[D]';
    case 'report':
      return '[R]';
    case 'dataset':
      return '[DS]';
    case 'webpage':
    case 'post-weblog':
      return '[EB/OL]';
    case 'patent':
      return '[P]';
    case 'software':
      return '[CP]';
    default:
      return '[J]';
  }
}

/** Style registry: id → definition. */
const STYLES = {
  vancouver: {
    id: 'vancouver',
    title: 'Vancouver (NLM)',
    kind: 'numeric',
    sort: 'citation-order',
    endnote: 'Vancouver',
    citation: (numbers) => `(${numbers})`,
    render(record) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, vancouverName, { max: 6, etal: 'et al.' });
      const vi = volumeIssue(ctx.volume, ctx.issue);
      let source = '';
      if (ctx.journal !== '') {
        source = ctx.journal;
        if (ctx.year !== undefined) {
          source += ` ${ctx.year}`;
          if (vi !== '') source += `;${vi}`;
          if (ctx.page !== '') source += `:${enDash(ctx.page)}`;
        }
        source += '.';
      } else if (ctx.publisher !== '' && ctx.year !== undefined) {
        source = `${ctx.place === '' ? '' : `${ctx.place}: `}${ctx.publisher}; ${ctx.year}.`;
      }
      return joinParts([
        names === '' ? '' : `${names}.`,
        ctx.title === '' ? '' : `${stripFinalPeriod(ctx.title)}.`,
        source,
        ctx.doi === '' ? '' : `doi:${ctx.doi}.`,
      ]);
    },
  },

  apa: {
    id: 'apa',
    title: 'APA 7th edition',
    kind: 'author-date',
    sort: 'author-date',
    endnote: 'APA 7th',
    citation: (numbers, record, year) => `(${citationAuthors(record)}${year === undefined ? '' : `, ${year}`}${numbers === '' ? '' : ''})`,
    render(record) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, invertedDotted, { conjunction: '&', max: 20 });
      const vi = volumeIssue(ctx.volume, ctx.issue);
      const source = ctx.journal === ''
        ? ''
        : `${ctx.journal}${vi === '' ? '' : `, ${vi}`}${ctx.page === '' ? '' : `, ${enDash(ctx.page)}`}.`;
      return joinParts([
        names === '' ? '' : (names.endsWith('.') ? names : `${names}.`),
        ctx.year === undefined ? '' : `(${ctx.year}).`,
        ctx.title === '' ? '' : `${sentenceCase(ctx.title)}.`,
        source,
        doiUrl(ctx.doi),
      ]);
    },
  },

  'chicago-author-date': {
    id: 'chicago-author-date',
    title: 'Chicago 17th edition (author-date)',
    kind: 'author-date',
    sort: 'author-date',
    endnote: 'Chicago 17th (Author-Date)',
    citation: (numbers, record, year) => `(${citationAuthors(record)}${year === undefined ? '' : ` ${year}`})`,
    render(record) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, invertedDotted, { conjunction: 'and', max: 10 });
      const vi = volumeIssue(ctx.volume, ctx.issue);
      const source = ctx.journal === ''
        ? ''
        : `${ctx.journal}${vi === '' ? '' : ` ${vi}`}${ctx.page === '' ? '' : `: ${enDash(ctx.page)}`}.`;
      return joinParts([
        names === '' ? '' : `${names}.`,
        ctx.year === undefined ? '' : `${ctx.year}.`,
        ctx.title === '' ? '' : `"${stripFinalPeriod(ctx.title)}."`,
        source,
        doiUrl(ctx.doi),
      ]);
    },
  },

  ieee: {
    id: 'ieee',
    title: 'IEEE',
    kind: 'numeric',
    sort: 'citation-order',
    endnote: 'IEEE',
    citation: (numbers) => `[${numbers}]`,
    render(record, index) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, givenFirstDotted, { conjunction: 'and', max: 6 });
      const vi = volumeIssue(ctx.volume, ctx.issue, { volumePrefix: 'vol. ', issuePrefix: 'no. ', issueInParens: false });
      const container = ctx.journal !== '' ? ctx.journal : ctx.publisher;
      const sourceParts = joinParts([
        container,
        vi,
        ctx.page === '' ? '' : `pp. ${enDash(ctx.page)}`,
      ], ', ');
      return joinParts([
        `[${index}]`,
        names === '' ? '' : `${names},`,
        ctx.title === '' ? '' : `"${stripFinalPeriod(ctx.title)},"`,
        sourceParts === '' ? '' : `${sourceParts},`,
        ctx.year === undefined ? '' : `${ctx.year}.`,
        ctx.doi === '' ? '' : `doi: ${ctx.doi}.`,
      ]).replace(/\s+,/g, ',').replace(/\s+\./g, '.');
    },
  },

  nature: {
    id: 'nature',
    title: 'Nature',
    kind: 'numeric',
    sort: 'citation-order',
    endnote: 'Nature',
    citation: (numbers) => `${numbers}`,
    render(record) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, invertedDotted, { max: 1 });
      const source = joinParts([ctx.journal, ctx.volume, ctx.page === '' ? '' : enDash(ctx.page)]);
      return joinParts([
        names === '' ? '' : `${names}.`,
        ctx.title === '' ? '' : `${stripFinalPeriod(ctx.title)}.`,
        source === ''
          ? (ctx.year === undefined ? '' : `(${ctx.year}).`)
          : `${source}${ctx.year === undefined ? '' : ` (${ctx.year})`}.`,
        ctx.doi === '' ? '' : doiUrl(ctx.doi),
      ]);
    },
  },

  'gb-t-7714-2015': {
    id: 'gb-t-7714-2015',
    title: 'GB/T 7714-2015（顺序编码制）',
    kind: 'numeric',
    sort: 'citation-order',
    endnote: 'Chinese Std GBT7714 (numeric)',
    citation: (numbers) => `[${numbers}]`,
    render(record, index) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, gbName, { separator: ', ', max: 3, etal: '等' });
      const vi = volumeIssue(ctx.volume, ctx.issue);
      const yearText = ctx.year === undefined ? '' : String(ctx.year);
      const pageText = ctx.page === '' ? '' : `: ${enDash(ctx.page)}`;
      let source = '';
      if (ctx.journal !== '') {
        source = joinParts([ctx.journal, yearText, joinParts([vi, pageText], '')], ', ');
      } else if (ctx.publisher !== '' || ctx.place !== '') {
        source = joinParts([joinParts([ctx.place, ctx.publisher], ': '), yearText, pageText], ', ');
      } else if (yearText !== '') {
        source = yearText;
      }
      return `${joinParts([
        `[${index}]`,
        names === '' ? '' : `${names}.`,
        ctx.title === '' ? '' : `${ctx.title}${typeMarker(ctx.type)}.`,
        source === '' ? '' : `${source}.`,
        ctx.doi === '' ? '' : doiUrl(ctx.doi),
      ])}`.trim();
    },
  },

  mla: {
    id: 'mla',
    title: 'MLA 9th edition',
    kind: 'author-date',
    sort: 'author-date',
    endnote: 'MLA 9th',
    citation: (numbers, record) => `(${citationAuthors(record)})`,
    render(record) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, invertedDotted, { conjunction: 'and', max: 2 });
      const vi = volumeIssue(ctx.volume, ctx.issue, { volumePrefix: 'vol. ', issuePrefix: 'no. ' });
      const source = ctx.journal === '' ? '' : joinParts([ctx.journal, vi], ', ');
      return joinParts([
        names === '' ? '' : `${names}.`,
        ctx.title === '' ? '' : `"${stripFinalPeriod(ctx.title)}."`,
        source === '' ? '' : `${source},`,
        ctx.year === undefined ? '' : `${ctx.year},`,
        ctx.page === '' ? '' : `pp. ${enDash(ctx.page)}.`,
        doiUrl(ctx.doi),
      ]);
    },
  },

  harvard: {
    id: 'harvard',
    title: 'Harvard (author-date)',
    kind: 'author-date',
    sort: 'author-date',
    endnote: 'Harvard',
    citation: (numbers, record, year) => `(${citationAuthors(record)}${year === undefined ? '' : `, ${year}`})`,
    render(record) {
      const ctx = contextOf(record);
      const names = joinNames(ctx.authors, harvardName, { conjunction: 'and', max: 3 });
      const vi = volumeIssue(ctx.volume, ctx.issue);
      const source = ctx.journal === ''
        ? ''
        : `'${stripFinalPeriod(ctx.title)}', ${ctx.journal}${vi === '' ? '' : `, ${vi}`}${ctx.page === '' ? '' : `, pp. ${enDash(ctx.page)}`}.`;
      return joinParts([
        names,
        ctx.year === undefined ? '' : `(${ctx.year})`,
        source === '' ? (ctx.title === '' ? '' : `${sentenceCase(ctx.title)}.`) : source,
        doiUrl(ctx.doi),
      ]);
    },
  },
};

/** Loose spellings and EndNote style names that should reach a built-in style. */
const ALIASES = new Map(Object.entries({
  apa: 'apa',
  'apa-7': 'apa',
  'apa-7th': 'apa',
  'american-psychological-association': 'apa',
  chicago: 'chicago-author-date',
  'chicago-17': 'chicago-author-date',
  'chicago-17th': 'chicago-author-date',
  ieee: 'ieee',
  nature: 'nature',
  vancouver: 'vancouver',
  nlm: 'vancouver',
  'vancouver-superscript': 'vancouver',
  'gb-t-7714': 'gb-t-7714-2015',
  'gbt-7714-2015': 'gb-t-7714-2015',
  gbt7714: 'gb-t-7714-2015',
  gb7714: 'gb-t-7714-2015',
  'gb-t-7714-2015': 'gb-t-7714-2015',
  'chinese-std-gbt7714': 'gb-t-7714-2015',
  'chinese-std-gbt7714-numeric': 'gb-t-7714-2015',
  mla: 'mla',
  harvard: 'harvard',
}));

/**
 * Resolve a style id, EndNote style name or loose human name.
 * @param {string} name style id or name.
 * @returns {object | undefined} the style definition.
 */
export function resolveStyle(name) {
  const query = cleanText(name).toLowerCase();
  if (query === '') return undefined;
  if (STYLES[query] !== undefined) return STYLES[query];
  const alias = ALIASES.get(query);
  if (alias !== undefined) return STYLES[alias];
  for (const style of Object.values(STYLES)) {
    if (style.title.toLowerCase() === query) return style;
    if (style.endnote !== undefined && style.endnote.toLowerCase() === query) return style;
  }
  for (const [alias2, id] of ALIASES) {
    if (query.includes(alias2)) return STYLES[id];
  }
  return undefined;
}

/**
 * Styles this build can render, for the model to offer the user.
 * @returns {Array<{ id: string, title: string, kind: string, sort: string, endnote: string }>}
 */
export function listStyles() {
  return Object.values(STYLES).map((style) => ({
    id: style.id,
    title: style.title,
    kind: style.kind,
    sort: style.sort,
    endnote: style.endnote ?? '',
  }));
}

/**
 * Render one bibliography entry.
 * @param {object} record a CSL record.
 * @param {{ style?: string, index?: number, template?: string }} [options]
 * @returns {string} the formatted entry, without a trailing newline.
 */
export function formatEntry(record, options = {}) {
  const { style, index = 1, template } = options;
  if (template !== undefined && template !== '') return formatTemplate(record, template, index);
  const resolved = resolveStyle(style ?? 'vancouver');
  if (resolved === undefined) throw new Error(`Unknown citation style: ${style}`);
  return resolved.render(record, index).replace(/\s+/g, ' ').trim();
}

/**
 * Render a whole bibliography, ordered as the style requires.
 *
 * When `csl` is given, the vendored citeproc engine renders it; the style may
 * be a dependent style, in which case `csl` must already be its parent's XML
 * (see `styleXml` in `lib/stylelib.js`).
 *
 * @param {object[]} records CSL records.
 * @param {{
 *   style?: string,
 *   template?: string,
 *   keepOrder?: boolean,
 *   csl?: { xml: string, title?: string, slug?: string, locale?: string },
 * }} [options]
 * @returns {{
 *   style: string,
 *   styleTitle: string,
 *   kind: string,
 *   entries: Array<{ index: number, text: string, title: string }>,
 *   bibliography: string,
 *   citation: string,
 *   warnings: string[],
 * }}
 */
export function formatBibliography(records, options = {}) {
  const { style, template, keepOrder = false, csl } = options;
  const list = (Array.isArray(records) ? records : []).map((record) => normalizeRecord(record)).filter((record) => hasContent(record));
  if (csl !== undefined && typeof csl?.xml === 'string' && csl.xml.trim() !== '') {
    const rendered = renderWithCsl(list, {
      styleXml: csl.xml,
      localeXml: csl.locale,
      styleId: csl.slug ?? style ?? 'csl',
      lang: csl.lang,
      keepOrder,
    });
    return {
      style: rendered.styleId,
      styleTitle: csl.title ?? csl.slug ?? rendered.styleId,
      kind: rendered.kind,
      entries: rendered.entries,
      bibliography: rendered.bibliography,
      citation: rendered.citation,
      records: rendered.records,
      warnings: rendered.warnings,
    };
  }
  const resolved = resolveStyle(style ?? 'vancouver');
  if (resolved === undefined) throw new Error(`Unknown citation style: ${style}`);
  const ordered = list.map((record, position) => ({ record, position }));
  if (!keepOrder && resolved.sort === 'author-date') {
    ordered.sort((a, b) => {
      const nameA = String(familyOf(a.record?.author?.[0] ?? {})).toLowerCase();
      const nameB = String(familyOf(b.record?.author?.[0] ?? {})).toLowerCase();
      if (nameA !== nameB) return nameA < nameB ? -1 : 1;
      return (yearOf(a.record) ?? 0) - (yearOf(b.record) ?? 0);
    });
  }
  const entries = ordered.map(({ record }, position) => {
    const index = position + 1;
    return {
      index,
      text: formatEntry(record, { style: resolved.id, index, template }),
      title: cleanText(record?.title),
    };
  });
  return {
    style: resolved.id,
    styleTitle: resolved.title,
    kind: resolved.kind,
    entries,
    bibliography: entries.map((entry) => entry.text).join('\n'),
    citation: formatCitation(ordered.map((row) => row.record), { style: resolved.id }),
    records: ordered.map((row) => row.record),
    warnings: [],
  };
}

/**
 * Render one inline citation covering several records.
 * @param {object[]} records CSL records cited together.
 * @param {{ style?: string, numbers?: number[] }} [options]
 * @returns {string} e.g. `[1, 2]` or `(Smith, 2020; Jones et al., 2021)`.
 */
export function formatCitation(records, options = {}) {
  const { style, numbers } = options;
  const resolved = resolveStyle(style ?? 'vancouver');
  if (resolved === undefined) throw new Error(`Unknown citation style: ${style}`);
  const list = Array.isArray(records) ? records : [];
  if (Array.isArray(numbers) && numbers.length > 0) return resolved.citation(numbers.join(', '));
  if (resolved.kind === 'numeric') return resolved.citation(list.map((_, position) => position + 1).join(', '));
  const parts = list.map((record, position) => resolved.citation(String(position + 1), record, yearOf(record)));
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return `(${parts.map((part) => part.replace(/^\(|\)$/g, '')).join('; ')})`;
}

/**
 * Render with a literal template. Tokens are `{field}`, `{author}`, `{year}`
 * and `{n}` for the entry number, so a journal's house format can be matched
 * without authoring a whole CSL style.
 * @param {object} record a CSL record.
 * @param {string} template the template string.
 * @param {number} index entry number.
 * @returns {string}
 */
export function formatTemplate(record, template, index = 1) {
  const ctx = contextOf(record);
  const names = joinNames(ctx.authors, invertedDotted, { conjunction: '&', max: 20 });
  const values = {
    n: String(index),
    author: names,
    authors: names,
    family: String(familyOf(ctx.authors[0] ?? {})),
    year: ctx.year === undefined ? '' : String(ctx.year),
    title: ctx.title,
    journal: ctx.journal,
    volume: ctx.volume,
    issue: ctx.issue,
    page: ctx.page,
    pages: ctx.page,
    doi: ctx.doi,
    url: ctx.url,
    publisher: ctx.publisher,
    place: ctx.place,
    type: ctx.type,
    marker: typeMarker(ctx.type),
  };
  return template.replace(/\{(\w+)\}/g, (match, key) => (key in values ? values[key] : match));
}

export { STYLES };
