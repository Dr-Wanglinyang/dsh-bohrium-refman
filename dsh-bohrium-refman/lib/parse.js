/**
 * Reading a reference list out of prose.
 *
 * This is the entry point the other modules never had: everything else takes a
 * structured record or a whole file, while the list that actually needs checking
 * arrives as text — a bibliography pasted out of a manuscript, or the references
 * an AI wrote under a paragraph, with made-up DOIs and mangled author strings.
 *
 * Splitting is deliberately conservative. A wrong split invents two references
 * out of one; a missed split leaves two glommed together and both look wrong.
 * Both are reported, never silently repaired, because a bibliography is the part
 * of a paper a reader checks hardest.
 *
 * Parsing is anchored, not pattern-per-style: every reference puts a year, a
 * document-type marker or a volume number at a known position relative to the
 * title, so the title can be located *between* two anchors instead of guessed.
 * A field that cannot be located is left out rather than invented — a record
 * with no year is honest, a record with the wrong year is not. Every record
 * keeps its printed `raw` text so a caller can compare the two.
 *
 * Nothing here touches the network; `parseReferences` only reads text.
 *
 * @module lib/parse
 */

import { cleanDoi, stripMarkup } from './model.js';

/** Separators that mean "a new reference starts here". */
const NUMBERED = /^\s*(?:\[(\d+)\]|\((\d+)\)|(\d{1,3})\s*[.)、])\s*/;
const BULLETED = /^\s*[-*•·]\s+/;
const LEADING_MARK = /^\s*(?:\[\d+\]|\(\d+\)|\d{1,3}\s*[.)、]|[-*•·])\s*/;
const DOI_ANYWHERE = /10\.\d{4,9}\/[^\s"'<>;,]+/i;
/** GB/T prints the document type in brackets: `[J]` journal, `[M]` book, `[D]` thesis. */
const DOC_TYPE_MARK = /\[([JMDCRNPS])\]/;
/** A segment that is nothing but a year, optionally parenthesized. */
const YEAR_ONLY = /^\(?(?:19|20)\d{2}[a-z]?\)?$/i;
/** A segment that opens with a year, as Vancouver prints `2020;11:585`. */
const YEAR_LEADING = /^\(?(?:19|20)\d{2}\b/;

/**
 * Strip the numbering, normalize whitespace, keep everything else. The entry is
 * not reshaped, because a reference can be printed in any of a hundred styles.
 * @param {string} text
 * @returns {string}
 */
function clean(text) {
  return stripMarkup(String(text ?? ''))
    .replace(LEADING_MARK, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Split reference text into whole entries.
 *
 * Layered so the strongest signal wins: a blank line separates entries, else
 * numbering/bullets do, else the entry count is the line count. Numbering is
 * checked as a *sequence* rather than per line, because a running number inside
 * a title would otherwise cut an entry in half.
 * @param {string} text the pasted list.
 * @returns {Array<{ index: number, label: string, text: string }>} entries in order.
 */
export function splitEntries(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  if (source.trim() === '') return [];

  const blocks = source.split(/\n\s*\n+/).map((block) => block.trim()).filter((block) => block !== '');
  if (blocks.length > 1) {
    return blocks
      .map((block, index) => ({ index, label: '', text: clean(block) }))
      .filter((entry) => entry.text !== '');
  }

  const lines = source.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const numbered = lines.filter((line) => NUMBERED.test(line)).length;
  const bulleted = lines.filter((line) => BULLETED.test(line)).length;

  // Numbered or bulleted: one entry per marked line, and unmarked lines that
  // follow a marked one continue it (a wrapped line, not a new reference).
  if (numbered >= 2 || bulleted >= 2) {
    const entries = [];
    let current = null;
    for (const line of lines) {
      if (NUMBERED.test(line) || BULLETED.test(line)) {
        if (current !== null) entries.push(current);
        current = clean(line);
        continue;
      }
      if (current !== null) current = `${current} ${clean(line)}`.trim();
      // A stray line before the first marker is a heading, not a reference.
    }
    if (current !== null) entries.push(current);
    return entries.filter((entry) => entry !== '').map((entryText, index) => ({ index, label: '', text: entryText }));
  }

  // One entry per line: the common shape of an exported list, and safer than
  // glomming every line into one entry.
  if (lines.length > 1) {
    return lines.map((line, index) => ({ index, label: '', text: clean(line) })).filter((entry) => entry.text !== '');
  }

  return blocks
    .map((block, index) => ({ index, label: '', text: clean(block) }))
    .filter((entry) => entry.text !== '');
}

/* ------------------------------------------------------------- locating ---- */

/** Sentence-like segments, with their positions in the original string. */
function segmentsOf(text) {
  const out = [];
  let start = 0;
  const pattern = /\.\s+/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    out.push({ text: text.slice(start, match.index), start, end: match.index });
    start = match.index + match[0].length;
  }
  out.push({ text: text.slice(start), start, end: text.length });
  return out;
}

/** Whether a segment reads like a journal or book title rather than a name. */
function looksLikeContainer(segment) {
  const value = String(segment ?? '').trim();
  if (value.length < 3 || value.length > 90) return false;
  if (value.includes(',')) return false;
  if (DOC_TYPE_MARK.test(value)) return false;
  // A container is words, not initials: reject `P. C.` and `J.`, but keep
  // `Remote Sens`, whose tokens are longer than initials.
  if (isAllInitials(value)) return false;
  return /[\p{Ll}\u4e00-\u9fff]/u.test(value);
}

/** Whether every token is one or two letters — the shape of initials. */
function isAllInitials(value) {
  const tokens = String(value ?? '').split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) return false;
  return tokens.every((token) => /^[A-Za-z]{1,2}[.．]?$/.test(token));
}

/**
 * Find where the title sits inside one entry.
 *
 * Anchored on what a reference prints around it, in order of reliability:
 * 1. a document-type marker (`[J]`) — GB/T and its relatives;
 * 2. a year that is a segment of its own (`(2017).`) — APA and AI output;
 * 3. a segment that opens with a year (`2020;11:585`) — Vancouver;
 * 4. a final segment that holds `Container, Year` — CNKI and friends.
 * @param {string} text one entry, already cleaned.
 * @returns {{ titleStart: number, titleEnd: number, container: string, shape: string }}
 */
export function locate(text) {
  const source = String(text ?? '');
  const fallback = { titleStart: 0, titleEnd: source.length, container: '', shape: 'unlocated' };

  const marker = source.match(DOC_TYPE_MARK);
  if (marker !== null && marker.index !== undefined) {
    const markerAt = marker.index;
    const dot = source.lastIndexOf('. ', markerAt);
    const titleStart = dot === -1 ? 0 : dot + 2;
    if (markerAt > titleStart) {
      const afterMarker = source.slice(markerAt + marker[0].length);
      return { titleStart, titleEnd: markerAt, container: containerFromTail(afterMarker), shape: 'marker' };
    }
  }

  const segments = segmentsOf(source);
  const yearSegAt = segments.findIndex((segment) => YEAR_ONLY.test(segment.text.trim()));
  if (yearSegAt !== -1) {
    const titleSeg = segments[yearSegAt + 1];
    if (titleSeg !== undefined && titleSeg.text.trim() !== '') {
      const next = segments[yearSegAt + 2];
      return {
        titleStart: titleSeg.start,
        titleEnd: titleSeg.end,
        container: next === undefined ? '' : cleanContainer(next.text),
        shape: 'year-segment',
      };
    }
  }

  const leadingAt = segments.findIndex((segment) => YEAR_LEADING.test(segment.text.trim()));
  if (leadingAt > 0) {
    // `Author. Title. Journal. 2020;11:585` puts the container immediately
    // before the year; the title is the last segment before that. With no
    // container (`Author. Title. 2020;11:585`) the year follows the title
    // directly, so the title is the segment just before it either way.
    const beforeYear = segments[leadingAt - 1];
    const container = looksLikeContainer(beforeYear.text) ? cleanContainer(beforeYear.text) : '';
    const titleSeg = container === '' ? beforeYear : segments[leadingAt - 2];
    if (titleSeg !== undefined && titleSeg.text.trim() !== '') {
      return {
        titleStart: titleSeg.start,
        titleEnd: titleSeg.end,
        container,
        shape: container === '' ? 'year-leading' : 'vancouver',
      };
    }
  }

  // `Author. Title. Journal Name, 2020, 12: 34-45` — the whole tail is one
  // segment, so the container and the year share it and the title sits before.
  // Checked last because it is the loosest of the three anchors.
  const last = segments.at(-1);
  const tailMatch = last === undefined ? null : last.text.match(/^\s*([^,]{3,90}?)\s*,\s*(?:19|20)\d{2}\b/);
  if (tailMatch !== null) {
    const titleSeg = segments.at(-2);
    if (titleSeg !== undefined && titleSeg.text.trim() !== '' && !isAllInitials(titleSeg.text.trim())) {
      return {
        titleStart: titleSeg.start,
        titleEnd: titleSeg.end,
        container: cleanContainer(tailMatch[1]),
        shape: 'container-year',
      };
    }
  }

  return fallback;
}

/** A container printed after `[J]. `, cut at the first comma or year. */
function containerFromTail(tail) {
  const value = String(tail ?? '')
    .replace(/^[\s.,;:]+/, '')
    .split(/[,，;；]/)[0]
    .replace(/\s*\(?\d{4}\)?.*$/, '')
    .replace(/\s+\d{1,4}\s*\(.*$/, '')
    .trim();
  return cleanContainer(value);
}

/**
 * Tidy a container value, rejecting anything that is not one.
 *
 * A journal name may sit in front of its own volume numbers (`Nature, 500(7460),
 * 54-58`) or in front of a place (`Conference on X, Beijing`). Only the first
 * shape is a misread, so the cut happens at the first comma that introduces a
 * number or a parenthesis — never at a comma that introduces a word.
 */
function cleanContainer(value) {
  let out = String(value ?? '').replace(DOC_TYPE_MARK, '').trim();
  const numbered = out.match(/^(.+?),\s*(?=[\d(])/);
  if (numbered !== null) out = numbered[1];
  out = out.replace(/^[\s.,;:]+|[\s.,;:]+$/g, '').trim();
  if (out === '' || /^\d+$/.test(out)) return '';
  return out;
}

/* -------------------------------------------------------------- fields ---- */

/** All years an entry mentions, in order of appearance. */
function yearsIn(text) {
  const found = [];
  for (const match of String(text ?? '').matchAll(/(?:19|20)\d{2}/g)) {
    found.push({ year: Number(match[0]), at: match.index ?? 0 });
  }
  return found;
}

/**
 * Best guess at the publication year.
 *
 * The *last* year in a reference is the publication year in every style that
 * prints a date at all, because earlier years belong to a series, an edition or a
 * citation inside a title. A leading year is only trusted when it is the only
 * year present.
 * @param {string} text one entry.
 * @returns {number | undefined}
 */
export function yearIn(text) {
  const source = String(text ?? '');
  const years = yearsIn(source);
  if (years.length === 0) return undefined;
  return years.at(-1).year;
}

/**
 * Pull the volume, issue and page range out of one entry.
 *
 * Two shapes are recognized, because they are the two that carry the numbers
 * unambiguously: a journal-style `12(3), 45-67` and a plain `12, 45-67`. A
 * parenthesized number is only read as an issue when a volume precedes it.
 * @param {string} text one entry.
 * @returns {{ volume?: string, issue?: string, page?: string }}
 */
export function volumeIssuePages(text) {
  const source = String(text ?? '');
  const out = {};

  const withIssue = source.match(/[,;(\s]\s*(\d{1,4}|[IVXLC]{1,6})\s*\(\s*(\d{1,4})\s*\)\s*[,:]?\s*([A-Za-z]?\d{1,6}(?:\s*[-–—]\s*[A-Za-z]?\d{1,6})?)/);
  if (withIssue !== null) {
    out.volume = withIssue[1];
    out.issue = withIssue[2];
    out.page = normalizePages(withIssue[3]);
    return out;
  }

  const plain = source.match(/[,;]\s*(\d{1,4})\s*[,:]\s*([A-Za-z]?\d{1,6}(?:\s*[-–—]\s*[A-Za-z]?\d{1,6})?)\s*(?:[.,;]|$)/);
  if (plain !== null) {
    out.volume = plain[1];
    out.page = normalizePages(plain[2]);
  }
  return out;
}

/** Collapse the many dash characters a word processor inserts into `-`. */
function normalizePages(value) {
  return String(value).replace(/\s*[-–—]\s*/, '-').replace(/\s+/g, '');
}

/**
 * Pull the authors out of one entry.
 *
 * Only the run before the title is examined, which is why locating the title
 * first matters: without it the journal name parses as an author.
 * @param {string} text one entry.
 * @param {{ titleStart?: number }} [located] output of {@link locate}, when known.
 * @returns {Array<{ family?: string, given?: string, literal?: string }>}
 */
export function authorsIn(text, located) {
  const source = String(text ?? '');
  const titleStart = typeof located?.titleStart === 'number' ? located.titleStart : locate(source).titleStart;
  let head = source.slice(0, titleStart);
  if (head.trim() === '') head = source;
  head = head
    .replace(LEADING_MARK, '')
    // A trailing date belongs to the container, not to the last author:
    // `Shazeer, N. (2017).` and `Lee C. 2019.` both end in a year here.
    .replace(/[.,;]?\s*\(?\s*(?:19|20)\d{2}\s*\)?[a-z]?\s*[.,;:]?\s*$/, '')
    .replace(/\s*,?\s*et\s+al\.?\s*$/i, '')
    .replace(/^[\s,;.&]+|[\s,;.&]+$/g, '');
  if (head === '') return [];

  const out = [];
  for (const group of splitAuthorGroups(head)) {
    const author = authorFromGroup(group);
    if (author !== undefined) out.push(author);
  }
  return out;
}

/** Cut the author run into person groups. */
function splitAuthorGroups(head) {
  const cleaned = head
    .replace(/\s+(?:and|&|et\s+al\.?)\s*/gi, ' | ')
    .replace(/\s*;\s*/g, ' | ');
  const groups = [];
  for (const part of cleaned.split('|')) {
    const pieces = part.split(/,\s*/).map((piece) => piece.trim()).filter((piece) => piece !== '');
    let buffer = [];
    for (const piece of pieces) {
      if (buffer.length === 0) {
        buffer.push(piece);
        continue;
      }
      // Initials (`M. Y.`, `MY`) belong to the surname already in `buffer`.
      if (looksLikeInitials(piece)) buffer.push(piece);
      else {
        groups.push(buffer.join(', '));
        buffer = [piece];
      }
    }
    if (buffer.length > 0) groups.push(buffer.join(', '));
  }
  return groups;
}

/** Whether a comma-separated piece closes a person group rather than continuing one. */
function looksLikeInitials(piece) {
  const value = piece.replace(/[.&]/g, ' ').trim();
  if (value === '') return false;
  return isAllInitials(value);
}

/** One person group to a CSL-JSON author name. */
function authorFromGroup(group) {
  const value = String(group).replace(/^[\s,;.]+|[\s,;.]+$/g, '').replace(/\s+/g, ' ').trim();
  if (value === '' || /^\d+$/.test(value)) return undefined;
  if (value.includes(',')) {
    const [family, ...rest] = value.split(',');
    const given = rest.join(',').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    if (family.trim() === '') return undefined;
    return given === '' ? { family: family.trim() } : { family: family.trim(), given };
  }
  const tokens = value.split(' ');
  if (tokens.length === 1) return { literal: value };
  // `Smith J A` / `Zhang Y` — family first, initials last, the shape every
  // numbered style prints. Detected by the trailing initials, so `Chen Peng`
  // (a full given name, Western order) still lands the other way round.
  const trailing = trailingInitialCount(tokens);
  if (trailing > 0 && tokens.length > trailing) {
    return {
      family: tokens.slice(0, tokens.length - trailing).join(' '),
      given: tokens.slice(tokens.length - trailing).join(' ').replace(/\./g, '').replace(/\s+/g, ' ').trim(),
    };
  }
  return { family: tokens.at(-1), given: tokens.slice(0, -1).join(' ') };
}

/** How many tokens at the end are initials (`J`, `J.`, `AB`). */
function trailingInitialCount(tokens) {
  let count = 0;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (/^[A-Za-z]{1,2}\.?$/.test(tokens[index])) count += 1;
    else break;
  }
  // A single-letter family name is not a thing; two-letter ones are rare enough
  // that requiring the family to keep at least one token is the safer reading.
  return count >= tokens.length ? 0 : count;
}

/**
 * The title of one entry.
 * @param {string} text one entry.
 * @param {{ titleStart?: number, titleEnd?: number }} [located] output of {@link locate}.
 * @returns {string}
 */
export function titleIn(text, located) {
  const source = String(text ?? '');
  const found = located ?? locate(source);
  const value = source.slice(found.titleStart, found.titleEnd);
  const out = value
    .replace(DOC_TYPE_MARK, '')
    .replace(/^[\s,;.:(]+/, '')
    .replace(/[\s,;.:]+$/, '')
    .trim();
  return out.length < 3 ? '' : out;
}

/**
 * The container (journal, book, proceedings) of one entry.
 * @param {string} text one entry.
 * @param {{ container?: string, titleEnd?: number }} [located] output of {@link locate}.
 * @returns {string | undefined}
 */
export function containerIn(text, located) {
  const found = located ?? locate(String(text ?? ''));
  if (found.container !== '') return found.container;

  // Fallbacks for shapes the anchors did not settle: journal names are the only
  // capitalized phrase that sits between the title and a year or a volume.
  const tail = String(text ?? '').slice(found.titleEnd);
  const patterns = [
    /[\].．]\s*([^\s,，;；][^,，;；]{1,80}?)\s*[,，]\s*(?:19|20)\d{2}/,
    /\s+(?:In|in)\s*:?\s*([A-Z\u4e00-\u9fff][^.,，。]{2,80}?)\s*[.,，。]/,
    /\.\s+([A-Z\u4e00-\u9fff][^.,，。]{2,80}?)\s*[,，]\s*(?:19|20)\d{2}/,
  ];
  for (const pattern of patterns) {
    const match = tail.trim().length > 0 ? tail.match(pattern) : null;
    if (match === null) continue;
    const value = cleanContainer(match[1]);
    if (value !== '') return value;
  }

  // `12(3), 45-67` with no journal name at all in the entry.
  const volumeAt = String(text ?? '').match(/,\s*([A-Z\u4e00-\u9fff][^,，;；]{1,80}?)\s*[,，]?\s*\d{1,4}\s*\(\s*\d{1,4}\s*\)/);
  if (volumeAt !== null) {
    const value = cleanContainer(volumeAt[1]);
    if (value !== '') return value;
  }
  return undefined;
}

/**
 * The identifier carried by one entry, if any.
 * @param {string} text one entry.
 * @returns {{ kind: string, value: string }}
 */
export function identifierIn(text) {
  const source = String(text ?? '');
  const doi = cleanDoi(source);
  if (doi !== undefined && DOI_ANYWHERE.test(source)) return { kind: 'doi', value: doi };
  const pmid = source.match(/\b(?:pmid|PMID)\s*:?\s*(\d{4,9})\b/);
  if (pmid !== null) return { kind: 'pmid', value: pmid[1] };
  const arxiv = source.match(/\b(?:arxiv|arXiv)\s*:?\s*(\d{4}\.\d{4,5}(?:v\d+)?)/);
  if (arxiv !== null) return { kind: 'arxiv', value: arxiv[1] };
  return { kind: 'query', value: text };
}

/**
 * Turn one raw entry into a best-effort record.
 *
 * Fields that cannot be read are left out rather than guessed. `raw` always
 * keeps the printed entry so a caller can show it beside the parsed result.
 * @param {string} text one entry, already split.
 * @param {{ index?: number }} [options]
 * @returns {object} a CSL-JSON-shaped record, `raw` included.
 */
export function parseEntry(text, options = {}) {
  const raw = String(text ?? '').trim();
  const index = options.index ?? 0;
  const found = locate(raw);
  const record = { type: 'article-journal', raw };

  const identifier = identifierIn(raw);
  if (identifier.kind === 'doi') record.DOI = identifier.value;
  else if (identifier.kind === 'pmid') record.PMID = identifier.value;
  else if (identifier.kind === 'arxiv') record.arxiv = identifier.value;

  const title = titleIn(raw, found);
  if (title !== '') record.title = title;

  const authors = authorsIn(raw, found);
  if (authors.length > 0) record.author = authors;

  const year = yearIn(raw);
  if (year !== undefined) record.issued = { 'date-parts': [[year]] };

  const container = containerIn(raw, found);
  if (container !== undefined) record['container-title'] = container;

  const vip = volumeIssuePages(raw);
  if (vip.volume !== undefined) record.volume = vip.volume;
  if (vip.issue !== undefined) record.issue = vip.issue;
  if (vip.page !== undefined) record.page = vip.page;

  record.id = identifier.kind === 'query' ? `parsed:${index + 1}` : `${identifier.kind}:${identifier.value}`;
  return record;
}

/**
 * Parse a whole pasted list.
 * @param {string} text the reference list.
 * @returns {Array<object>} one record per entry, in printed order.
 */
export function parseReferences(text) {
  return splitEntries(text).map((entry, index) => parseEntry(entry.text, { index }));
}

/**
 * Locate the reference list inside a whole document and return just that list.
 *
 * A generated or pasted manuscript arrives as prose plus a bibliography, not as
 * a bare list: a `参考文献` / `References` / `Bibliography` heading, then
 * numbered or blank-line-separated entries. Detection is deliberately
 * conservative — with no heading (or no run of numbered entries) the text is
 * returned unchanged, on the assumption the caller already handed over a bare
 * list.
 *
 * @param {string} text a document, or an already-bare list.
 * @returns {string} the reference list to parse.
 */
export function detectReferences(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const lines = source.split('\n');

  // A heading that names the reference section, in either language. The Chinese
  // keywords need a non-ASCII boundary (`\b` does not see CJK as word chars), so
  // they are matched against a following punctuation or end-of-line instead.
  const headingAt = lines.findIndex((line) => {
    const stripped = line.trim().replace(/^#{1,6}\s*/, '');
    if (stripped.length > 60) return false;
    return /^(参考文献|文献列表)([（(：:\s]|$)/.test(stripped)
      || /^(References?|Bibliography|Literature\s+Cited)\b/i.test(stripped);
  });
  if (headingAt !== -1) {
    const after = lines.slice(headingAt + 1).join('\n').trim();
    if (after !== '') return after;
  }

  // No heading: a run of numbered/bulleted entries starting partway down is a
  // bare list under prose. Require at least two marks so a numbered list inside
  // a paragraph is not mistaken for a bibliography.
  const firstMarked = lines.findIndex((line) => NUMBERED.test(line) || BULLETED.test(line));
  if (firstMarked > 0) {
    const tail = lines.slice(firstMarked);
    const marks = tail.filter((line) => NUMBERED.test(line) || BULLETED.test(line)).length;
    if (marks >= 2) return tail.join('\n').trim();
  }

  return source.trim();
}

/**
 * Collapse records that denote the same work, keeping the richest copy.
 *
 * A manuscript prints the same reference twice with different punctuation, and
 * an AI-written list repeats itself confidently. Merging by identity here means
 * the later verification and export see one record, not two near-duplicates.
 * @param {object[]} records
 * @returns {{ records: object[], merged: number }}
 */
export function dedupeRecords(records) {
  const list = Array.isArray(records) ? records : [];
  const out = [];
  let merged = 0;
  for (const record of list) {
    const key = identityKey(record);
    const at = out.findIndex((known) => known.key === key);
    if (at === -1) {
      out.push({ key, record });
      continue;
    }
    merged += 1;
    out[at].record = richer(out[at].record, record);
  }
  return { records: out.map((entry) => entry.record), merged };
}

/** Identity key: DOI, then PMID, then normalised title. */
function identityKey(record) {
  const doi = cleanDoi(record?.DOI);
  if (doi !== undefined) return `doi:${doi}`;
  if (typeof record?.PMID === 'string' && record.PMID !== '') return `pmid:${record.PMID}`;
  const title = String(record?.title ?? '').toLowerCase().replace(/\W+/g, '');
  return `t:${title}`;
}

/** Keep whichever record names more fields, field by field. */
function richer(a, b) {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const current = out[key];
    const empty = current === undefined || current === '' || (Array.isArray(current) && current.length === 0);
    if (empty) out[key] = value;
  }
  return out;
}
