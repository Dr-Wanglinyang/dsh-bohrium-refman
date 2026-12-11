/**
 * Cross-source verification.
 *
 * One source is a lookup; two or more are a check. This module merges the
 * records an authoritative set of providers returned for the same work,
 * picks a value per field by a fixed priority, and reports every field where
 * the sources disagree, so a wrong or missing field is visible instead of
 * silently winning.
 */

import { cleanDoi, normalizeRecord, yearOf } from './model.js';
import { resolveDoiAcrossSources } from './sources.js';

/**
 * Per-field source priority. Earlier sources win; a source absent from a
 * field's list cannot contribute that field.
 */
const FIELD_PRIORITY = {
  DOI: ['crossref', 'doi.org', 'openalex', 'pubmed', 'arxiv'],
  title: ['crossref', 'pubmed', 'doi.org', 'arxiv', 'openalex'],
  'container-title': ['crossref', 'pubmed', 'doi.org', 'openalex', 'arxiv'],
  volume: ['crossref', 'pubmed', 'doi.org', 'openalex'],
  issue: ['crossref', 'pubmed', 'doi.org', 'openalex'],
  page: ['crossref', 'pubmed', 'doi.org', 'openalex'],
  author: ['crossref', 'pubmed', 'doi.org', 'openalex', 'arxiv'],
  issued: ['crossref', 'pubmed', 'doi.org', 'openalex', 'arxiv'],
  publisher: ['crossref', 'doi.org', 'openalex'],
  'publisher-place': ['crossref', 'doi.org'],
  ISSN: ['crossref', 'doi.org', 'openalex'],
  ISBN: ['crossref', 'doi.org'],
  abstract: ['crossref', 'pubmed', 'openalex', 'arxiv'],
  keyword: ['pubmed', 'crossref', 'openalex'],
  PMID: ['pubmed', 'openalex'],
  URL: ['crossref', 'doi.org', 'openalex', 'arxiv'],
  type: ['crossref', 'doi.org', 'pubmed', 'openalex', 'arxiv'],
  language: ['crossref', 'doi.org', 'openalex'],
};

/** Every field this module can merge and check. */
export const MERGED_FIELDS = Object.keys(FIELD_PRIORITY);

/** Order sources so the most trustworthy appears first, whatever order they arrived in. */
function byPriority(field, records) {
  const order = FIELD_PRIORITY[field] ?? [];
  return [...records].sort((a, b) => {
    const rankA = order.indexOf(a.source ?? '');
    const rankB = order.indexOf(b.source ?? '');
    return (rankA === -1 ? order.length : rankA) - (rankB === -1 ? order.length : rankB);
  });
}

/** Comparable text for one field value, so cosmetic differences are not conflicts. */
function comparable(field, value) {
  if (value === undefined || value === null) return undefined;
  if (field === 'author' || field === 'editor') {
    if (!Array.isArray(value)) return undefined;
    return value
      .map((person) => `${person.family ?? person.literal ?? ''}|${person.given ?? ''}`.toLowerCase())
      .join('; ');
  }
  if (field === 'issued' || field === 'published') {
    const year = yearOf({ issued: value });
    return year === undefined ? undefined : String(year);
  }
  if (Array.isArray(value)) return value.map((entry) => String(entry).toLowerCase()).join('; ');
  if (field === 'DOI') return cleanDoi(String(value));
  if (field === 'page') {
    // Publishers disagree on the dash and spacing ("54–58", "54 - 58", "54-58"):
    // same range, so compare on the normalized form before calling it a conflict.
    return String(value).replace(/[\u2010-\u2015~]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s+/g, '').toLowerCase();
  }
  if (field === 'title' || field === 'container-title') {
    return String(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
  }
  return String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Whether a value counts as present. */
function present(value) {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim() !== '';
  return true;
}

/**
 * Merge records for one work.
 *
 * The winning value per field comes from the highest-priority source that
 * supplied it. A conflict is recorded only when two sources give *different*
 * non-empty values, so the caller can show the disagreement rather than trust
 * the merge blindly.
 * @param {object[]} records source-tagged CSL records for the same work.
 * @param {{ strict?: boolean }} [options] `strict` keeps only fields that at
 *   least two sources agree on, dropping single-source fields.
 * @returns {{
 *   record: object,
 *   provenance: Record<string, string>,
 *   conflicts: Array<{ field: string, chosen: unknown, chosenSource: string, others: Array<{ source: string, value: unknown }> }>,
 *   missing: string[],
 *   sources: string[],
 * }}
 */
export function mergeRecords(records, options = {}) {
  const { strict = false } = options;
  const usable = (Array.isArray(records) ? records : [])
    .filter((record) => record !== null && typeof record === 'object')
    .map((record) => normalizeRecord(record));
  const record = {};
  const provenance = {};
  const conflicts = [];
  const missing = [];

  for (const field of MERGED_FIELDS) {
    const candidates = [];
    for (const source of usable) {
      const value = source[field];
      if (present(value)) candidates.push({ source: source.source ?? 'unknown', value });
    }
    if (candidates.length === 0) {
      missing.push(field);
      continue;
    }
    const ranked = byPriority(field, candidates);
    const winner = ranked[0];
    const distinct = new Map();
    for (const candidate of candidates) {
      const key = comparable(field, candidate.value);
      if (key === undefined || key === '') continue;
      if (!distinct.has(key)) distinct.set(key, candidate);
    }
    if (strict && candidates.length < 2) {
      missing.push(field);
      continue;
    }
    record[field] = winner.value;
    provenance[field] = winner.source;
    const winnerKey = comparable(field, winner.value);
    if (distinct.size > 1) {
      conflicts.push({
        field,
        chosen: winner.value,
        chosenSource: winner.source,
        others: [...distinct.entries()]
          .filter(([key]) => key !== winnerKey)
          .map(([, candidate]) => ({ source: candidate.source, value: candidate.value })),
      });
    }
  }

  const distinctSources = [...new Set(usable.map((source) => source.source ?? 'unknown'))];
  return { record, provenance, conflicts, missing, sources: distinctSources };
}

/**
 * Human-readable conflict lines for the model-facing report.
 * @param {Array<{ field: string, chosenSource: string, others: Array<{ source: string, value: unknown }> }>} conflicts
 * @returns {string[]}
 */
export function describeConflicts(conflicts) {
  return conflicts.map((conflict) => {
    const others = conflict.others.map((other) => `${other.source}=${shorten(other.value)}`).join(', ');
    return `${conflict.field}: kept ${conflict.chosenSource} (${shorten(conflict.chosen)}); also saw ${others}`;
  });
}

/**
 * Verify a whole list against the authoritative sources, before it is trusted
 * enough to export.
 *
 * Every record that carries a DOI is re-resolved from Crossref, OpenAlex,
 * doi.org and PubMed, the answers are merged field by field, and the merged
 * values replace the record's own. A field the sources do not know keeps the
 * imported value rather than becoming empty — a reference is never damaged by
 * verification, only corrected.
 *
 * A record that cannot be checked is kept and *named* in the report: a DOI that
 * resolves nowhere, and a record with no DOI at all. Silence would read as
 * approval, so the count of what went unchecked is always stated.
 * @param {object[]} records CSL-JSON records to verify.
 * @param {{ signal?: AbortSignal, strict?: boolean }} [options] `strict` keeps
 *   only fields at least two sources agree on.
 * @returns {Promise<{
 *   records: object[],
 *   report: string[],
 *   verified: number,
 *   unresolved: number,
 *   unverifiable: number,
 *   corrections: Array<{ id: string, DOI: string, fields: string[] }>,
 *   conflicts: Array<{ id: string, DOI: string, notes: string[] }>,
 * }>}
 */
export async function verifyRecords(records, options = {}) {
  const { signal, strict = false } = options;
  const list = (Array.isArray(records) ? records : []).map((record) => normalizeRecord(record));
  const report = [];
  const corrections = [];
  const conflictNotes = [];

  // One lookup per distinct DOI, not per record: a duplicated reference should
  // not cost a second round of network calls.
  const dois = [...new Set(list.map((record) => cleanDoi(record.DOI)).filter((doi) => doi !== undefined))];
  const resolved = new Map();
  for (const doi of dois) {
    if (signal?.aborted) break;
    let found = [];
    let failures = [];
    try {
      ({ records: found, failures } = await resolveDoiAcrossSources(doi, { signal }));
    } catch (error) {
      report.push(`${doi}: lookup failed entirely (${error?.message ?? error}) — kept as imported`);
      continue;
    }
    if (found.length === 0) {
      const tried = failures.map((failure) => failure.source).join(', ') || 'no source tried';
      report.push(`${doi}: no source resolved it (${tried}) — kept as imported`);
      continue;
    }
    const merged = mergeRecords(found, { strict });
    resolved.set(doi, merged);
    if (merged.conflicts.length > 0) {
      const notes = describeConflicts(merged.conflicts);
      conflictNotes.push({ id: recordId(merged.record, doi), DOI: doi, notes });
      report.push(`${doi}: ${notes.join(' | ')}`);
    }
  }

  const out = [];
  let unverifiable = 0;
  let checked = 0;
  for (const record of list) {
    const doi = cleanDoi(record.DOI);
    if (doi === undefined) {
      // No DOI means no way to check it — but it is still a reference the user
      // meant to keep, so it is passed through and only reported as unchecked.
      unverifiable += 1;
      out.push(record);
      continue;
    }
    const merged = resolved.get(doi);
    if (merged === undefined) {
      out.push(record);
      continue;
    }
    checked += 1;
    const next = normalizeRecord({ ...record, ...merged.record });
    out.push(next);
    const changed = changedFields(record, next);
    if (changed.length > 0) {
      corrections.push({ id: recordId(record, doi), DOI: doi, fields: changed });
    }
  }

  const unresolvedCount = list.length - unverifiable - checked;
  report.unshift(
    `Verified ${checked} of ${list.length} records against authoritative sources`
    + `${resolved.size !== 0 ? ` (${resolved.size} distinct DOI${resolved.size === 1 ? '' : 's'})` : ''}`
    + `${unresolvedCount !== 0 ? `; ${unresolvedCount} record${unresolvedCount === 1 ? '' : 's'} had a DOI that resolved nowhere and ${unresolvedCount === 1 ? 'was' : 'were'} kept as imported` : ''}`
    + `${unverifiable !== 0 ? `; ${unverifiable} record${unverifiable === 1 ? '' : 's'} had no DOI and could not be checked` : ''}.`,
  );

  return { records: out, report, verified: checked, unresolved: unresolvedCount, unverifiable, corrections, conflicts: conflictNotes };
}

/** A stable label for a record in the report: its id, else its DOI. */
function recordId(record, doi) {
  return String(record.id ?? record['citation-key'] ?? doi);
}

/**
 * Field names whose value actually moved between the imported and merged
 * record, ignoring cosmetic escaping so a correction list stays meaningful.
 */
function changedFields(before, after) {
  return MERGED_FIELDS.filter((field) => {
    if (!present(after[field])) return false;
    const a = comparable(field, before[field]);
    const b = comparable(field, after[field]);
    return a !== b;
  });
}

/** Compact one field value for a one-line report. */
function shorten(value) {
  const text = Array.isArray(value) || (value !== null && typeof value === 'object')
    ? JSON.stringify(value)
    : String(value);
  return text.length <= 90 ? text : `${text.slice(0, 87)}…`;
}
